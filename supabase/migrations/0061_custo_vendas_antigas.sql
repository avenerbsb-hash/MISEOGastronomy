-- =====================================================================
-- 0061 · Venda anterior à ficha usa o primeiro custo da ficha
-- • Antes: venda de um dia em que a ficha ainda não existia ficava "ficha sem custo".
-- • Agora: usa o custo da primeira versão aprovada da ficha. Se naquele dia ainda
--   faltava preço de algum ingrediente, usa o custo de hoje.
-- • Venda que já tinha custo no próprio dia continua com o mesmo custo.
-- • Ficha que hoje não tem custo (sem receita ou sem preço) continua "sem custo".
-- • Vale para todas as casas: telas Vendas e Grupo e a conta do rodízio.
-- • Não altera ficha, preço nem venda gravada. Pode rodar de novo.
-- =====================================================================
begin;

create or replace function calc.primeiro_custo_receita(p_receita uuid, p_estab uuid)
returns numeric language sql stable as $$
  select coalesce(
    (select calc.custo_unitario_receita(p_receita, p_estab, min(vigente_desde)) from versoes_receita
      where receita_id = p_receita and status in ('aprovada', 'arquivada') and vigente_desde <= now()),
    calc.custo_unitario_receita(p_receita, p_estab))
$$;

-- Igual à 0035, com o passo "f" a mais
create or replace function calc.vendas_custeadas(p_estab uuid, p_inicio date, p_fim date)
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
  ), f as materialized (
    -- venda de antes da ficha (ou do preço): usa o primeiro custo da ficha
    select d.receita_id, calc.primeiro_custo_receita(d.receita_id, p_estab) as custo
      from (select distinct c.receita_id from c where c.custo is null) d
  ), b as materialized (
    select v.*, coalesce(c.custo, f.custo) as custo
      from v
      left join c on c.receita_id = v.receita_id and c.data_ref = v.data_ref
      left join f on f.receita_id = v.receita_id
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

commit;

-- Resultado: vendas de dezembro por casa, já com a regra nova
select e.nome as casa, round(sum(v.valor_sem_servico), 2) as vendas,
       round(100 * sum(v.valor_sem_servico) filter (where v.item_id is not null) / nullif(sum(v.valor_sem_servico), 0), 1) as pct_ligadas_a_ficha,
       round(100 * sum(v.valor_sem_servico) filter (where v.custo_unit is not null and not v.ignorar) / nullif(sum(v.valor_sem_servico), 0), 1) as pct_com_custo,
       round(100 * sum(v.quantidade * v.custo_unit) filter (where v.custo_unit is not null and not v.ignorar)
             / nullif(sum(v.valor_sem_servico) filter (where v.custo_unit is not null and not v.ignorar), 0), 1) as cmv_pct
  from estabelecimentos e
  cross join lateral calc.vendas_custeadas(e.id, date '2026-12-01', calc.hoje_casa()) v
 group by e.nome
 order by e.nome;
