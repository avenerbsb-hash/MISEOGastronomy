-- Pedido: falta contar, caixas, a caminho e recebido (migração 0056). Rodar no aceite, depois do 105.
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

\echo '== Pedido e recebimento'
begin;
insert into estabelecimentos (id, nome) values ('00000000-0000-0000-0000-000000001360', 'Casa teste 136');
insert into auth.users (id) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1361, 1363) n;
insert into perfis (user_id, nome) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Teste ' || n from generate_series(1361, 1363) n;
select definir_acesso_nivel(('00000000-0000-0000-0000-' || lpad(u, 12, '0'))::uuid, c::uuid, n)
  from (values ('1361', '00000000-0000-0000-0000-000000001360', 2), ('1362', '00000000-0000-0000-0000-000000001360', 1),
               ('1363', '00000000-0000-0000-0000-0000000000e1', 4)) x(u, c, n);
insert into insumos (codigo, nome, dimensao) values ('T136-GIN', 'Gin 136', 'volume'), ('T136-CER', 'Cerveja 136', 'contagem'), ('T136-COP', 'Copo 136', 'contagem');
create function pg_temp.i(p text) returns uuid language sql as $$ select id from insumos where codigo = 'T136-' || p $$;
insert into estoque_itens (estabelecimento_id, insumo_id, unidade_compra, conteudo, estoque_minimo, pack) values
  ('00000000-0000-0000-0000-000000001360', pg_temp.i('GIN'), 'garrafa', 750, 6, 1),
  ('00000000-0000-0000-0000-000000001360', pg_temp.i('CER'), 'unidade', 1, 48, 24),
  ('00000000-0000-0000-0000-000000001360', pg_temp.i('COP'), 'unidade', 1, 30, 1);
create function pg_temp.p(p text, p_campo text) returns numeric language plpgsql as $$
declare r numeric; begin
  execute format('select %I::numeric from pedido_atual(%L) where insumo_id = %L', p_campo, '00000000-0000-0000-0000-000000001360', pg_temp.i(p)) into r; return r; end $$;
create function pg_temp.contar(p_gin numeric, p_cer numeric, p_quando interval) returns void language plpgsql as $$
declare v uuid; begin
  v := registrar_contagem('00000000-0000-0000-0000-000000001360', jsonb_build_array(
    jsonb_build_object('insumo_id', pg_temp.i('GIN'), 'deposito', p_gin, 'bar', 0), jsonb_build_object('insumo_id', pg_temp.i('CER'), 'deposito', p_cer, 'bar', 0)));
  update contagens_estoque set criado_em = now() + p_quando, finalizada_em = now() + p_quando where id = v;
end $$;

select pg_temp.contar(2, 20, interval '-2 hours');
select pg_temp.ok('nunca contado: falta contar, sem pedido', pg_temp.p('COP', 'pedir') = 0
  and not (select contado from pedido_atual('00000000-0000-0000-0000-000000001360') where insumo_id = pg_temp.i('COP')));
select pg_temp.ok('mínimo 6, saldo 2: pede 4', pg_temp.p('GIN', 'pedir') = 4);
select pg_temp.ok('faltam 28 cervejas em caixa de 24: 2 caixas (48)', pg_temp.p('CER', 'falta') = 28 and pg_temp.p('CER', 'caixas') = 2 and pg_temp.p('CER', 'pedir') = 48);

select pg_temp.ok('quem só conta não emite', pg_temp.como('1362', 'select emitir_pedido(''00000000-0000-0000-0000-000000001360'')') like 'ERRO 42501%');
select pg_temp.ok('gestor de outra casa não emite', pg_temp.como('1363', 'select emitir_pedido(''00000000-0000-0000-0000-000000001360'')') like 'ERRO 42501%');
select pg_temp.ok('menu avisa que há pedido pendente', pg_temp.como('1361', 'select pedido_pendente(''00000000-0000-0000-0000-000000001360'')') = 'true');
create temporary table _p on commit drop as select pg_temp.como('1361', 'select emitir_pedido(''00000000-0000-0000-0000-000000001360'')') as id;
select pg_temp.ok('estoque emite o pedido', (select id not like 'ERRO%' from _p), (select id from _p));
select pg_temp.ok('a caminho sai do próximo pedido', pg_temp.p('GIN', 'pedir') = 0 and pg_temp.p('GIN', 'a_caminho') = 4 and pg_temp.p('CER', 'pedir') = 0);
select pg_temp.ok('emitido: aviso some', pg_temp.como('1361', 'select pedido_pendente(''00000000-0000-0000-0000-000000001360'')') = 'false');
select pg_temp.ok('segundo clique não repete o pedido', pg_temp.como('1361', 'select emitir_pedido(''00000000-0000-0000-0000-000000001360'')') like 'ERRO 23514%');
select pg_temp.ok('gestor de outra casa não vê o pedido', pg_temp.como('1363', 'select count(*) from pedidos_compra') = '0'
  or pg_temp.como('1363', format('select count(*) from pedidos_compra where id = %L', (select id from _p))) = '0');

select pg_temp.ok('recebeu parte: continua enviado', pg_temp.como('1361', format(
  'select receber_pedido(%L, ''[{"insumo_id":"%s","quantidade":3}]'')', (select id from _p), pg_temp.i('GIN'))) = 'enviado');
select pg_temp.ok('recebido + a caminho = nada a pedir', pg_temp.p('GIN', 'recebido') = 3 and pg_temp.p('GIN', 'a_caminho') = 1 and pg_temp.p('GIN', 'pedir') = 0);
select pg_temp.ok('com parte recebida não cancela', pg_temp.como('1361', format('select cancelar_pedido(%L)', (select id from _p))) like 'ERRO 23514%');
select pg_temp.ok('o resto não vem mais: encerra', pg_temp.como('1361', format('select receber_pedido(%L, ''[]'', true)', (select id from _p))) = 'encerrado');
select pg_temp.ok('o que não veio volta a ser pedido', pg_temp.p('GIN', 'pedir') = 1 and pg_temp.p('CER', 'pedir') = 48);
select pg_temp.ok('pedido fechado não recebe de novo', pg_temp.como('1361', format(
  'select receber_pedido(%L, ''[{"insumo_id":"%s","quantidade":1}]'')', (select id from _p), pg_temp.i('GIN'))) like 'ERRO 23514%');

-- contagem nova já inclui o que chegou: o recebido antigo deixa de somar
select pg_temp.contar(5, 48, interval '1 second');
select pg_temp.ok('contagem nova zera o recebido', pg_temp.p('GIN', 'recebido') = 0 and pg_temp.p('GIN', 'pedir') = 1 and pg_temp.p('CER', 'pedir') = 0);

-- pedido esquecido
select emitir_pedido('00000000-0000-0000-0000-000000001360');
select pg_temp.ok('pedido novo a caminho', pg_temp.p('GIN', 'pedir') = 0);
update pedidos_compra set criado_em = now() - interval '11 days' where situacao = 'enviado' and estabelecimento_id = '00000000-0000-0000-0000-000000001360';
select pg_temp.ok('depois de 10 dias deixa de descontar e vira aviso', pg_temp.p('GIN', 'pedir') = 1
  and (select bool_or(atrasado) from pedidos_da_casa('00000000-0000-0000-0000-000000001360')));
rollback;
\echo '== PEDIDO E RECEBIMENTO OK'
