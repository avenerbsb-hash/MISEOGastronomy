-- =====================================================================
-- 0036 — Fichas técnicas completas no esquema "bi" (somente leitura)
-- Para outros apps (ex.: app de fichas técnicas) lerem do MISEO, pelo mesmo
-- usuário "powerbi_leitura" da migração 0032:
-- • bi.fichas_tecnicas — cada ficha e preparo com a versão aprovada vigente
--   (rendimento, porção, validade, modo de preparo, apresentação, observações)
-- • bi.ficha_itens    — os itens (insumos e preparos) da versão vigente
-- • bi.ficha_custos   — custo de hoje por casa, com preço de venda e CMV
--   quando a ficha está no cardápio da casa
-- Rascunhos e versões arquivadas não aparecem. Custos vêm das mesmas
-- funções do app (nenhuma regra nova). Nenhum dado muda. Pode rodar de novo.
-- =====================================================================

create or replace view bi.fichas_tecnicas as
select r.id as receita_id, r.codigo, r.nome,
       case r.tipo when 'final' then 'ficha' else 'preparo' end as tipo,
       c.nome as categoria, cp.nome as categoria_grupo,
       r.estabelecimento_id as casa_exclusiva_id,        -- vazio = vale para todas as casas
       e.nome as casa_exclusiva,
       r.dimensao_saida::text as dimensao_saida,
       v.id as versao_id, v.numero as versao, v.aprovado_em as aprovada_em, v.vigente_desde,
       v.rendimento_quantidade, v.rendimento_unidade, v.porcao_descricao as porcao,
       v.validade_horas, v.modo_preparo, v.apresentacao, v.observacoes, v.foto_url,
       r.ativo
  from receitas r
  join versoes_receita v on v.receita_id = r.id and v.status = 'aprovada'
  left join categorias c        on c.id = r.categoria_id
  left join categorias cp       on cp.id = c.pai_id
  left join estabelecimentos e  on e.id = r.estabelecimento_id;

create or replace view bi.ficha_itens as
select v.receita_id, ci.id as item_linha_id, ci.ordem, ci.etapa,
       case when ci.insumo_id is not null then 'insumo' else 'preparo' end as item_tipo,
       coalesce(ci.insumo_id, ci.subproduto_id) as item_id,
       coalesce(i.codigo, s.codigo) as item_codigo,
       coalesce(i.nome, s.nome) as item_nome,
       ci.quantidade, ci.unidade, ci.observacao
  from componentes_receita ci
  join versoes_receita v on v.id = ci.versao_id and v.status = 'aprovada'
  left join insumos i  on i.id = ci.insumo_id
  left join receitas s on s.id = ci.subproduto_id;

create or replace view bi.ficha_custos as
with b as materialized (
  select r.id as receita_id, e.id as casa_id, e.nome as casa,
         case when r.tipo = 'final' then 'porção'
              else case r.dimensao_saida when 'volume' then 'mL' when 'massa' then 'g' else 'un' end end as unidade_custo,
         calc.bi_custo(r.id, e.id) as custo,
         (select calc.bi_preco(it.id)
            from itens_cardapio it join cardapios cd on cd.id = it.cardapio_id
           where it.receita_id = r.id and it.ativo and cd.estabelecimento_id = e.id
             and cd.status <> 'arquivado' and calc.bi_preco(it.id) is not null
           order by (cd.status = 'publicado') desc, it.id
           limit 1) as preco_venda
    from receitas r
    join estabelecimentos e on e.ativo and (r.estabelecimento_id is null or r.estabelecimento_id = e.id)
   where r.ativo
     and exists (select 1 from versoes_receita v where v.receita_id = r.id and v.status = 'aprovada')
)
select b.receita_id, b.casa_id, b.casa, round(b.custo, 6) as custo_unitario, b.unidade_custo,
       b.preco_venda,
       case when b.preco_venda > 0 and b.custo is not null then round(100 * b.custo / b.preco_venda, 2) end as cmv_pct,
       now() as calculado_em
  from b;

grant select on bi.fichas_tecnicas, bi.ficha_itens, bi.ficha_custos to powerbi_leitura;
revoke insert, update, delete, truncate on bi.fichas_tecnicas, bi.ficha_itens, bi.ficha_custos from powerbi_leitura;
