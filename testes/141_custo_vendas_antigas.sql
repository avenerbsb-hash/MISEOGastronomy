-- Venda anterior à ficha usa o primeiro custo da ficha (migração 0061). Rodar no aceite.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
\echo '== Custo de vendas antigas'
begin;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into estabelecimentos (id, nome) values (pg_temp.u(1410), 'Casa teste 141');
insert into insumos (id, codigo, nome, dimensao) values (pg_temp.u(1411), 'T141A', 'Insumo 141 A', 'massa'), (pg_temp.u(1412), 'T141B', 'Insumo 141 B', 'massa'), (pg_temp.u(1413), 'T141C', 'Insumo 141 C sem preço', 'massa');
insert into limites_conferencia_preco (estabelecimento_id, limite_pct) values (pg_temp.u(1410), 100);
-- A: R$ 10/kg há 60 dias, R$ 20/kg há 5 dias. B: primeiro preço só há 2 dias (R$ 30/kg). C: nunca teve preço.
insert into historico_precos (insumo_id, estabelecimento_id, data_compra, quantidade, unidade, valor_total, status) values
  (pg_temp.u(1411), pg_temp.u(1410), current_date - 60, 1, 'kg', 10, 'validado'),
  (pg_temp.u(1411), pg_temp.u(1410), current_date - 5, 1, 'kg', 20, 'validado'),
  (pg_temp.u(1412), pg_temp.u(1410), current_date - 2, 1, 'kg', 30, 'validado');
insert into cardapios (id, estabelecimento_id, nome) values (pg_temp.u(1414), pg_temp.u(1410), 'Cardápio 141');
insert into receitas (id, codigo, nome, tipo, dimensao_saida) select pg_temp.u(1420 + n), 'T141R' || n, 'Prato 141 ' || n, 'final', 'contagem' from generate_series(1, 3) n;
-- as três fichas levam 1 kg e valem desde 10 dias atrás
insert into versoes_receita (id, receita_id, numero, status, rendimento_quantidade, rendimento_unidade)
  select pg_temp.u(1430 + n), pg_temp.u(1420 + n), 1, 'rascunho', 1, 'un' from generate_series(1, 3) n;
insert into componentes_receita (versao_id, insumo_id, quantidade, unidade) select pg_temp.u(1430 + n), pg_temp.u(1410 + n), 1, 'kg' from generate_series(1, 3) n;
set local session_replication_role = replica;
update versoes_receita set status = 'aprovada', vigente_desde = now() - interval '10 days' where id in (pg_temp.u(1431), pg_temp.u(1432), pg_temp.u(1433));
set local session_replication_role = origin;
insert into itens_cardapio (id, cardapio_id, receita_id) select pg_temp.u(1440 + n), pg_temp.u(1414), pg_temp.u(1420 + n) from generate_series(1, 3) n;
select importar_vendas(pg_temp.u(1410), 'teste', (select jsonb_agg(jsonb_build_object('data_inicio', current_date - d, 'codigo', '141' || n, 'produto', 'Venda 141 ' || n, 'quantidade', 2, 'valor', 100, 'valor_sem_servico', 100))
  from generate_series(1, 3) n, unnest(array[30, 8, 1]) d));
select vincular_produto_venda(pg_temp.u(1410), 'cod:141' || n, pg_temp.u(1440 + n)) from generate_series(1, 3) n;
create temporary table _v on commit drop as select chave, current_date - data_ref as dias, custo_unit from calc.vendas_custeadas(pg_temp.u(1410), current_date - 40, current_date);
create function pg_temp.c(p_n int, p_dias int) returns numeric language sql as $$ select round(custo_unit, 2) from _v where chave = 'cod:141' || p_n and dias = p_dias $$;
select pg_temp.ok('venda antes da ficha usa o custo da primeira ficha', pg_temp.c(1, 30) = 10, pg_temp.c(1, 30)::text);
select pg_temp.ok('venda com ficha valendo usa o custo do dia', pg_temp.c(1, 8) = 10 and pg_temp.c(1, 1) = 20);
select pg_temp.ok('faltava preço na época: usa o custo de hoje', pg_temp.c(2, 30) = 30 and pg_temp.c(2, 8) = 30 and pg_temp.c(2, 1) = 30);
select pg_temp.ok('ficha sem preço até hoje continua sem custo', (select count(*) = 3 and count(custo_unit) = 0 from _v where chave = 'cod:1413'));
select pg_temp.ok('painel: situação e CMV', (select string_agg(situacao, ',' order by chave) from vendas_por_produto(pg_temp.u(1410), current_date - 40, current_date)) = 'ok,ok,sem_custo');
select pg_temp.ok('resumo soma os dois com custo', (select custo_real = 2 * (10 + 10 + 20) + 2 * 90 and vendas_com_custo = 600 from resumo_vendas(pg_temp.u(1410), current_date - 40, current_date)));
-- 0063: a conta por trechos dá o mesmo custo da conta dia a dia, e a tela Grupo mostra os números de Vendas
select pg_temp.ok('custo por trecho = custo do dia', not exists (
  select 1 from _v v join vinculos_venda l on l.chave = v.chave and l.estabelecimento_id = pg_temp.u(1410) join itens_cardapio i on i.id = l.item_id
   where v.custo_unit is distinct from coalesce(
     calc.custo_unitario_receita(i.receita_id, pg_temp.u(1410), (current_date - v.dias + 1)::timestamptz - interval '1 second'),
     calc.primeiro_custo_receita(i.receita_id, pg_temp.u(1410)))));
select pg_temp.ok('Grupo e Vendas com os mesmos números',
  (select row(vendas_sem_servico, vendas_com_custo, custo_real, cmv_real_pct, cobertura_pct)::text from vendas_da_casa_no_grupo(pg_temp.u(1410), current_date - 40, current_date))
  = (select row(vendas_sem_servico, vendas_com_custo, custo_real, cmv_real_pct, cobertura_pct)::text from resumo_vendas(pg_temp.u(1410), current_date - 40, current_date)));
rollback;
