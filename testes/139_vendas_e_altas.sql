-- Venda reenviada menor, loja por código e altas do mês (migração 0059). Rodar no aceite.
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
begin;
insert into estabelecimentos (id, nome) values ('00000000-0000-0000-0000-000000001390', 'Casa teste 139'), ('00000000-0000-0000-0000-000000001391', 'Casa teste 139 B');
insert into auth.users (id) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1391, 1392) n;
insert into perfis (user_id, nome) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Teste ' || n from generate_series(1391, 1392) n;
select definir_acesso_nivel('00000000-0000-0000-0000-000000001391', '00000000-0000-0000-0000-000000001390', 4);
select definir_acesso_nivel('00000000-0000-0000-0000-000000001392', '00000000-0000-0000-0000-000000001390', 1);
create function pg_temp.casa() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000001390'::uuid $$;
create function pg_temp.dia(p_dias int, p_valor numeric) returns jsonb language sql as $$
  select jsonb_build_object('data_inicio', current_date - p_dias, 'produto', 'Chope 139', 'quantidade', 1, 'valor', p_valor, 'valor_sem_servico', p_valor) $$;
create function pg_temp.importar(p_linhas jsonb, p_ok boolean default false) returns text language plpgsql as $$ begin
  perform importar_vendas(pg_temp.casa(), 'teste', p_linhas, p_ok); return 'gravou';
exception when check_violation then return sqlerrm; end $$;
create function pg_temp.total() returns numeric language sql as $$ select sum(valor) from vendas_produtos where estabelecimento_id = pg_temp.casa() $$;

\echo '== Venda reenviada'
select pg_temp.ok('primeira importação grava', pg_temp.importar(jsonb_build_array(pg_temp.dia(3, 1000), pg_temp.dia(2, 1000), pg_temp.dia(2, 500))) = 'gravou' and pg_temp.total() = 2500);
select pg_temp.ok('mesmo total regrava sem pergunta', pg_temp.importar(jsonb_build_array(pg_temp.dia(3, 1000), pg_temp.dia(2, 1500))) = 'gravou');
select pg_temp.ok('queda de 50% exatos passa', pg_temp.importar(jsonb_build_array(pg_temp.dia(3, 500), pg_temp.dia(2, 1500))) = 'gravou' and pg_temp.total() = 2000);
select pg_temp.ok('um dia incompleto é recusado e mostra os valores',
  pg_temp.importar(jsonb_build_array(pg_temp.dia(3, 500), pg_temp.dia(2, 10.5))) like '%de R$ 1.500,00 para R$ 10,50%' and pg_temp.total() = 2000);
select pg_temp.ok('dia que some no meio do período também', pg_temp.importar(jsonb_build_array(pg_temp.dia(3, 5000), pg_temp.dia(1, 5000))) like '%para R$ 0,00%');
select pg_temp.ok('um dia não apaga uma venda gravada por mês inteiro',
  pg_temp.importar(jsonb_build_array(pg_temp.dia(3, 500) || jsonb_build_object('data_fim', current_date - 2, 'valor', 2000)), true) = 'gravou'
  and pg_temp.importar(jsonb_build_array(pg_temp.dia(2, 300))) like '%todo o período%');
select pg_temp.ok('com a confirmação, troca', pg_temp.importar(jsonb_build_array(pg_temp.dia(3, 1), pg_temp.dia(2, 1)), true) = 'gravou' and pg_temp.total() = 2);

\echo '== Loja do GIBAR'
select pg_temp.ok('gestor grava o código', pg_temp.como('1391', $q$select definir_loja_gibar('00000000-0000-0000-0000-000000001390', ' L-10 ')$q$) = '');
select pg_temp.ok('código fica sem espaços', (select loja_gibar = 'L-10' from estabelecimentos where id = pg_temp.casa()));
select pg_temp.ok('quem não é gestor não grava', pg_temp.como('1392', $q$select definir_loja_gibar('00000000-0000-0000-0000-000000001390', 'X')$q$) like 'ERRO 42501%');
select pg_temp.ok('o mesmo código não entra em duas casas',
  pg_temp.como('a1', $q$select definir_loja_gibar('00000000-0000-0000-0000-000000001391', 'L-10')$q$) like '%já está em outra casa%');

\echo '== Altas do mês'
insert into insumos (codigo, nome, dimensao) values ('T139', 'Limão 139', 'massa'), ('T139B', 'Sal 139', 'massa');
insert into historico_precos (insumo_id, estabelecimento_id, data_compra, quantidade, unidade, valor_total, status)
select i.id, pg_temp.casa(), v.d, 1, 'kg', v.p, 'validado' from insumos i join (values
  ('T139', (date_trunc('month', calc.hoje_casa()) - interval '10 days')::date, 10.0), ('T139', date_trunc('month', calc.hoje_casa())::date, 11.0),
  ('T139B', (date_trunc('month', calc.hoje_casa()) - interval '10 days')::date, 10.0), ('T139B', date_trunc('month', calc.hoje_casa())::date, 9.5)) v(c, d, p) on v.c = i.codigo;
select pg_temp.ok('lista só o que subiu na média do mês (10%)',
  (select count(*) = 1 and max(insumo) = 'Limão 139' and round(max(variacao_mensal_pct), 1) = 10 from altas_do_mes(pg_temp.casa())));
select pg_temp.ok('bate com os indicadores do mês', (select count(*) from altas_do_mes(pg_temp.casa())) = (select count(*) from indicadores_insumos(pg_temp.casa()) where status_mensal = 'subiu'));
select pg_temp.ok('nível 1 não vê', pg_temp.como('1392', $q$select count(*) from altas_do_mes('00000000-0000-0000-0000-000000001390')$q$) like 'ERRO 42501%');
rollback;
\echo '== VENDAS E ALTAS OK'
