-- Custo mais recente, CNPJ da casa e linha de nota única (migração 0058). Rodar no aceite.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
create or replace function pg_temp.como(p_user text, p_sql text) returns text
language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-' || lpad(p_user, 12, '0'), true);
  begin
    set local role authenticated;
    execute p_sql into r;
  exception when others then r := 'ERRO ' || sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  return coalesce(r, '');
end $$;

\echo '== Custo mais recente'
begin;
insert into estabelecimentos (id, nome) values ('00000000-0000-0000-0000-000000001380', 'Casa teste 138');
insert into auth.users (id) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1381, 1382) n;
insert into perfis (user_id, nome) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Teste ' || n from generate_series(1381, 1382) n;
select definir_acesso_nivel('00000000-0000-0000-0000-000000001381', '00000000-0000-0000-0000-000000001380', 4);
select definir_acesso_nivel('00000000-0000-0000-0000-000000001382', '00000000-0000-0000-0000-000000001380', 3);
insert into insumos (codigo, nome, dimensao) values ('T138', 'Gin 138', 'volume');
create function pg_temp.i() returns uuid language sql as $$ select id from insumos where codigo = 'T138' $$;
create function pg_temp.preco(p_dias int, p_valor numeric, p_fonte text) returns void language sql as $$
  insert into historico_precos (insumo_id, estabelecimento_id, data_compra, quantidade, unidade, valor_total, fonte, status)
  values (pg_temp.i(), '00000000-0000-0000-0000-000000001380', current_date - p_dias, 1, 'l', p_valor, p_fonte, 'validado') $$;
create function pg_temp.custo(p_dias int default 0) returns numeric language sql as $$
  select round(calc.custo_insumo(pg_temp.i(), '00000000-0000-0000-0000-000000001380', (current_date - p_dias)::timestamptz) * 1000, 2) $$;

select pg_temp.preco(60, 75, 'manual');
select pg_temp.ok('só a compra: vale a compra', pg_temp.custo() = 75);
select pg_temp.preco(10, 82, 'referencia');
select pg_temp.ok('referência mais nova não toma o lugar da compra real', pg_temp.custo() = 75, pg_temp.custo()::text);
select pg_temp.ok('sem outra compra, o anterior é a referência', round(calc.custo_insumo_anterior(pg_temp.i(), '00000000-0000-0000-0000-000000001380') * 1000, 2) = 82);
select pg_temp.ok('venda de 20 dias atrás mantém o custo da época', pg_temp.custo(20) = 75);
select pg_temp.preco(10, 80, 'manual');
select pg_temp.ok('no mesmo dia, a compra vence a referência', pg_temp.custo() = 80);
select pg_temp.preco(2, 84, 'manual');
select pg_temp.ok('compra mais nova vence tudo', pg_temp.custo() = 84);

\echo '== CNPJ da casa e nota repetida'
select pg_temp.ok('gestor grava o CNPJ (com pontuação)', pg_temp.como('1381', 'select definir_cnpj_casa(''00000000-0000-0000-0000-000000001380'', ''12.345.678/0001-95'')') = '');
select pg_temp.ok('CNPJ fica só com os 14 caracteres', (select cnpj from estabelecimentos where id = '00000000-0000-0000-0000-000000001380') = '12345678000195');
select pg_temp.ok('aceita o formato novo, com letras', pg_temp.como('1381', 'select definir_cnpj_casa(''00000000-0000-0000-0000-000000001380'', ''12.abc.345/01de-35'')') = '');
select pg_temp.ok('gerente não muda o CNPJ', pg_temp.como('1382', 'select definir_cnpj_casa(''00000000-0000-0000-0000-000000001380'', null)') like 'ERRO 42501%');
select pg_temp.ok('CNPJ incompleto é recusado', pg_temp.como('1381', 'select definir_cnpj_casa(''00000000-0000-0000-0000-000000001380'', ''123'')') like 'ERRO 23514%');
create function pg_temp.linha(p_item int) returns text language sql as $$ select format(
  'insert into itens_importacao (lote_importacao, estabelecimento_id, data_compra, descricao_original, unidade_nota, quantidade_nota, preco_unitario_nota, valor_total, item_nota)
   values (''nfe-138'', ''00000000-0000-0000-0000-000000001380'', current_date, ''GIN'', ''UN'', 1, 80, 80, %s) returning 1', p_item) $$;
select pg_temp.ok('linha 1 da nota entra', pg_temp.como('1381', pg_temp.linha(1)) = '1');
select pg_temp.ok('a mesma linha não entra de novo', pg_temp.como('1381', pg_temp.linha(1)) like 'ERRO 23505%');
select pg_temp.ok('mesmo produto em outra linha da nota entra', pg_temp.como('1381', pg_temp.linha(2)) = '1');
rollback;
\echo '== COMPRAS CONFIÁVEIS OK'
