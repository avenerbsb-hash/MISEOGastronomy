-- =====================================================================
-- 0033 — Vendas importadas do GMR e CMV real
-- • Importação da planilha de vendas por produto (ex.: "produto_por_dia" do GMR):
--   cada linha = casa, dia (ou período), código e nome do produto, quantidade e valor.
--   Reimportar o mesmo período SUBSTITUI as vendas daquele período (não duplica).
-- • Ligação produto vendido → item de cardápio do MISEO, guardada por casa
--   (pelo código do PDV quando a planilha traz; senão pelo nome). Nome igual ao
--   do item do cardápio liga sozinho; o resto o gestor liga uma vez na tela.
-- • CMV real = Σ (quantidade vendida × custo da porção na semana da venda)
--              ÷ vendas sem a taxa de serviço, só dos produtos com ficha e custo.
--   Ao lado: CMV teórico do mesmo mix (custo de hoje ÷ preço publicado) e a
--   cobertura (quanto das vendas tem ficha com custo).
-- • Tudo calculado aqui no banco; Casa Demo não recebe vendas.
-- Pode rodar de novo.
-- =====================================================================

create table if not exists importacoes_vendas (
  id                  uuid primary key default gen_random_uuid(),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  arquivo             text,
  data_inicio         date not null,
  data_fim            date not null,
  linhas              int not null default 0,
  valor_total         numeric(14,2) not null default 0,
  criado_por          uuid default auth.uid(),
  criado_em           timestamptz not null default now()
);
create index if not exists importacoes_vendas_casa on importacoes_vendas (estabelecimento_id, criado_em desc);

create table if not exists vendas_produtos (
  id                  bigserial primary key,
  importacao_id       uuid not null references importacoes_vendas(id) on delete cascade,
  estabelecimento_id  uuid not null references estabelecimentos(id),
  data_inicio         date not null,          -- dia da venda (planilha por dia) ou início do período
  data_fim            date not null,          -- igual ao início na planilha por dia
  chave               text not null,          -- 'cod:133' ou 'nome:CHOPP BRAHMA CANECA'
  codigo              text,
  produto             text not null,
  tipo                text,                   -- BEBIDAS, COMIDAS…
  modo                text,                   -- Salão, iFood, Ficha…
  quantidade          numeric(14,3) not null,
  valor               numeric(14,2) not null, -- com serviço
  valor_sem_servico   numeric(14,2) not null,
  check (data_fim >= data_inicio)
);
create index if not exists vendas_produtos_casa_data on vendas_produtos (estabelecimento_id, data_inicio);
create index if not exists vendas_produtos_importacao on vendas_produtos (importacao_id);

create table if not exists vinculos_venda (
  estabelecimento_id  uuid not null references estabelecimentos(id),
  chave               text not null,
  item_id             uuid references itens_cardapio(id),
  ignorar             boolean not null default false,   -- produto sem ficha de propósito (ex.: evento, taxa)
  automatico          boolean not null default false,   -- ligado sozinho pelo nome igual
  atualizado_por      uuid default auth.uid(),
  atualizado_em       timestamptz not null default now(),
  primary key (estabelecimento_id, chave)
);

alter table importacoes_vendas enable row level security;
alter table vendas_produtos     enable row level security;
alter table vinculos_venda      enable row level security;
drop policy if exists leitura on importacoes_vendas;
create policy leitura on importacoes_vendas for select
  using (estabelecimento_id = any ((select public.casas_com_custos())::uuid[]));
drop policy if exists leitura on vendas_produtos;
create policy leitura on vendas_produtos for select
  using (estabelecimento_id = any ((select public.casas_com_custos())::uuid[]));
drop policy if exists leitura on vinculos_venda;
create policy leitura on vinculos_venda for select
  using (estabelecimento_id = any ((select public.casas_com_custos())::uuid[]));
-- escrita só pelas funções abaixo
revoke all on importacoes_vendas, vendas_produtos, vinculos_venda from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on importacoes_vendas, vendas_produtos, vinculos_venda from anon';
  end if;
end $$;
revoke insert, update, delete, truncate on importacoes_vendas, vendas_produtos, vinculos_venda from authenticated;
grant select on importacoes_vendas, vendas_produtos, vinculos_venda to authenticated;

-- Nome comparável: maiúsculas, sem acento, sem espaço sobrando
create or replace function calc.nome_venda(p text) returns text
language sql immutable as $$
  select btrim(regexp_replace(upper(translate(coalesce(p, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
    'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN')), '\s+', ' ', 'g'))
$$;

create or replace function calc.chave_venda(p_codigo text, p_produto text) returns text
language sql immutable as $$
  select case when nullif(btrim(coalesce(p_codigo, '')), '') is not null
              then 'cod:' || btrim(p_codigo) else 'nome:' || calc.nome_venda(p_produto) end
$$;

-- Gestor e gerente (quem vê R$) importam e ligam; Casa Demo nunca recebe vendas
create or replace function calc.exigir_vendas(p_estab uuid) returns void
language plpgsql stable as $$
begin
  perform calc.exigir_custos(p_estab);
  if exists (select 1 from estabelecimentos where id = p_estab and nome = 'Casa Demo') then
    raise exception 'A Casa Demo não recebe vendas reais' using errcode = 'check_violation';
  end if;
end $$;

-- Itens de cardápio ativos da casa, com o nome comparável
create or replace function calc.itens_venda_casa(p_estab uuid)
returns table (item_id uuid, nome text, nome_cmp text)
language sql stable as $$
  select it.id, coalesce(it.nome_exibicao, r.nome), calc.nome_venda(coalesce(it.nome_exibicao, r.nome))
    from itens_cardapio it
    join cardapios cd on cd.id = it.cardapio_id
    join receitas r on r.id = it.receita_id
   where cd.estabelecimento_id = p_estab and it.ativo and cd.status <> 'arquivado'
$$;

-- ---------------------------------------------------------------------
-- Importação. p_linhas = [{data_inicio, data_fim, codigo, produto, tipo, modo,
--                          quantidade, valor, valor_sem_servico}, ...]
-- Apaga as vendas já importadas da casa que caem no período do arquivo e grava as novas.
-- ---------------------------------------------------------------------
create or replace function public.importar_vendas(p_estab uuid, p_arquivo text, p_linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public, calc as $$
declare v_id uuid; v_ini date; v_fim date; v_n int; v_total numeric; v_auto int; v_apagadas int;
begin
  perform calc.exigir_vendas(p_estab);
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'A planilha não tem linhas de venda' using errcode = 'check_violation';
  end if;

  create temporary table _lv on commit drop as
  select (x->>'data_inicio')::date as data_inicio,
         coalesce((x->>'data_fim')::date, (x->>'data_inicio')::date) as data_fim,
         nullif(btrim(x->>'codigo'), '') as codigo,
         btrim(x->>'produto') as produto,
         nullif(btrim(x->>'tipo'), '') as tipo,
         nullif(btrim(x->>'modo'), '') as modo,
         coalesce((x->>'quantidade')::numeric, 0) as quantidade,
         coalesce((x->>'valor')::numeric, 0) as valor,
         coalesce((x->>'valor_sem_servico')::numeric, (x->>'valor')::numeric, 0) as valor_sem_servico
    from jsonb_array_elements(p_linhas) x;

  if exists (select 1 from _lv where data_inicio is null or nullif(produto, '') is null) then
    raise exception 'Há linhas sem data ou sem produto' using errcode = 'check_violation';
  end if;
  if exists (select 1 from _lv where data_fim < data_inicio) then
    raise exception 'Há linhas com data final antes da inicial' using errcode = 'check_violation';
  end if;
  if exists (select 1 from _lv where data_inicio > calc.hoje_casa()) then
    raise exception 'Há vendas com data no futuro' using errcode = 'check_violation';
  end if;

  select min(data_inicio), max(data_fim), count(*), round(coalesce(sum(valor), 0), 2)
    into v_ini, v_fim, v_n, v_total from _lv;

  -- o período do arquivo substitui o que já havia
  delete from vendas_produtos
   where estabelecimento_id = p_estab and data_inicio <= v_fim and data_fim >= v_ini;
  get diagnostics v_apagadas = row_count;
  delete from importacoes_vendas iv
   where iv.estabelecimento_id = p_estab
     and not exists (select 1 from vendas_produtos vp where vp.importacao_id = iv.id);

  insert into importacoes_vendas (estabelecimento_id, arquivo, data_inicio, data_fim, linhas, valor_total)
  values (p_estab, left(p_arquivo, 200), v_ini, v_fim, v_n, v_total)
  returning id into v_id;

  insert into vendas_produtos (importacao_id, estabelecimento_id, data_inicio, data_fim, chave, codigo,
                               produto, tipo, modo, quantidade, valor, valor_sem_servico)
  select v_id, p_estab, l.data_inicio, l.data_fim, calc.chave_venda(l.codigo, l.produto), l.codigo,
         l.produto, l.tipo, l.modo, l.quantidade, l.valor, l.valor_sem_servico
    from _lv l;

  -- liga sozinho o produto cujo nome é igual ao de um (único) item do cardápio
  with novos as (
    select distinct vp.chave, calc.nome_venda(vp.produto) as nome_cmp
      from vendas_produtos vp
     where vp.importacao_id = v_id
       and not exists (select 1 from vinculos_venda vv where vv.estabelecimento_id = p_estab and vv.chave = vp.chave)
  ), itens as (
    select nome_cmp, min(item_id::text)::uuid as item_id from calc.itens_venda_casa(p_estab)
     group by nome_cmp having count(*) = 1
  ), par as (
    select distinct on (n.chave) n.chave, i.item_id from novos n join itens i on i.nome_cmp = n.nome_cmp
     order by n.chave
  )
  insert into vinculos_venda (estabelecimento_id, chave, item_id, automatico)
  select p_estab, chave, item_id, true from par
  on conflict do nothing;
  get diagnostics v_auto = row_count;

  return jsonb_build_object('importacao_id', v_id, 'linhas', v_n, 'inicio', v_ini, 'fim', v_fim,
                            'valor_total', v_total, 'ligados_automaticamente', v_auto,
                            'linhas_substituidas', v_apagadas);
end $$;

-- Liga (ou desliga) um produto vendido a um item do cardápio da casa
create or replace function public.vincular_produto_venda(p_estab uuid, p_chave text, p_item uuid, p_ignorar boolean default false)
returns void language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_vendas(p_estab);
  if nullif(btrim(coalesce(p_chave, '')), '') is null then
    raise exception 'Produto não informado' using errcode = 'check_violation';
  end if;
  if p_item is not null and not exists (
       select 1 from itens_cardapio it join cardapios cd on cd.id = it.cardapio_id
        where it.id = p_item and cd.estabelecimento_id = p_estab) then
    raise exception 'O item não é do cardápio desta casa' using errcode = 'check_violation';
  end if;
  if p_item is null and not coalesce(p_ignorar, false) then
    delete from vinculos_venda where estabelecimento_id = p_estab and chave = p_chave;
    return;
  end if;
  insert into vinculos_venda (estabelecimento_id, chave, item_id, ignorar, automatico)
  values (p_estab, p_chave, case when coalesce(p_ignorar, false) then null else p_item end, coalesce(p_ignorar, false), false)
  on conflict (estabelecimento_id, chave) do update
     set item_id = excluded.item_id, ignorar = excluded.ignorar, automatico = false,
         atualizado_por = auth.uid(), atualizado_em = now();
end $$;

-- ---------------------------------------------------------------------
-- Vendas por produto no período, com o custo da porção na semana da venda.
-- Linha de período (planilha sem dia) conta inteira se terminar dentro do filtro.
-- ---------------------------------------------------------------------
create or replace function calc.vendas_custeadas(p_estab uuid, p_inicio date, p_fim date)
returns table (chave text, codigo text, produto text, tipo text, data_ref date, quantidade numeric,
               valor numeric, valor_sem_servico numeric, item_id uuid, receita_id uuid, ignorar boolean,
               automatico boolean, custo_unit numeric)
language sql stable as $$
  with v as materialized (
    select vp.chave, vp.codigo, vp.produto, vp.tipo, vp.quantidade, vp.valor, vp.valor_sem_servico,
           -- custo da semana: fim da semana da venda (domingo), sem passar do fim da linha nem de hoje
           least(vp.data_fim, (date_trunc('week', vp.data_fim) + interval '6 days')::date, calc.hoje_casa()) as data_ref,
           vv.item_id, coalesce(vv.ignorar, false) as ignorar, coalesce(vv.automatico, false) as automatico,
           it.receita_id
      from vendas_produtos vp
      left join vinculos_venda vv on vv.estabelecimento_id = vp.estabelecimento_id and vv.chave = vp.chave
      left join itens_cardapio it on it.id = vv.item_id
     where vp.estabelecimento_id = p_estab and vp.data_fim between p_inicio and p_fim
  ), c as materialized (
    select d.receita_id, d.data_ref,
           calc.custo_unitario_receita(d.receita_id, p_estab, (d.data_ref + 1)::timestamptz - interval '1 second') as custo
      from (select distinct v.receita_id, v.data_ref from v where v.receita_id is not null) d
  )
  select v.chave, v.codigo, v.produto, v.tipo, v.data_ref, v.quantidade, v.valor, v.valor_sem_servico,
         v.item_id, v.receita_id, v.ignorar, v.automatico, c.custo
    from v left join c on c.receita_id = v.receita_id and c.data_ref = v.data_ref
$$;

create or replace function public.vendas_por_produto(p_estab uuid, p_inicio date, p_fim date)
returns table (chave text, codigo text, produto text, tipo text, quantidade numeric, vendas numeric,
               vendas_sem_servico numeric, preco_medio numeric, item_id uuid, item_nome text,
               automatico boolean, custo_total numeric, custo_porcao_atual numeric, preco_publicado numeric,
               cmv_real_pct numeric, cmv_teorico_pct numeric, situacao text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_custos(p_estab);
  return query
  with g as (
    select vc.chave, max(vc.codigo) as codigo, max(vc.produto) as produto, max(vc.tipo) as tipo,
           sum(vc.quantidade) as qtd, sum(vc.valor) as valor, sum(vc.valor_sem_servico) as liquido,
           max(vc.item_id::text)::uuid as item_id, max(vc.receita_id::text)::uuid as receita_id,
           bool_or(vc.ignorar) as ignorar, bool_or(vc.automatico) as automatico,
           sum(vc.quantidade * vc.custo_unit) as custo,
           bool_or(vc.receita_id is not null and vc.custo_unit is null) as falta_custo
      from calc.vendas_custeadas(p_estab, p_inicio, p_fim) vc
     group by vc.chave
  ), h as (
    select g.*, coalesce(it.nome_exibicao, r.nome) as item_nome,
           calc.custo_unitario_receita(g.receita_id, p_estab) as custo_hoje,
           calc.preco_publicado(g.item_id) as preco_pub
      from g
      left join itens_cardapio it on it.id = g.item_id
      left join receitas r on r.id = it.receita_id
  )
  select h.chave, h.codigo, h.produto, h.tipo, round(h.qtd, 3), round(h.valor, 2), round(h.liquido, 2),
         case when h.qtd > 0 then round(h.liquido / h.qtd, 2) end,
         h.item_id, h.item_nome, h.automatico,
         case when not h.falta_custo then round(h.custo, 2) end,
         round(h.custo_hoje, 2), h.preco_pub,
         case when not h.falta_custo and h.liquido > 0 then round(100 * h.custo / h.liquido, 1) end,
         case when h.preco_pub > 0 then round(100 * h.custo_hoje / h.preco_pub, 1) end,
         case when h.ignorar then 'ignorado'
              when h.item_id is null then 'sem_ligacao'
              when h.falta_custo then 'sem_custo'
              else 'ok' end
    from h
   order by h.liquido desc nulls last, h.produto;
end $$;

-- Resumo do período: vendas, CMV real, CMV teórico do mesmo mix e cobertura
create or replace function public.resumo_vendas(p_estab uuid, p_inicio date, p_fim date)
returns table (vendas numeric, vendas_sem_servico numeric, servico numeric, quantidade numeric,
               produtos int, dias int, primeiro_dia date, ultimo_dia date,
               vendas_com_custo numeric, custo_real numeric, cmv_real_pct numeric,
               cmv_teorico_mix_pct numeric, cmv_teorico_cardapio_pct numeric, meta_pct numeric,
               cobertura_pct numeric, vendas_sem_ligacao numeric, vendas_ignoradas numeric,
               vendas_sem_custo numeric, produtos_sem_ligacao int)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_custos(p_estab);
  return query
  with p as (
    select * from public.vendas_por_produto(p_estab, p_inicio, p_fim)
  ), d as (
    select count(distinct vp.data_inicio)::int as dias, min(vp.data_inicio) as d1, max(vp.data_fim) as d2
      from vendas_produtos vp
     where vp.estabelecimento_id = p_estab and vp.data_fim between p_inicio and p_fim
  ), t as (
    select sum(p.vendas) as vendas, sum(p.vendas_sem_servico) as liquido, sum(p.quantidade) as qtd,
           count(*)::int as produtos,
           sum(p.vendas_sem_servico) filter (where p.situacao = 'ok') as liquido_ok,
           sum(p.custo_total) filter (where p.situacao = 'ok') as custo_ok,
           -- teórico do mix: o que custaria hoje ÷ o que valeria no preço publicado, nas mesmas quantidades
           sum(p.quantidade * p.custo_porcao_atual) filter (where p.situacao = 'ok' and p.preco_publicado > 0) as custo_teo,
           sum(p.quantidade * p.preco_publicado) filter (where p.situacao = 'ok' and p.preco_publicado > 0 and p.custo_porcao_atual is not null) as receita_teo,
           sum(p.vendas_sem_servico) filter (where p.situacao = 'sem_ligacao') as sem_lig,
           sum(p.vendas_sem_servico) filter (where p.situacao = 'ignorado') as ign,
           sum(p.vendas_sem_servico) filter (where p.situacao = 'sem_custo') as sem_custo,
           (count(*) filter (where p.situacao = 'sem_ligacao'))::int as n_sem_lig
      from p
  )
  select round(coalesce(t.vendas, 0), 2), round(coalesce(t.liquido, 0), 2), round(coalesce(t.vendas - t.liquido, 0), 2),
         round(coalesce(t.qtd, 0), 3), coalesce(t.produtos, 0), coalesce(d.dias, 0), d.d1, d.d2,
         round(coalesce(t.liquido_ok, 0), 2), round(coalesce(t.custo_ok, 0), 2),
         case when t.liquido_ok > 0 then round(100 * t.custo_ok / t.liquido_ok, 1) end,
         case when t.receita_teo > 0 then round(100 * t.custo_teo / t.receita_teo, 1) end,
         (select c.cmv_medio_simples_pct from public.cmv_da_casa(p_estab) c),
         (select e.cmv_alvo_padrao from estabelecimentos e where e.id = p_estab),
         case when t.liquido > 0 then round(100 * coalesce(t.liquido_ok, 0) / t.liquido, 1) end,
         round(coalesce(t.sem_lig, 0), 2), round(coalesce(t.ign, 0), 2), round(coalesce(t.sem_custo, 0), 2),
         coalesce(t.n_sem_lig, 0)
    from t cross join d;
end $$;

-- Vendas e CMV real por dia (para o gráfico); só linhas de um dia só
create or replace function public.vendas_por_dia(p_estab uuid, p_inicio date, p_fim date)
returns table (dia date, vendas numeric, vendas_sem_servico numeric, vendas_com_custo numeric,
               custo numeric, cmv_real_pct numeric)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_custos(p_estab);
  return query
  with base as (
    select vp.data_inicio as dia, vp.chave, vp.quantidade, vp.valor, vp.valor_sem_servico, vp.data_fim
      from vendas_produtos vp
     where vp.estabelecimento_id = p_estab and vp.data_inicio = vp.data_fim
       and vp.data_inicio between p_inicio and p_fim
  ), custo as (
    -- custo unitário por produto e semana, já calculado uma vez em vendas_custeadas
    select distinct vc.chave, vc.data_ref, vc.custo_unit, vc.item_id, vc.ignorar
      from calc.vendas_custeadas(p_estab, p_inicio, p_fim) vc
  )
  select b.dia, round(sum(b.valor), 2), round(sum(b.valor_sem_servico), 2),
         round(sum(b.valor_sem_servico) filter (where c.custo_unit is not null and not c.ignorar), 2),
         round(sum(b.quantidade * c.custo_unit) filter (where c.custo_unit is not null and not c.ignorar), 2),
         case when sum(b.valor_sem_servico) filter (where c.custo_unit is not null and not c.ignorar) > 0
              then round(100 * sum(b.quantidade * c.custo_unit) filter (where c.custo_unit is not null and not c.ignorar)
                         / sum(b.valor_sem_servico) filter (where c.custo_unit is not null and not c.ignorar), 1) end
    from base b
    left join custo c on c.chave = b.chave
         and c.data_ref = least(b.data_fim, (date_trunc('week', b.data_fim) + interval '6 days')::date, calc.hoje_casa())
   group by b.dia
   order by b.dia;
end $$;

-- Itens do cardápio da casa para ligar (nome e ficha)
create or replace function public.itens_para_vincular(p_estab uuid)
returns table (item_id uuid, nome text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_custos(p_estab);
  return query select i.item_id, i.nome from calc.itens_venda_casa(p_estab) i order by i.nome;
end $$;

revoke all on function public.importar_vendas(uuid, text, jsonb), public.vincular_produto_venda(uuid, text, uuid, boolean),
                       public.vendas_por_produto(uuid, date, date), public.resumo_vendas(uuid, date, date),
                       public.vendas_por_dia(uuid, date, date), public.itens_para_vincular(uuid) from public;
grant execute on function public.importar_vendas(uuid, text, jsonb), public.vincular_produto_venda(uuid, text, uuid, boolean),
                          public.vendas_por_produto(uuid, date, date), public.resumo_vendas(uuid, date, date),
                          public.vendas_por_dia(uuid, date, date), public.itens_para_vincular(uuid) to authenticated;
