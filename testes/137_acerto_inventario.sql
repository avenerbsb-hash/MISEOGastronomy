-- Acerto do inventário de porções e perda repetida (migração 0057). Rodar no aceite, depois do 114.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;
set timezone = 'America/Sao_Paulo';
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

\echo '== Acerto do inventário'
begin;
insert into estabelecimentos (id, nome) values ('00000000-0000-0000-0000-000000001370', 'Casa teste 137');
create function pg_temp.casa() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000001370'::uuid $$;
insert into auth.users (id) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1371, 1373) n;
insert into perfis (user_id, nome) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Teste ' || n from generate_series(1371, 1373) n;
select definir_acesso_nivel('00000000-0000-0000-0000-000000001371', pg_temp.casa(), 4);
select definir_funcoes('00000000-0000-0000-0000-000000001372', pg_temp.casa(), array['nutricao']);
select definir_funcoes('00000000-0000-0000-0000-000000001373', pg_temp.casa(), array['inventario']);
create temporary table _c on commit drop as select salvar_corte(null, 'Corte 137', 200, null, pg_temp.casa(), true) as id;
create function pg_temp.c() returns uuid language sql as $$ select id from _c $$;
insert into lotes_porcoes (id, estabelecimento_id, corte_id, codigo, validade)
values ('00000000-0000-0000-0000-000000013700', pg_temp.casa(), pg_temp.c(), 'T137', calc.hoje_casa() + 5);
insert into movimentos_porcoes (estabelecimento_id, lote_id, corte_id, tipo, quantidade, criado_em)
values (pg_temp.casa(), '00000000-0000-0000-0000-000000013700', pg_temp.c(), 'entrada_producao', 20, now() - interval '3 days');
select importar_vendas(pg_temp.casa(), 'gibar', jsonb_build_array(jsonb_build_object(
  'data_inicio', calc.hoje_casa()::text, 'codigo', '1370', 'produto', 'PRODUTO 137', 'tipo', 'COMIDAS', 'quantidade', 1, 'valor', 10)));

-- inventário com hora marcada (a tabela só aceita inserção; por isso entra direto, já com a hora)
create function pg_temp.inventario(p_qtd numeric, p_quando interval) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); begin
  insert into inventarios_porcoes (id, estabelecimento_id, vendas_ate, contado_por, contado_em)
  values (v, pg_temp.casa(), calc.hoje_casa(), '00000000-0000-0000-0000-000000001373', now() + p_quando);
  insert into inventario_porcoes_itens (inventario_id, corte_id, quantidade)
  select v, c.corte_id, case when c.corte_id = pg_temp.c() then p_qtd else 0 end from cortes_para_inventario(pg_temp.casa()) c;
  return v;
end $$;
create function pg_temp.dif(p uuid) returns numeric language sql as $$ select diferenca from inventario_porcionados_resultado(p) where corte_id = pg_temp.c() $$;
create function pg_temp.saldo() returns numeric language sql as $$ select quantidade from estoque_porcoes(pg_temp.casa()) where corte_id = pg_temp.c() $$;
create function pg_temp.aceitar(p uuid, p_motivo text) returns text language sql as $$
  select format('select aceitar_diferenca_inventario(%L, array[%L]::uuid[], %L)', p, pg_temp.c(), p_motivo) $$;

create temporary table _i on commit drop as select pg_temp.inventario(18, interval '-2 days') as a, null::uuid as b, null::uuid as c;
select pg_temp.ok('inventário acha a falta de 2', pg_temp.dif((select a from _i)) = -2 and pg_temp.saldo() = 20);
select pg_temp.ok('nutrição não aceita a diferença', pg_temp.como('1372', pg_temp.aceitar((select a from _i), 'quebra')) like 'ERRO 42501%');
select pg_temp.ok('sem motivo não aceita', pg_temp.como('1371', pg_temp.aceitar((select a from _i), ' ')) like 'ERRO 23514%');
select pg_temp.ok('gestor aceita com motivo', pg_temp.como('1371', pg_temp.aceitar((select a from _i), 'duas porções estragadas')) = '1');
select pg_temp.ok('saldo passa a ser o contado', pg_temp.saldo() = 18);
select pg_temp.ok('lotes acompanham o saldo', (select sum(quantidade) from lotes_porcoes_saldo(pg_temp.casa()) where corte_id = pg_temp.c()) = 18);
select pg_temp.ok('o inventário continua mostrando a diferença que achou', pg_temp.dif((select a from _i)) = -2);
select pg_temp.ok('na lista, a diferença aceita não conta mais', (select divergencias from inventarios_porcionados_lista(pg_temp.casa()) where id = (select a from _i)) = 0);
select pg_temp.ok('não aceita duas vezes', pg_temp.como('1371', pg_temp.aceitar((select a from _i), 'de novo')) like 'ERRO 23505%');
update _i set b = pg_temp.inventario(18, interval '-1 day');
select pg_temp.ok('inventário seguinte sem movimento dá diferença zero', pg_temp.dif((select b from _i)) = 0);
select pg_temp.ok('corte sem diferença não se aceita', pg_temp.como('1371', pg_temp.aceitar((select b from _i), 'nada')) like 'ERRO 23514%');
update _i set c = pg_temp.inventario(19, interval '-1 hour');
select pg_temp.ok('sobra de 1 aceita aumenta o saldo', pg_temp.dif((select c from _i)) = 1
  and pg_temp.como('1371', pg_temp.aceitar((select c from _i), 'contagem anterior errada')) = '1' and pg_temp.saldo() = 19);
select pg_temp.ok('inventário antigo não se aceita depois de um novo', pg_temp.como('1371', pg_temp.aceitar((select b from _i), 'antigo')) like 'ERRO 23514%');
select pg_temp.ok('acerto fica na auditoria', (select count(*) from eventos_auditoria where tabela = 'acertos_inventario') >= 2);

\echo '== Perda repetida'
create function pg_temp.perda(p_qtd int, p_conf boolean) returns text language sql as $$
  select format('select registrar_saida_porcionados(%L, %L, %s, ''perda'', ''caiu no chão'', %L)', pg_temp.casa(), pg_temp.c(), p_qtd, p_conf) $$;
select pg_temp.ok('primeira perda entra', pg_temp.como('1372', pg_temp.perda(2, false)) not like 'ERRO%');
select pg_temp.ok('perda igual em seguida é barrada', pg_temp.como('1372', pg_temp.perda(2, false)) like 'ERRO 23514%');
select pg_temp.ok('quantidade diferente entra', pg_temp.como('1372', pg_temp.perda(1, false)) not like 'ERRO%');
select pg_temp.ok('igual, mas confirmada, entra', pg_temp.como('1372', pg_temp.perda(2, true)) not like 'ERRO%' and pg_temp.saldo() = 14, pg_temp.saldo()::text);
rollback;
\echo '== ACERTO DO INVENTÁRIO OK'
