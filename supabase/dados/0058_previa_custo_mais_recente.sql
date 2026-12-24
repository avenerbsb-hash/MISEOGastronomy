-- Só consulta: não muda nada. Rodar ANTES da migração 0058.
-- Mostra os insumos cujo custo muda com a regra "vale o registro mais recente":
-- hoje vale uma compra antiga e passaria a valer um preço de referência mais novo.
-- Lista vazia = nenhum custo muda.
with r as (
  select h.*, row_number() over (partition by insumo_id, estabelecimento_id order by (fonte = 'referencia'), data_compra desc, validado_em desc nulls last, criado_em desc) as hoje,
         row_number() over (partition by insumo_id, estabelecimento_id order by data_compra desc, (fonte = 'referencia'), validado_em desc nulls last, criado_em desc) as novo
    from historico_precos h
   where status = 'validado' and valor_total > 0 and data_compra <= (now() at time zone 'America/Sao_Paulo')::date
)
select e.nome as casa, i.nome as insumo,
       a.data_compra as data_compra_atual, round(a.custo_unitario_base * f.fator, 2) as custo_hoje,
       n.data_compra as data_referencia, round(n.custo_unitario_base * f.fator, 2) as custo_com_a_regra,
       f.medida, round((n.custo_unitario_base / a.custo_unitario_base - 1) * 100, 1) as muda_pct,
       n.observacao as origem_da_referencia
  from r a join r n on n.insumo_id = a.insumo_id and n.estabelecimento_id = a.estabelecimento_id and n.novo = 1
  join insumos i on i.id = a.insumo_id
  join estabelecimentos e on e.id = a.estabelecimento_id
  cross join lateral (select case when i.dimensao = 'contagem' then 1 else 1000 end as fator,
                             case i.dimensao when 'massa' then 'R$/kg' when 'volume' then 'R$/L' else 'R$/un' end as medida) f
 where a.hoje = 1 and a.id <> n.id and a.custo_unitario_base <> n.custo_unitario_base
 order by e.nome, abs(n.custo_unitario_base / a.custo_unitario_base - 1) desc;
