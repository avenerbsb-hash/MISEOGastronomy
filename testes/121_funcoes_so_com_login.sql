-- Funções só para quem entrou no sistema (migração 0048). Rodar por último no aceite.
-- O papel "anon" só existe no Supabase: o teste cria, imita as permissões de lá,
-- roda a 0048 de novo e desfaz tudo no fim (rollback).
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;
set request.jwt.claim.sub = '';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
-- roda um comando como "anon" ou "authenticated"; devolve o código e a mensagem do erro, ou "ok"
create or replace function pg_temp.como(p_papel text, p_uid text, p_sql text) returns text
language plpgsql as $$
declare r text := 'ok';
begin
  perform set_config('request.jwt.claim.sub', p_uid, true);
  begin
    execute format('set local role %I', p_papel);
    execute p_sql;
  exception when others then r := sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  return r;
end $$;
-- funções do MISEO em public (sem as de extensões)
create or replace function pg_temp.funcoes() returns table (id oid, nome text) language sql as $$
  select p.oid, p.proname::text from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
$$;
create or replace function pg_temp.abertas(p_papel text) returns text language sql as $$
  select coalesce(string_agg(nome, ' ' order by nome), '') from pg_temp.funcoes() where has_function_privilege(p_papel, id, 'execute')
$$;

\echo '== Funções só com login'
select pg_temp.ok('nenhuma função aberta para "public"', not exists (
  select 1 from pg_temp.funcoes() f join pg_proc p on p.oid = f.id,
         lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0));

begin;
create role anon nologin;
grant usage on schema public, auth to anon;
create temporary table _logado as select id, has_function_privilege('authenticated', id, 'execute') as pode from pg_temp.funcoes();

-- como estava no Supabase: tudo aberto, e função nova nascendo aberta
do $$ declare f record; begin
  for f in select id::regprocedure as s from pg_temp.funcoes() loop
    execute format('grant execute on function %s to anon', f.s);
  end loop;
end $$;
grant execute on function public.eh_admin(), public.listar_casas_admin() to public;
revoke execute on function public.eh_admin() from authenticated;  -- só por "public"
alter default privileges in schema public grant execute on functions to anon;
alter default privileges grant execute on functions to public;
select pg_temp.ok('antes: sem login listava as casas', pg_temp.como('anon', '', 'select * from listar_casas_admin()') = 'ok');

\ir ../supabase/migrations/0048_funcoes_so_com_login.sql

-- sem login
select pg_temp.ok('sem login só sobram as 6 exceções', pg_temp.abertas('anon') =
  'casas_integracao_vendas clima_jf_casa importar_vendas_integracao ligar_loja_gibar receber_clima_jf registrar_sincronizacao_vendas', pg_temp.abertas('anon'));
select pg_temp.ok('sem login não lista casas',
  pg_temp.como('anon', '', 'select * from listar_casas_admin()') = '42501 permission denied for function listar_casas_admin');
create temporary table _acesso as select * from acessos_estabelecimento;
select pg_temp.ok('sem login não muda acesso de usuário', pg_temp.como('anon', '',
  $q$select definir_acesso_nivel('00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000e1', 3)$q$)
  = '42501 permission denied for function definir_acesso_nivel');
select pg_temp.ok('e nenhum acesso mudou', not exists ((table _acesso except table acessos_estabelecimento) union all (table acessos_estabelecimento except table _acesso)));

-- com login
select pg_temp.ok('usuário logado mantém exatamente as mesmas funções', not exists (
  select 1 from _logado where pode is distinct from has_function_privilege('authenticated', id, 'execute')));
select pg_temp.ok('administrador logado lista as casas',
  pg_temp.como('authenticated', '00000000-0000-0000-0000-0000000000a1', 'select * from listar_casas_admin()') = 'ok');
select pg_temp.ok('gestor logado continua barrado pela regra da função',
  pg_temp.como('authenticated', '00000000-0000-0000-0000-0000000000a2', 'select * from listar_casas_admin()') like '42501 %'
  and pg_temp.como('authenticated', '00000000-0000-0000-0000-0000000000a2', 'select * from listar_casas_admin()') not like '%permission denied%');
select pg_temp.ok('regras de leitura das tabelas funcionam para o logado', pg_temp.como('authenticated', '00000000-0000-0000-0000-0000000000a2',
  $q$do $d$ begin
    if not exists (select 1 from estabelecimentos) or not exists (select 1 from insumos) or not exists (select 1 from perfis) then
      raise exception 'não leu'; end if;
  end $d$$q$) = 'ok');

-- exceções, de ponta a ponta
insert into calc.integracoes (nome, chave_hash) values ('gibar', encode(sha256('senha-da-integracao-so-para-o-teste-0048'::bytea), 'hex'))
  on conflict (nome) do update set chave_hash = excluded.chave_hash;
insert into clima_jf_links (unidade, codigo, ativo) values ('00000000-0000-0000-0000-0000000000e1', 'sem-login', true)
  on conflict (unidade) do update set codigo = excluded.codigo, ativo = true, dia = null, envios_dia = 0;
select pg_temp.ok('GIBAR: lista as casas com a senha', pg_temp.como('anon', '', $q$select * from casas_integracao_vendas('senha-da-integracao-so-para-o-teste-0048')$q$) = 'ok');
select pg_temp.ok('GIBAR: senha errada é recusada', pg_temp.como('anon', '', $q$select * from casas_integracao_vendas('errada')$q$) = '42501 Integração não autorizada');
select pg_temp.ok('GIBAR: registra a puxada', pg_temp.como('anon', '',
  $q$select registrar_sincronizacao_vendas('senha-da-integracao-so-para-o-teste-0048', null, false, 'teste')$q$) = 'ok');
select pg_temp.ok('GIBAR: grava as vendas', pg_temp.como('anon', '',
  $q$select importar_vendas_integracao('senha-da-integracao-so-para-o-teste-0048', '00000000-0000-0000-0000-0000000000e1', 'teste', '[{"data_inicio":"2026-11-02","codigo":"44","produto":"FITZGERALD","tipo":"BEBIDAS","modo":"Salão","quantidade":10,"valor":352,"valor_sem_servico":320}]')$q$) = 'ok');
select pg_temp.ok('pesquisa: mostra a casa e recebe a resposta', pg_temp.como('anon', '', $q$do $d$ begin
    if clima_jf_casa('sem-login') is null or receber_clima_jf('sem-login', gen_random_uuid(), '{"satisfacao": 8}') <> 'ok' then
      raise exception 'não recebeu'; end if;
  end $d$$q$) = 'ok');

-- SQL Editor: dono do banco, sem usuário logado
select pg_temp.ok('SQL Editor continua rodando as funções', auth.uid() is null and (select count(*) > 0 from listar_casas_admin()));

-- funções futuras
create function public.funcao_futura() returns int language sql as 'select 1';
select pg_temp.ok('função nova nasce fechada sem login', not has_function_privilege('anon', 'public.funcao_futura()', 'execute'));
grant execute on function public.funcao_futura() to authenticated;
select pg_temp.ok('e abre para o logado com o grant', has_function_privilege('authenticated', 'public.funcao_futura()', 'execute')
  and not has_function_privilege('anon', 'public.funcao_futura()', 'execute'));
rollback;

\echo '== FUNÇÕES SÓ COM LOGIN OK'
