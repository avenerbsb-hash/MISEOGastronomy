-- Visão do grupo (migração 0060). Rodar no aceite.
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
\echo '== Visão do grupo'
begin;
insert into auth.users (id) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1401, 1402) n;
insert into perfis (user_id, nome) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Teste ' || n from generate_series(1401, 1402) n;
select definir_acesso_nivel('00000000-0000-0000-0000-000000001401', e.id, 4) from estabelecimentos e where e.ativo and e.nome <> 'Casa Demo';
select definir_acesso_nivel('00000000-0000-0000-0000-000000001402', '00000000-0000-0000-0000-0000000000e1', 4);
select pg_temp.ok('administrador vê todas as casas ativas, sem a Casa Demo',
  (select count(*) from painel_grupo()) = (select count(*) from estabelecimentos where ativo and nome <> 'Casa Demo'));
select pg_temp.ok('proprietário de todas as casas vê', pg_temp.como('1401', 'select count(*) > 1 from painel_grupo()') = 'true');
select pg_temp.ok('proprietário de uma casa só não vê', pg_temp.como('1402', 'select count(*) from painel_grupo()') like 'ERRO 42501%'
  and pg_temp.como('1402', 'select pode_ver_grupo()') = 'false');
select definir_acesso_nivel('00000000-0000-0000-0000-000000001401', '00000000-0000-0000-0000-0000000000e1', 3);
select pg_temp.ok('gerente em uma das casas já não vê', pg_temp.como('1401', 'select pode_ver_grupo()') = 'false');
select pg_temp.ok('itens acima da meta batem com o painel da casa',
  (select itens_acima from painel_grupo() where id = '00000000-0000-0000-0000-0000000000e1')
  = (select count(*) from painel_cmv_casa('00000000-0000-0000-0000-0000000000e1') where situacao = 'acima_da_meta'));
select pg_temp.ok('vendas da casa no Grupo: só quem vê os custos da casa',
  pg_temp.como('a3', $q$select count(*) from vendas_da_casa_no_grupo('00000000-0000-0000-0000-0000000000e1', current_date - 1, current_date)$q$) like 'ERRO%');
rollback;
\echo '== GRUPO OK'
