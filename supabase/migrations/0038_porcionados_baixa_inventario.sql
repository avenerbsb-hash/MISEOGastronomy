-- =====================================================================
-- 0038 — Proteínas porcionadas (Módulo 03, fatia 2)
-- • Baixa pelas vendas do Gibar: cada produto vendido é ligado a um prato
--   (pratos_porcionados) e o prato diz quanto sai de cada corte. A baixa é
--   calculada na hora, a partir de vendas_produtos, desde a data de início
--   definida para a casa. Reimportar um dia, mudar a ligação ou a composição
--   refaz a baixa sozinho, sem lançamentos para desfazer.
--   Produto de nome igual ao de um prato (único) é ligado sozinho.
-- • Saídas extraordinárias (vencimento, perda, refeição da equipe, cortesia,
--   outro): cozinha e nutrição registram com justificativa; nutrição ou
--   proprietário cancelam com motivo. Nada é apagado.
-- • Inventário cego: quem tem a função inventário conta todos os cortes da
--   casa sem ver o saldo esperado. A comparação contado × esperado só aparece
--   para a nutrição e a gerência, e só depois que as vendas do período
--   considerado chegaram do Gibar.
-- • Saldo do estoque = entradas conferidas − saídas − vendas; os lotes são
--   consumidos do que vence primeiro. Saldo negativo aparece (não é escondido).
-- • Nenhuma tabela deste módulo guarda R$.
-- Pode rodar de novo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Início da baixa pelas vendas, por casa
-- ---------------------------------------------------------------------
create table if not exists porcionados_casas (
  estabelecimento_id uuid primary key references estabelecimentos(id),
  baixa_desde        date not null,
  atualizado_por     uuid default auth.uid(),
  atualizado_em      timestamptz not null default now()
);
alter table porcionados_casas enable row level security;
drop policy if exists leitura on porcionados_casas;
create policy leitura on porcionados_casas for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or tem_funcao(estabelecimento_id, 'cozinha') or pode_ver_custos(estabelecimento_id));
revoke all on porcionados_casas from public;
grant select on porcionados_casas to authenticated;

-- ---------------------------------------------------------------------
-- 2. Produto vendido no Gibar → prato
-- ---------------------------------------------------------------------
create table if not exists vinculos_venda_pratos (
  estabelecimento_id uuid not null references estabelecimentos(id),
  chave              text not null,                      -- mesma chave de vendas_produtos ('cod:133')
  prato_id           uuid references pratos_porcionados(id),
  ignorar            boolean not null default false,     -- produto sem proteína (bebida, sobremesa…)
  automatico         boolean not null default false,     -- ligado sozinho pelo nome igual
  atualizado_por     uuid default auth.uid(),
  atualizado_em      timestamptz not null default now(),
  primary key (estabelecimento_id, chave),
  check (ignorar = (prato_id is null))
);
alter table vinculos_venda_pratos enable row level security;
drop policy if exists leitura on vinculos_venda_pratos;
create policy leitura on vinculos_venda_pratos for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
revoke all on vinculos_venda_pratos from public;
grant select on vinculos_venda_pratos to authenticated;

-- ---------------------------------------------------------------------
-- 3. Saídas extraordinárias
-- ---------------------------------------------------------------------
create table if not exists saidas_porcoes (
  id                  uuid primary key default gen_random_uuid(),
  numero              bigint generated always as identity,
  estabelecimento_id  uuid not null references estabelecimentos(id),
  corte_id            uuid not null references cortes_porcionados(id),
  quantidade          numeric not null check (quantidade > 0),   -- na unidade do corte (porções, gramas, unidades)
  motivo              text not null check (motivo in ('vencimento', 'perda', 'refeicao_equipe', 'cortesia', 'outro')),
  observacao          text not null check (length(btrim(observacao)) >= 3),
  registrado_por      uuid not null default auth.uid(),
  registrado_em       timestamptz not null default now(),
  cancelada_por       uuid,
  cancelada_em        timestamptz,
  motivo_cancelamento text,
  check ((cancelada_em is null) = (motivo_cancelamento is null))
);
create index if not exists saidas_porcoes_casa on saidas_porcoes (estabelecimento_id, corte_id, registrado_em);
alter table saidas_porcoes enable row level security;
drop policy if exists leitura on saidas_porcoes;
create policy leitura on saidas_porcoes for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or tem_funcao(estabelecimento_id, 'cozinha') or pode_ver_custos(estabelecimento_id));
revoke all on saidas_porcoes from public;
grant select on saidas_porcoes to authenticated;

-- ---------------------------------------------------------------------
-- 4. Inventário cego
-- ---------------------------------------------------------------------
create table if not exists inventarios_porcoes (
  id                  uuid primary key default gen_random_uuid(),
  numero              bigint generated always as identity,
  estabelecimento_id  uuid not null references estabelecimentos(id),
  vendas_ate          date not null,                  -- último dia de vendas já servido quando contou
  contado_por         uuid not null default auth.uid(),
  contado_em          timestamptz not null default now(),
  observacao          text
);
create index if not exists inventarios_porcoes_casa on inventarios_porcoes (estabelecimento_id, contado_em desc);
create table if not exists inventario_porcoes_itens (
  inventario_id  uuid not null references inventarios_porcoes(id),
  corte_id       uuid not null references cortes_porcionados(id),
  quantidade     numeric not null check (quantidade >= 0),   -- na unidade do corte
  primary key (inventario_id, corte_id)
);
drop trigger if exists somente_insercao on inventarios_porcoes;
create trigger somente_insercao before update or delete on inventarios_porcoes
  for each row execute function calc.tg_somente_insercao();
drop trigger if exists somente_insercao on inventario_porcoes_itens;
create trigger somente_insercao before update or delete on inventario_porcoes_itens
  for each row execute function calc.tg_somente_insercao();

alter table inventarios_porcoes enable row level security;
alter table inventario_porcoes_itens enable row level security;
-- quem contou vê a própria contagem; nutrição e gerência veem todas
drop policy if exists leitura on inventarios_porcoes;
create policy leitura on inventarios_porcoes for select using (
  contado_por = auth.uid() or tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
drop policy if exists leitura on inventario_porcoes_itens;
create policy leitura on inventario_porcoes_itens for select using (
  exists (select 1 from inventarios_porcoes i where i.id = inventario_id));
revoke all on inventarios_porcoes, inventario_porcoes_itens from public;
grant select on inventarios_porcoes, inventario_porcoes_itens to authenticated;

do $$
declare t text;
begin
  foreach t in array array['porcionados_casas', 'vinculos_venda_pratos', 'saidas_porcoes', 'inventarios_porcoes', 'inventario_porcoes_itens']
  loop
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I
                    for each row execute function calc.tg_auditar()', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on porcionados_casas, vinculos_venda_pratos, saidas_porcoes, inventarios_porcoes, inventario_porcoes_itens from anon';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 5. Cálculo
-- ---------------------------------------------------------------------
create or replace function calc.exigir_gestor_casa(p_estab uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (eh_admin() or papel_em(p_estab) in ('admin', 'gestor')) then
    raise exception 'Só o administrador ou o proprietário da casa altera isto' using errcode = 'insufficient_privilege';
  end if;
end $$;

create or replace function calc.ve_estoque_porcoes(p_estab uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is null or tem_funcao(p_estab, 'nutricao') or tem_funcao(p_estab, 'cozinha') or pode_ver_custos(p_estab)
$$;

-- Liga sozinho os produtos vendidos (desde o início da baixa) cujo nome é igual ao de um único prato da casa
create or replace function calc.ligar_pratos_pelo_nome(p_estab uuid) returns int
language plpgsql security definer set search_path = public, calc as $$
declare v_desde date; n int;
begin
  select baixa_desde into v_desde from porcionados_casas where estabelecimento_id = p_estab;
  if v_desde is null then return 0; end if;
  with novos as (
    select distinct vp.chave, calc.nome_venda(vp.produto) as nome_cmp
      from vendas_produtos vp
     where vp.estabelecimento_id = p_estab and vp.data_inicio >= v_desde
       and not exists (select 1 from vinculos_venda_pratos v where v.estabelecimento_id = p_estab and v.chave = vp.chave)
  ), pr as (
    select calc.nome_venda(p.nome) as nome_cmp, min(p.id::text)::uuid as prato_id
      from pratos_porcionados p where p.estabelecimento_id = p_estab and p.ativo
     group by 1 having count(*) = 1
  ), par as (
    select distinct on (n.chave) n.chave, pr.prato_id from novos n join pr on pr.nome_cmp = n.nome_cmp order by n.chave
  )
  insert into vinculos_venda_pratos (estabelecimento_id, chave, prato_id, automatico)
  select p_estab, chave, prato_id, true from par
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Baixa pelas vendas, por dia e corte, de vendas_produtos (dia = data_fim da linha)
create or replace function calc.baixas_vendas_porcoes(p_estab uuid, p_ate date)
returns table (data date, corte_id uuid, quantidade numeric)
language sql stable security definer set search_path = public, calc as $$
  select vp.data_fim, i.corte_id, sum(vp.quantidade * i.quantidade)
    from porcionados_casas pc
    join vendas_produtos vp on vp.estabelecimento_id = pc.estabelecimento_id
                           and vp.data_inicio >= pc.baixa_desde and vp.data_fim <= p_ate
    join vinculos_venda_pratos v on v.estabelecimento_id = vp.estabelecimento_id and v.chave = vp.chave and not v.ignorar
    join pratos_porcionados_itens i on i.prato_id = v.prato_id
   where pc.estabelecimento_id = p_estab
   group by vp.data_fim, i.corte_id
$$;

-- Saldo esperado por corte num momento: entradas e saídas até o momento; vendas até o dia dado
create or replace function calc.saldo_porcoes(p_estab uuid, p_momento timestamptz, p_vendas_ate date)
returns table (corte_id uuid, entradas numeric, saidas numeric, vendas numeric, saldo numeric)
language sql stable security definer set search_path = public, calc as $$
  with e as (
    select m.corte_id, sum(m.quantidade) q from movimentos_porcoes m
     where m.estabelecimento_id = p_estab and m.criado_em <= p_momento group by 1
  ), s as (
    select x.corte_id, sum(x.quantidade) q from saidas_porcoes x
     where x.estabelecimento_id = p_estab and x.registrado_em <= p_momento
       and (x.cancelada_em is null or x.cancelada_em > p_momento) group by 1
  ), v as (
    select b.corte_id, sum(b.quantidade) q from calc.baixas_vendas_porcoes(p_estab, p_vendas_ate) b group by 1
  ), c as (select corte_id from e union select corte_id from s union select corte_id from v)
  select c.corte_id, coalesce(e.q, 0), coalesce(s.q, 0), coalesce(v.q, 0),
         coalesce(e.q, 0) - coalesce(s.q, 0) - coalesce(v.q, 0)
    from c left join e using (corte_id) left join s using (corte_id) left join v using (corte_id)
$$;

-- Lotes com o que sobra de cada um: o consumo (saídas + vendas) sai do que vence primeiro
create or replace function calc.lotes_porcoes_fifo(p_estab uuid)
returns table (lote_id uuid, codigo text, corte_id uuid, entrada numeric, quantidade numeric, validade date,
               recebido_em timestamptz, producao_item_id uuid)
language sql stable security definer set search_path = public, calc as $$
  with l as (
    select l.id, l.codigo, l.corte_id, l.validade, l.recebido_em, l.producao_item_id, sum(m.quantidade) q
      from lotes_porcoes l join movimentos_porcoes m on m.lote_id = l.id
     where l.estabelecimento_id = p_estab
     group by l.id
  ), consumo as (
    select s.corte_id, s.saidas + s.vendas as q from calc.saldo_porcoes(p_estab, now(), calc.hoje_casa()) s
  ), acum as (
    select l.*, sum(l.q) over (partition by l.corte_id order by l.validade, l.recebido_em, l.codigo
                               rows between unbounded preceding and current row) as ate
      from l
  )
  select a.id, a.codigo, a.corte_id, a.q,
         greatest(0, least(a.q, a.ate - coalesce(c.q, 0))), a.validade, a.recebido_em, a.producao_item_id
    from acum a left join consumo c on c.corte_id = a.corte_id
$$;

-- ---------------------------------------------------------------------
-- 6. Estoque (substitui as versões da 0037: agora com saídas e vendas)
-- ---------------------------------------------------------------------
create or replace function public.estoque_porcoes(p_estab uuid)
returns table (corte_id uuid, corte text, controle text, gramatura_g numeric, quantidade numeric, peso_g numeric,
               lotes bigint, proxima_validade date, vencidas numeric)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if not calc.ve_estoque_porcoes(p_estab) then
    raise exception 'Sem acesso ao estoque de porções desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  with s as (select * from calc.saldo_porcoes(p_estab, now(), calc.hoje_casa())),
       l as (select f.corte_id, count(*) n, min(f.validade) prox,
                    coalesce(sum(f.quantidade) filter (where f.validade < calc.hoje_casa()), 0) venc
               from calc.lotes_porcoes_fifo(p_estab) f where f.quantidade > 0 group by 1)
  select c.id, c.nome, c.controle, c.gramatura_g, s.saldo,
         case when c.controle = 'peso' then s.saldo else s.saldo * c.gramatura_g end,
         coalesce(l.n, 0), l.prox, coalesce(l.venc, 0)
    from s join cortes_porcionados c on c.id = s.corte_id
    left join l on l.corte_id = s.corte_id
   where s.saldo <> 0
   order by c.nome, c.gramatura_g;
end $$;

create or replace function public.lotes_porcoes_saldo(p_estab uuid)
returns table (lote_id uuid, codigo text, corte_id uuid, quantidade numeric, validade date, recebido_em timestamptz, producao_numero bigint)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if not calc.ve_estoque_porcoes(p_estab) then
    raise exception 'Sem acesso ao estoque de porções desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select f.lote_id, f.codigo, f.corte_id, f.quantidade, f.validade, f.recebido_em, pr.numero
    from calc.lotes_porcoes_fifo(p_estab) f
    left join producao_porcionados_itens i on i.id = f.producao_item_id
    left join producoes_porcionados pr on pr.id = i.producao_id
   where f.quantidade > 0
   order by f.validade, f.codigo;
end $$;

-- Situação da baixa: início, até que dia as vendas chegaram, produtos sem ligação
create or replace function public.porcionados_situacao(p_estab uuid)
returns table (baixa_desde date, vendas_ate date, produtos_sem_ligacao bigint, quantidade_sem_ligacao numeric)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if not calc.ve_estoque_porcoes(p_estab) then
    raise exception 'Sem acesso ao estoque de porções desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select pc.baixa_desde,
         (select max(vp.data_fim) from vendas_produtos vp where vp.estabelecimento_id = p_estab),
         (select count(distinct vp.chave) from vendas_produtos vp
           where vp.estabelecimento_id = p_estab and vp.data_inicio >= pc.baixa_desde
             and not exists (select 1 from vinculos_venda_pratos v where v.estabelecimento_id = p_estab and v.chave = vp.chave)),
         (select coalesce(sum(vp.quantidade), 0) from vendas_produtos vp
           where vp.estabelecimento_id = p_estab and vp.data_inicio >= pc.baixa_desde
             and not exists (select 1 from vinculos_venda_pratos v where v.estabelecimento_id = p_estab and v.chave = vp.chave))
    from (select null::int) x
    left join porcionados_casas pc on pc.estabelecimento_id = p_estab;
end $$;

-- ---------------------------------------------------------------------
-- 7. Vendas → pratos
-- ---------------------------------------------------------------------
create or replace function public.definir_inicio_baixa_porcionados(p_estab uuid, p_data date)
returns int language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_gestor_casa(p_estab);
  if p_data is null then raise exception 'Informe a data de início' using errcode = 'check_violation'; end if;
  if p_data > calc.hoje_casa() + 1 then raise exception 'A data de início não pode passar de amanhã' using errcode = 'check_violation'; end if;
  insert into porcionados_casas (estabelecimento_id, baixa_desde) values (p_estab, p_data)
  on conflict (estabelecimento_id) do update
     set baixa_desde = excluded.baixa_desde, atualizado_por = auth.uid(), atualizado_em = now();
  return calc.ligar_pratos_pelo_nome(p_estab);
end $$;

-- Produtos vendidos desde o início da baixa (ou nos últimos p_dias), com a ligação atual
create or replace function public.produtos_venda_porcionados(p_estab uuid, p_dias int default 60)
returns table (chave text, produto text, tipo text, quantidade numeric, ultima_venda date,
               prato_id uuid, prato text, ignorar boolean, automatico boolean)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)) then
    raise exception 'Sem acesso às ligações de vendas desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select vp.chave, (array_agg(vp.produto order by vp.data_fim desc))[1], max(vp.tipo), sum(vp.quantidade), max(vp.data_fim),
         v.prato_id, p.nome, coalesce(v.ignorar, false), coalesce(v.automatico, false)
    from vendas_produtos vp
    left join porcionados_casas pc on pc.estabelecimento_id = vp.estabelecimento_id
    left join vinculos_venda_pratos v on v.estabelecimento_id = vp.estabelecimento_id and v.chave = vp.chave
    left join pratos_porcionados p on p.id = v.prato_id
   where vp.estabelecimento_id = p_estab
     and vp.data_inicio >= least(coalesce(pc.baixa_desde, calc.hoje_casa()), calc.hoje_casa() - greatest(coalesce(p_dias, 60), 1))
   group by vp.chave, v.prato_id, p.nome, v.ignorar, v.automatico
   order by (v.prato_id is null and not coalesce(v.ignorar, false)) desc, sum(vp.quantidade) desc;
end $$;

-- Liga um produto a um prato, marca como "sem proteína" (ignorar) ou desfaz (prato nulo e ignorar falso)
create or replace function public.vincular_venda_prato(p_estab uuid, p_chave text, p_prato uuid, p_ignorar boolean default false)
returns void language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_gestor_casa(p_estab);
  if nullif(btrim(coalesce(p_chave, '')), '') is null then
    raise exception 'Produto não informado' using errcode = 'check_violation';
  end if;
  if p_prato is not null and not exists (select 1 from pratos_porcionados where id = p_prato and estabelecimento_id = p_estab) then
    raise exception 'O prato não é desta casa' using errcode = 'check_violation';
  end if;
  if p_prato is null and not coalesce(p_ignorar, false) then
    delete from vinculos_venda_pratos where estabelecimento_id = p_estab and chave = p_chave;
    return;
  end if;
  insert into vinculos_venda_pratos (estabelecimento_id, chave, prato_id, ignorar, automatico)
  values (p_estab, p_chave, case when coalesce(p_ignorar, false) then null else p_prato end, coalesce(p_ignorar, false), false)
  on conflict (estabelecimento_id, chave) do update
     set prato_id = excluded.prato_id, ignorar = excluded.ignorar, automatico = false,
         atualizado_por = auth.uid(), atualizado_em = now();
end $$;

-- Vendas novas e pratos novos: liga sozinho pelo nome
create or replace function calc.tg_vendas_ligar_pratos() returns trigger
language plpgsql security definer set search_path = public, calc as $$
declare r record;
begin
  for r in select distinct n.estabelecimento_id from novas n
            where exists (select 1 from porcionados_casas pc where pc.estabelecimento_id = n.estabelecimento_id) loop
    perform calc.ligar_pratos_pelo_nome(r.estabelecimento_id);
  end loop;
  return null;
end $$;
drop trigger if exists ligar_pratos on vendas_produtos;
create trigger ligar_pratos after insert on vendas_produtos
  referencing new table as novas for each statement execute function calc.tg_vendas_ligar_pratos();

create or replace function calc.tg_pratos_ligar_vendas() returns trigger
language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.ligar_pratos_pelo_nome(new.estabelecimento_id);
  return null;
end $$;
drop trigger if exists ligar_vendas on pratos_porcionados;
create trigger ligar_vendas after insert or update of nome, ativo on pratos_porcionados
  for each row execute function calc.tg_pratos_ligar_vendas();

-- ---------------------------------------------------------------------
-- 8. Saídas extraordinárias
-- ---------------------------------------------------------------------
create or replace function public.registrar_saida_porcionados(p_estab uuid, p_corte uuid, p_quantidade numeric,
                                                              p_motivo text, p_observacao text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_controle text; v_id uuid;
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'cozinha') or tem_funcao(p_estab, 'nutricao')) then
    raise exception 'Só a cozinha ou a nutrição registram saídas' using errcode = 'insufficient_privilege';
  end if;
  select controle into v_controle from cortes_porcionados
   where id = p_corte and (estabelecimento_id is null or estabelecimento_id = p_estab);
  if v_controle is null then raise exception 'O corte não é desta casa' using errcode = 'check_violation'; end if;
  if coalesce(p_quantidade, 0) <= 0 then raise exception 'Informe a quantidade' using errcode = 'check_violation'; end if;
  if v_controle <> 'peso' and p_quantidade <> trunc(p_quantidade) then
    raise exception 'Porções e unidades são números inteiros' using errcode = 'check_violation';
  end if;
  if coalesce(p_motivo, '') not in ('vencimento', 'perda', 'refeicao_equipe', 'cortesia', 'outro') then
    raise exception 'Motivo inválido' using errcode = 'check_violation';
  end if;
  if length(btrim(coalesce(p_observacao, ''))) < 3 then
    raise exception 'Explique a saída (quem, por quê)' using errcode = 'check_violation';
  end if;
  insert into saidas_porcoes (estabelecimento_id, corte_id, quantidade, motivo, observacao)
  values (p_estab, p_corte, p_quantidade, p_motivo, left(btrim(p_observacao), 500))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.cancelar_saida_porcionados(p_saida uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, calc as $$
declare s saidas_porcoes;
begin
  select * into s from saidas_porcoes where id = p_saida for update;
  if s.id is null then raise exception 'Saída não encontrada' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not (tem_funcao(s.estabelecimento_id, 'nutricao') or eh_admin()
                                     or papel_em(s.estabelecimento_id) in ('admin', 'gestor')) then
    raise exception 'Só a nutrição ou o proprietário cancelam saídas' using errcode = 'insufficient_privilege';
  end if;
  if s.cancelada_em is not null then raise exception 'Saída já cancelada' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo do cancelamento' using errcode = 'check_violation';
  end if;
  update saidas_porcoes set cancelada_em = now(), cancelada_por = auth.uid(), motivo_cancelamento = left(btrim(p_motivo), 500)
   where id = p_saida;
end $$;

-- Saídas dos últimos dias, com quem registrou e quem cancelou
create or replace function public.saidas_porcionados_lista(p_estab uuid, p_dias int default 30)
returns table (id uuid, numero bigint, registrado_em timestamptz, corte_id uuid, corte text, controle text, gramatura_g numeric,
               quantidade numeric, motivo text, observacao text, registrado_por text,
               cancelada_em timestamptz, cancelada_por text, motivo_cancelamento text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if not calc.ve_estoque_porcoes(p_estab) then
    raise exception 'Sem acesso às saídas desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select x.id, x.numero, x.registrado_em, c.id, c.nome, c.controle, c.gramatura_g, x.quantidade, x.motivo, x.observacao,
         pr.nome, x.cancelada_em, pc.nome, x.motivo_cancelamento
    from saidas_porcoes x
    join cortes_porcionados c on c.id = x.corte_id
    left join perfis pr on pr.user_id = x.registrado_por
    left join perfis pc on pc.user_id = x.cancelada_por
   where x.estabelecimento_id = p_estab
     and x.registrado_em >= now() - make_interval(days => greatest(coalesce(p_dias, 30), 1))
   order by x.registrado_em desc;
end $$;

-- ---------------------------------------------------------------------
-- 9. Inventário cego
-- ---------------------------------------------------------------------
-- Cortes a contar: os ativos da casa (sem saldo nenhum; a contagem é cega)
create or replace function public.cortes_para_inventario(p_estab uuid)
returns table (corte_id uuid, nome text, controle text, gramatura_g numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not tem_funcao(p_estab, 'inventario') then
    raise exception 'Só quem tem a função inventário conta' using errcode = 'insufficient_privilege';
  end if;
  return query
  select c.id, c.nome, c.controle, c.gramatura_g from cortes_porcionados c
   where c.ativo and (c.estabelecimento_id = p_estab
         or (c.estabelecimento_id is null and exists (select 1 from movimentos_porcoes m where m.corte_id = c.id and m.estabelecimento_id = p_estab)))
   order by c.nome, c.gramatura_g;
end $$;

create or replace function public.registrar_inventario_porcionados(p_estab uuid, p_vendas_ate date, p_itens jsonb, p_observacao text default null)
returns uuid language plpgsql security definer set search_path = public, calc as $$
declare v_id uuid; v_falta text;
begin
  if auth.uid() is not null and not tem_funcao(p_estab, 'inventario') then
    raise exception 'Só quem tem a função inventário conta' using errcode = 'insufficient_privilege';
  end if;
  if p_vendas_ate is null or p_vendas_ate > calc.hoje_casa() or p_vendas_ate < calc.hoje_casa() - 2 then
    raise exception 'O dia de vendas considerado deve ser hoje ou um dos dois dias anteriores' using errcode = 'check_violation';
  end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' then
    raise exception 'Contagem vazia' using errcode = 'check_violation';
  end if;

  drop table if exists _inv;
  create temporary table _inv on commit drop as
  select (x->>'corte_id')::uuid as corte_id, (x->>'quantidade')::numeric as quantidade
    from jsonb_array_elements(p_itens) x;

  select string_agg(c.nome || coalesce(' ' || c.gramatura_g || ' g', ''), ', ') into v_falta
    from cortes_para_inventario(p_estab) c
   where not exists (select 1 from _inv i where i.corte_id = c.corte_id and i.quantidade is not null);
  if v_falta is not null then
    raise exception 'Conte todos os cortes (0 se não houver). Faltou: %', v_falta using errcode = 'check_violation';
  end if;
  if exists (select 1 from _inv i where i.corte_id not in (select corte_id from cortes_para_inventario(p_estab))) then
    raise exception 'Há corte que não é desta casa' using errcode = 'check_violation';
  end if;
  if exists (select 1 from _inv where quantidade < 0) then
    raise exception 'Quantidade negativa' using errcode = 'check_violation';
  end if;
  if exists (select 1 from _inv i join cortes_porcionados c on c.id = i.corte_id
              where c.controle <> 'peso' and i.quantidade <> trunc(i.quantidade)) then
    raise exception 'Porções e unidades são números inteiros' using errcode = 'check_violation';
  end if;
  if exists (select 1 from _inv group by corte_id having count(*) > 1) then
    raise exception 'Corte repetido na contagem' using errcode = 'check_violation';
  end if;

  insert into inventarios_porcoes (estabelecimento_id, vendas_ate, observacao)
  values (p_estab, p_vendas_ate, nullif(left(btrim(coalesce(p_observacao, '')), 500), ''))
  returning id into v_id;
  insert into inventario_porcoes_itens (inventario_id, corte_id, quantidade)
  select v_id, corte_id, quantidade from _inv;
  return v_id;
end $$;

-- Lista de inventários (quem contou vê os seus; nutrição e gerência, todos)
create or replace function public.inventarios_porcionados_lista(p_estab uuid, p_limite int default 30)
returns table (id uuid, numero bigint, contado_em timestamptz, contador text, vendas_ate date, cortes bigint,
               vendas_chegaram boolean, divergencias bigint)
language sql stable security definer set search_path = public, calc as $$
  select i.id, i.numero, i.contado_em, pf.nome, i.vendas_ate,
         (select count(*) from inventario_porcoes_itens x where x.inventario_id = i.id),
         exists (select 1 from vendas_produtos vp where vp.estabelecimento_id = i.estabelecimento_id and vp.data_fim >= i.vendas_ate),
         case when (tem_funcao(i.estabelecimento_id, 'nutricao') or pode_ver_custos(i.estabelecimento_id))
                and exists (select 1 from vendas_produtos vp where vp.estabelecimento_id = i.estabelecimento_id and vp.data_fim >= i.vendas_ate)
              then (select count(*)
                      from (select it.corte_id, it.quantidade from inventario_porcoes_itens it where it.inventario_id = i.id) x
                      full join calc.saldo_porcoes(i.estabelecimento_id, i.contado_em, i.vendas_ate) s on s.corte_id = x.corte_id
                     where coalesce(x.quantidade, 0) <> coalesce(s.saldo, 0))
         end
    from inventarios_porcoes i
    left join perfis pf on pf.user_id = i.contado_por
   where i.estabelecimento_id = p_estab
     and (i.contado_por = auth.uid() or tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab))
   order by i.contado_em desc
   limit greatest(coalesce(p_limite, 30), 1)
$$;

-- Contado × esperado (só nutrição e gerência; só depois que as vendas do dia considerado chegaram)
create or replace function public.inventario_porcionados_resultado(p_inventario uuid)
returns table (corte_id uuid, corte text, controle text, gramatura_g numeric, contado numeric, esperado numeric,
               diferenca numeric, entradas numeric, saidas numeric, vendas numeric)
language plpgsql stable security definer set search_path = public, calc as $$
declare i inventarios_porcoes;
begin
  select * into i from inventarios_porcoes where id = p_inventario;
  if i.id is null then raise exception 'Inventário não encontrado' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not (tem_funcao(i.estabelecimento_id, 'nutricao') or pode_ver_custos(i.estabelecimento_id)) then
    raise exception 'O resultado do inventário é só da nutrição e da gerência' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from vendas_produtos vp where vp.estabelecimento_id = i.estabelecimento_id and vp.data_fim >= i.vendas_ate) then
    raise exception 'As vendas de % ainda não chegaram do Gibar', to_char(i.vendas_ate, 'DD/MM') using errcode = 'check_violation';
  end if;
  return query
  with x as (select it.corte_id, it.quantidade from inventario_porcoes_itens it where it.inventario_id = p_inventario),
       s as (select * from calc.saldo_porcoes(i.estabelecimento_id, i.contado_em, i.vendas_ate))
  select c.id, c.nome, c.controle, c.gramatura_g, x.quantidade, coalesce(s.saldo, 0),
         coalesce(x.quantidade, 0) - coalesce(s.saldo, 0),
         coalesce(s.entradas, 0), coalesce(s.saidas, 0), coalesce(s.vendas, 0)
    from x full join s on s.corte_id = x.corte_id
    join cortes_porcionados c on c.id = coalesce(x.corte_id, s.corte_id)
   where x.corte_id is not null or s.saldo <> 0
   order by (coalesce(x.quantidade, 0) - coalesce(s.saldo, 0)) = 0, c.nome, c.gramatura_g;
end $$;

-- ---------------------------------------------------------------------
-- 10. Permissões
-- ---------------------------------------------------------------------
revoke all on function calc.ligar_pratos_pelo_nome(uuid), calc.baixas_vendas_porcoes(uuid, date),
                       calc.saldo_porcoes(uuid, timestamptz, date), calc.lotes_porcoes_fifo(uuid),
                       calc.exigir_gestor_casa(uuid), calc.ve_estoque_porcoes(uuid) from public;
grant execute on function public.porcionados_situacao(uuid), public.definir_inicio_baixa_porcionados(uuid, date),
                          public.produtos_venda_porcionados(uuid, int), public.vincular_venda_prato(uuid, text, uuid, boolean),
                          public.registrar_saida_porcionados(uuid, uuid, numeric, text, text),
                          public.cancelar_saida_porcionados(uuid, text), public.saidas_porcionados_lista(uuid, int),
                          public.cortes_para_inventario(uuid),
                          public.registrar_inventario_porcionados(uuid, date, jsonb, text),
                          public.inventarios_porcionados_lista(uuid, int), public.inventario_porcionados_resultado(uuid)
  to authenticated;
