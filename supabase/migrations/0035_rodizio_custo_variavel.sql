-- =====================================================================
-- 0035 — Rodízio: custo variável pelo consumo médio
-- • O PDV lança o ingresso do rodízio (ex.: "RODIZIO MALIBU 169") e, a R$ 0, cada peça ou
--   bebida que sai para a mesa (ex.: "ROD SASHIMI SALMAO"). O PDV só dá o total por produto
--   e dia, não por mesa.
-- • Cada produto vendido pode ser marcado na casa como:
--     ingresso   → 1 unidade = 1 pessoa; diz se dá direito a bebidas sem álcool e/ou com álcool
--     comida     → consumo do rodízio (peças, entradas, sobremesas)
--     sem_alcool → bebida sem álcool do rodízio (água, refri, matte, drinks sem álcool)
--     alcool     → drink com álcool do rodízio
--   O consumo continua ligado à ficha da peça (vinculos_venda), que dá o custo de cada lançamento.
-- • Custo por pessoa, semana a semana (segunda a domingo, dentro do período filtrado):
--     comida     = custo da comida da semana ÷ todas as pessoas do rodízio
--     sem álcool = custo das bebidas sem álcool ÷ pessoas com direito a elas
--     com álcool = custo dos drinks com álcool ÷ pessoas com direito a eles
--   Custo do ingresso = comida + (sem álcool, se tem direito) + (com álcool, se tem direito).
-- • No CMV real o custo vai para o ingresso (que tem a venda); o consumo sai da conta
--   (situação "rodizio") para não contar duas vezes.
-- • Lançamento de consumo sem ficha com custo fica fora da soma; a tela mostra quanto falta.
-- Pode rodar de novo.
-- =====================================================================

create table if not exists rodizio_vendas (
  estabelecimento_id  uuid not null references estabelecimentos(id),
  chave               text not null,          -- mesma chave de vendas_produtos ('cod:1824')
  papel               text not null check (papel in ('ingresso', 'comida', 'sem_alcool', 'alcool')),
  inclui_sem_alcool   boolean not null default false,
  inclui_alcool       boolean not null default false,
  atualizado_por      uuid default auth.uid(),
  atualizado_em       timestamptz not null default now(),
  primary key (estabelecimento_id, chave),
  check (papel = 'ingresso' or (not inclui_sem_alcool and not inclui_alcool))
);

alter table rodizio_vendas enable row level security;
drop policy if exists leitura on rodizio_vendas;
create policy leitura on rodizio_vendas for select
  using (estabelecimento_id = any ((select public.casas_com_custos())::uuid[]));
revoke all on rodizio_vendas from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on rodizio_vendas from anon';
  end if;
end $$;
revoke insert, update, delete, truncate on rodizio_vendas from authenticated;
grant select on rodizio_vendas to authenticated;

-- Marca (ou desmarca, com p_papel nulo) um produto vendido como parte do rodízio
create or replace function public.marcar_rodizio(p_estab uuid, p_chave text, p_papel text,
                                                 p_inclui_sem_alcool boolean default false,
                                                 p_inclui_alcool boolean default false)
returns void language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_vendas(p_estab);
  if nullif(btrim(coalesce(p_chave, '')), '') is null then
    raise exception 'Produto não informado' using errcode = 'check_violation';
  end if;
  if p_papel is null then
    delete from rodizio_vendas where estabelecimento_id = p_estab and chave = p_chave;
    return;
  end if;
  if p_papel not in ('ingresso', 'comida', 'sem_alcool', 'alcool') then
    raise exception 'Papel inválido: %', p_papel using errcode = 'check_violation';
  end if;
  insert into rodizio_vendas (estabelecimento_id, chave, papel, inclui_sem_alcool, inclui_alcool)
  values (p_estab, p_chave, p_papel,
          p_papel = 'ingresso' and coalesce(p_inclui_sem_alcool, false),
          p_papel = 'ingresso' and coalesce(p_inclui_alcool, false))
  on conflict (estabelecimento_id, chave) do update
     set papel = excluded.papel, inclui_sem_alcool = excluded.inclui_sem_alcool,
         inclui_alcool = excluded.inclui_alcool, atualizado_por = auth.uid(), atualizado_em = now();
end $$;

-- ---------------------------------------------------------------------
-- Vendas custeadas, agora com o rodízio: o ingresso recebe o custo médio por pessoa da semana.
-- Colunas novas: papel, inclui_sem_alcool, inclui_alcool, semana e, no ingresso, as três partes
-- do custo por pessoa (comida, sem álcool, com álcool).
-- ---------------------------------------------------------------------
drop function if exists calc.vendas_custeadas(uuid, date, date);
create function calc.vendas_custeadas(p_estab uuid, p_inicio date, p_fim date)
returns table (chave text, codigo text, produto text, tipo text, data_ref date, quantidade numeric,
               valor numeric, valor_sem_servico numeric, item_id uuid, receita_id uuid, ignorar boolean,
               automatico boolean, custo_unit numeric, papel text, inclui_sem_alcool boolean,
               inclui_alcool boolean, semana date, custo_comida numeric, custo_sem_alcool numeric,
               custo_alcool numeric)
language sql stable as $$
  with v as materialized (
    select vp.chave, vp.codigo, vp.produto, vp.tipo, vp.quantidade, vp.valor, vp.valor_sem_servico,
           -- custo da semana: fim da semana da venda (domingo), sem passar do fim da linha nem de hoje
           least(vp.data_fim, (date_trunc('week', vp.data_fim) + interval '6 days')::date, calc.hoje_casa()) as data_ref,
           date_trunc('week', vp.data_fim)::date as semana,
           vv.item_id, coalesce(vv.ignorar, false) as ignorar, coalesce(vv.automatico, false) as automatico,
           it.receita_id, rv.papel, coalesce(rv.inclui_sem_alcool, false) as inclui_sem_alcool,
           coalesce(rv.inclui_alcool, false) as inclui_alcool
      from vendas_produtos vp
      left join vinculos_venda vv on vv.estabelecimento_id = vp.estabelecimento_id and vv.chave = vp.chave
      left join itens_cardapio it on it.id = vv.item_id
      left join rodizio_vendas rv on rv.estabelecimento_id = vp.estabelecimento_id and rv.chave = vp.chave
     where vp.estabelecimento_id = p_estab and vp.data_fim between p_inicio and p_fim
  ), c as materialized (
    select d.receita_id, d.data_ref,
           calc.custo_unitario_receita(d.receita_id, p_estab, (d.data_ref + 1)::timestamptz - interval '1 second') as custo
      from (select distinct v.receita_id, v.data_ref from v where v.receita_id is not null) d
  ), b as materialized (
    select v.*, c.custo
      from v left join c on c.receita_id = v.receita_id and c.data_ref = v.data_ref
  ), pool as (
    -- por semana: pessoas de cada direito e custo de cada tipo de consumo (só o que tem custo)
    select b.semana,
           sum(b.quantidade) filter (where b.papel = 'ingresso') as p_todos,
           sum(b.quantidade) filter (where b.papel = 'ingresso' and b.inclui_sem_alcool) as p_sa,
           sum(b.quantidade) filter (where b.papel = 'ingresso' and b.inclui_alcool) as p_al,
           sum(b.quantidade * b.custo) filter (where b.papel = 'comida' and not b.ignorar) as c_com,
           sum(b.quantidade * b.custo) filter (where b.papel = 'sem_alcool' and not b.ignorar) as c_sa,
           sum(b.quantidade * b.custo) filter (where b.papel = 'alcool' and not b.ignorar) as c_al
      from b
     where b.papel is not null
     group by b.semana
  ), t as (
    select b.*,
           case when b.papel = 'ingresso' and p.p_todos > 0 then coalesce(p.c_com, 0) / p.p_todos end as pc_com,
           case when b.papel = 'ingresso' and b.inclui_sem_alcool and p.p_sa > 0 then coalesce(p.c_sa, 0) / p.p_sa end as pc_sa,
           case when b.papel = 'ingresso' and b.inclui_alcool and p.p_al > 0 then coalesce(p.c_al, 0) / p.p_al end as pc_al,
           p.c_com
      from b left join pool p on p.semana = b.semana
  )
  select t.chave, t.codigo, t.produto, t.tipo, t.data_ref, t.quantidade, t.valor, t.valor_sem_servico,
         t.item_id, t.receita_id, t.ignorar, t.automatico,
         -- ingresso sem nenhuma comida com custo na semana fica sem custo (não vira CMV zero)
         case when t.papel = 'ingresso' then
                case when t.c_com is not null then t.pc_com + coalesce(t.pc_sa, 0) + coalesce(t.pc_al, 0) end
              else t.custo end,
         t.papel, t.inclui_sem_alcool, t.inclui_alcool, t.semana, t.pc_com, t.pc_sa, t.pc_al
    from t
$$;

-- Vendas por produto: mesmo retorno; o ingresso do rodízio tem custo sem precisar de ficha e o
-- consumo do rodízio aparece com a situação "rodizio" (fora do CMV real, o custo está no ingresso)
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
           bool_or((vc.receita_id is not null or vc.papel = 'ingresso') and vc.custo_unit is null) as falta_custo,
           max(vc.papel) as papel, bool_or(vc.inclui_sem_alcool) as sa, bool_or(vc.inclui_alcool) as al
      from calc.vendas_custeadas(p_estab, p_inicio, p_fim) vc
     group by vc.chave
  ), h as (
    select g.*,
           case when g.papel = 'ingresso'
                then 'Rodízio: comida' || case when g.sa then ' + sem álcool' else '' end
                                       || case when g.al then ' + com álcool' else '' end
                else coalesce(it.nome_exibicao, r.nome) end as item_nome,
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
         case when not h.falta_custo and h.liquido > 0 and h.papel is distinct from 'comida'
                   and h.papel is distinct from 'sem_alcool' and h.papel is distinct from 'alcool'
              then round(100 * h.custo / h.liquido, 1) end,
         case when h.preco_pub > 0 then round(100 * h.custo_hoje / h.preco_pub, 1) end,
         case when h.ignorar then 'ignorado'
              when h.papel in ('comida', 'sem_alcool', 'alcool') then 'rodizio'
              when h.papel = 'ingresso' then case when h.falta_custo then 'sem_custo' else 'ok' end
              when h.item_id is null then 'sem_ligacao'
              when h.falta_custo then 'sem_custo'
              else 'ok' end
    from h
   order by h.liquido desc nulls last, h.produto;
end $$;

-- Vendas por dia: o consumo do rodízio sai da conta (o custo dele já está no ingresso)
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
    select distinct vc.chave, vc.data_ref, vc.custo_unit, vc.item_id,
           vc.ignorar or coalesce(vc.papel in ('comida', 'sem_alcool', 'alcool'), false) as fora
      from calc.vendas_custeadas(p_estab, p_inicio, p_fim) vc
  )
  select b.dia, round(sum(b.valor), 2), round(sum(b.valor_sem_servico), 2),
         round(sum(b.valor_sem_servico) filter (where c.custo_unit is not null and not c.fora), 2),
         round(sum(b.quantidade * c.custo_unit) filter (where c.custo_unit is not null and not c.fora), 2),
         case when sum(b.valor_sem_servico) filter (where c.custo_unit is not null and not c.fora) > 0
              then round(100 * sum(b.quantidade * c.custo_unit) filter (where c.custo_unit is not null and not c.fora)
                         / sum(b.valor_sem_servico) filter (where c.custo_unit is not null and not c.fora), 1) end
    from base b
    left join custo c on c.chave = b.chave
         and c.data_ref = least(b.data_fim, (date_trunc('week', b.data_fim) + interval '6 days')::date, calc.hoje_casa())
   group by b.dia
   order by b.dia;
end $$;

-- ---------------------------------------------------------------------
-- Rodízio por modelo de ingresso: pessoas, vendas, custo médio por pessoa (e as três partes) e CMV
-- ---------------------------------------------------------------------
create or replace function public.rodizio_por_modelo(p_estab uuid, p_inicio date, p_fim date)
returns table (chave text, produto text, inclui_sem_alcool boolean, inclui_alcool boolean,
               pessoas numeric, vendas_sem_servico numeric, preco_medio numeric,
               custo_comida_pessoa numeric, custo_sem_alcool_pessoa numeric, custo_alcool_pessoa numeric,
               custo_pessoa numeric, custo_total numeric, cmv_pct numeric)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_custos(p_estab);
  return query
  with g as (
    select vc.chave, max(vc.produto) as produto, bool_or(vc.inclui_sem_alcool) as sa, bool_or(vc.inclui_alcool) as al,
           sum(vc.quantidade) as pessoas, sum(vc.valor_sem_servico) as liquido,
           sum(vc.quantidade * vc.custo_comida) as c_com, sum(vc.quantidade * vc.custo_sem_alcool) as c_sa,
           sum(vc.quantidade * vc.custo_alcool) as c_al, sum(vc.quantidade * vc.custo_unit) as custo,
           bool_or(vc.custo_unit is null) as falta
      from calc.vendas_custeadas(p_estab, p_inicio, p_fim) vc
     where vc.papel = 'ingresso' and not vc.ignorar
     group by vc.chave
  )
  select g.chave, g.produto, g.sa, g.al, round(g.pessoas, 0), round(g.liquido, 2),
         case when g.pessoas > 0 then round(g.liquido / g.pessoas, 2) end,
         case when g.pessoas > 0 then round(g.c_com / g.pessoas, 2) end,
         case when g.pessoas > 0 and g.sa then round(g.c_sa / g.pessoas, 2) end,
         case when g.pessoas > 0 and g.al then round(g.c_al / g.pessoas, 2) end,
         case when g.pessoas > 0 and not g.falta then round(g.custo / g.pessoas, 2) end,
         case when not g.falta then round(g.custo, 2) end,
         case when not g.falta and g.liquido > 0 then round(100 * g.custo / g.liquido, 1) end
    from g
   order by g.liquido desc, g.produto;
end $$;

-- Consumo do rodízio por tipo: lançamentos, quanto tem ficha com custo, custo e média por pessoa
create or replace function public.rodizio_consumo(p_estab uuid, p_inicio date, p_fim date)
returns table (papel text, lancamentos numeric, lancamentos_sem_custo numeric, produtos int,
               produtos_sem_custo int, custo numeric, pessoas_com_direito numeric,
               lancamentos_por_pessoa numeric, custo_por_pessoa numeric)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_custos(p_estab);
  return query
  with vc as materialized (
    select * from calc.vendas_custeadas(p_estab, p_inicio, p_fim) x where x.papel is not null and not x.ignorar
  ), pes as (
    select sum(vc.quantidade) as todos,
           sum(vc.quantidade) filter (where vc.inclui_sem_alcool) as sa,
           sum(vc.quantidade) filter (where vc.inclui_alcool) as al
      from vc where vc.papel = 'ingresso'
  ), prod as (
    select vc.papel, vc.chave, sum(vc.quantidade) as qtd,
           sum(vc.quantidade) filter (where vc.custo_unit is null) as qtd_sem,
           sum(vc.quantidade * vc.custo_unit) as custo
      from vc where vc.papel <> 'ingresso'
     group by vc.papel, vc.chave
  ), tp as (
    select prod.papel, sum(prod.qtd) as qtd, coalesce(sum(prod.qtd_sem), 0) as qtd_sem, count(*)::int as n,
           (count(*) filter (where prod.qtd_sem > 0))::int as n_sem, coalesce(sum(prod.custo), 0) as custo
      from prod group by prod.papel
  )
  select tp.papel, round(tp.qtd, 0), round(tp.qtd_sem, 0), tp.n, tp.n_sem, round(tp.custo, 2),
         round(d.pessoas, 0),
         case when d.pessoas > 0 then round(tp.qtd / d.pessoas, 1) end,
         case when d.pessoas > 0 then round(tp.custo / d.pessoas, 2) end
    from tp cross join pes
    cross join lateral (select case tp.papel when 'comida' then pes.todos when 'sem_alcool' then pes.sa else pes.al end as pessoas) d
   order by array_position(array['comida', 'sem_alcool', 'alcool'], tp.papel);
end $$;

revoke all on function public.marcar_rodizio(uuid, text, text, boolean, boolean),
                       public.rodizio_por_modelo(uuid, date, date), public.rodizio_consumo(uuid, date, date) from public;
grant execute on function public.marcar_rodizio(uuid, text, text, boolean, boolean),
                          public.rodizio_por_modelo(uuid, date, date), public.rodizio_consumo(uuid, date, date) to authenticated;
