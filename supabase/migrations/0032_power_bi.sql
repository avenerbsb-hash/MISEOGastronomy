-- =====================================================================
-- 0032 — Ligação com o Power BI do grupo (somente leitura)
-- • Novo esquema "bi" com tabelas prontas para relatório (uma por assunto),
--   já com nomes simples e as casas de todo o grupo.
-- • Novo usuário de banco "powerbi_leitura": só enxerga o esquema "bi",
--   não altera nada (toda transação é somente leitura) e não vê as tabelas
--   do app, usuários, senhas nem auditoria.
-- • O usuário nasce SEM senha (não entra). Para liberar, o administrador roda
--   no SQL Editor do Supabase, uma vez, com uma senha forte escolhida por ele:
--     alter role powerbi_leitura with login password 'SENHA-FORTE-AQUI';
--   Para cortar o acesso:  alter role powerbi_leitura with nologin;
-- • Custos e CMV vêm das mesmas funções do app (nenhuma regra nova).
-- Nenhum dado muda. Pode rodar de novo.
-- =====================================================================

create schema if not exists bi;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'powerbi_leitura') then
    create role powerbi_leitura nologin;
  end if;
end $$;
alter role powerbi_leitura set default_transaction_read_only = on;
alter role powerbi_leitura set statement_timeout = '180s';
alter role powerbi_leitura set search_path = bi;

revoke all on schema bi from public;
grant usage on schema bi to powerbi_leitura;

-- Pontes para as funções de custo: rodam como o dono do banco (o usuário do
-- Power BI não lê as tabelas do app) e só leem; só ele (e o dono) pode chamá-las.
create or replace function calc.bi_custo(p_receita uuid, p_estab uuid) returns numeric
language sql stable security definer set search_path = public, calc as $$
  select calc.custo_unitario_receita(p_receita, p_estab)
$$;
create or replace function calc.bi_preco(p_item uuid) returns numeric
language sql stable security definer set search_path = public, calc as $$
  select calc.preco_publicado(p_item)
$$;
create or replace function calc.bi_grupo(p_receita uuid) returns text
language sql stable security definer set search_path = public, calc as $$
  select calc.grupo_ficha(p_receita)
$$;
revoke all on function calc.bi_custo(uuid, uuid), calc.bi_preco(uuid), calc.bi_grupo(uuid) from public;
grant usage on schema calc to powerbi_leitura;
grant execute on function calc.bi_custo(uuid, uuid), calc.bi_preco(uuid), calc.bi_grupo(uuid) to powerbi_leitura;

-- ---------------------------------------------------------------------
-- Cadastros (dimensões)
-- ---------------------------------------------------------------------
create or replace view bi.casas as
select e.id as casa_id, e.nome as casa, e.marca, e.ativo,
       e.cmv_alvo_padrao as cmv_alvo_pct
  from estabelecimentos e;

create or replace view bi.insumos as
select i.id as insumo_id, i.codigo, i.nome as insumo,
       c.nome as categoria, cp.nome as categoria_grupo,
       i.dimensao::text as dimensao, case i.dimensao when 'massa' then 'g' when 'volume' then 'ml' else 'un' end as unidade_base,
       i.apresentacao, i.ativo,
       i.estabelecimento_id as casa_exclusiva_id      -- vazio = insumo de todas as casas
  from insumos i
  left join categorias c  on c.id = i.categoria_id
  left join categorias cp on cp.id = c.pai_id;

create or replace view bi.fornecedores as
select f.id as fornecedor_id, f.nome as fornecedor, f.ativo
  from fornecedores f;

create or replace view bi.fichas as
select r.id as receita_id, r.codigo, r.nome as ficha,
       case r.tipo when 'final' then 'ficha' else 'preparo' end as tipo,
       c.nome as categoria, calc.bi_grupo(r.id) as grupo,
       r.ativo, r.estabelecimento_id as casa_exclusiva_id
  from receitas r
  left join categorias c on c.id = r.categoria_id;

-- ---------------------------------------------------------------------
-- Compras (só as validadas; estornadas ficam de fora)
-- ---------------------------------------------------------------------
create or replace view bi.compras as
select h.id as compra_id, h.data_compra, h.estabelecimento_id as casa_id,
       h.insumo_id, h.fornecedor_id, h.documento_ref as nota,
       h.quantidade, h.unidade, h.quantidade_base,
       h.valor_total, h.custo_unitario_base, h.fonte
  from historico_precos h
 where h.status = 'validado';

-- Resumo mensal por insumo e casa (média ponderada, menor, maior, volatilidade)
create or replace view bi.compras_mensais as
select m.mes, m.estabelecimento_id as casa_id, m.insumo_id,
       m.compras, m.quantidade_base, m.valor_total, m.custo_medio,
       m.menor_custo, m.maior_custo, m.volatilidade_pct, m.fornecedores
  from indicadores_mensais_insumo m;

-- ---------------------------------------------------------------------
-- Cardápio: preço, custo de hoje, CMV e margem de cada item ativo
-- ---------------------------------------------------------------------
create or replace view bi.cardapio_cmv as
with b as materialized (
  select it.id as item_id, cd.estabelecimento_id as casa_id, cd.nome as cardapio,
         cd.status::text as status_cardapio, it.secao,
         coalesce(it.nome_exibicao, r.nome) as produto, it.receita_id,
         coalesce(it.cmv_alvo, e.cmv_alvo_padrao) as cmv_alvo_pct,
         calc.bi_preco(it.id) as preco,
         calc.bi_custo(it.receita_id, cd.estabelecimento_id) as custo
    from itens_cardapio it
    join cardapios cd       on cd.id = it.cardapio_id
    join estabelecimentos e on e.id = cd.estabelecimento_id
    join receitas r         on r.id = it.receita_id
   where it.ativo and cd.status <> 'arquivado'
)
select b.item_id, b.casa_id, b.cardapio, b.status_cardapio, b.secao, b.produto, b.receita_id,
       b.preco, round(b.custo, 4) as custo_porcao,
       case when b.preco > 0 and b.custo is not null then round(100 * b.custo / b.preco, 2) end as cmv_pct,
       b.cmv_alvo_pct,
       case when b.preco is not null and b.custo is not null then round(b.preco - b.custo, 2) end as margem_bruta
  from b;

-- Histórico de preços de venda (cada mudança de preço aprovada)
create or replace view bi.precos_venda as
select p.id as preco_id, p.item_id, p.preco, p.vigente_desde,
       p.custo_no_momento, p.cmv_no_momento as cmv_no_momento_pct, p.motivo
  from precos_item_cardapio p;

-- ---------------------------------------------------------------------
-- Estoque: cada contagem, por insumo
-- ---------------------------------------------------------------------
create or replace view bi.contagens_estoque as
select ci.id as contagem_item_id, ce.id as contagem_id, ce.data, ce.estabelecimento_id as casa_id,
       ci.insumo_id, ci.deposito, ci.bar, ci.total,
       ei.unidade_compra, ei.estoque_minimo
  from contagem_itens ci
  join contagens_estoque ce on ce.id = ci.contagem_id
  left join estoque_itens ei on ei.estabelecimento_id = ce.estabelecimento_id and ei.insumo_id = ci.insumo_id;

-- Só leitura, só o esquema bi
grant select on all tables in schema bi to powerbi_leitura;
revoke insert, update, delete, truncate on all tables in schema bi from powerbi_leitura;
