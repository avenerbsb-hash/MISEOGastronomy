-- Rascunhos das telas em etapas (migração 0039). Rodar depois do 114.
\set ON_ERROR_STOP on
set client_min_messages = notice;

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

\echo '== Rascunhos'
-- b5 (inventário, do 114) salva a contagem pela metade
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b5';
select salvar_rascunho('00000000-0000-0000-0000-0000000000e1', 'inventario', '', '{"qtd_x": "3"}', 2);
select salvar_rascunho('00000000-0000-0000-0000-0000000000e1', 'inventario', '', '{"qtd_x": "4"}', 3);
select pg_temp.ok('salvar de novo substitui (um rascunho por fluxo)',
  (select count(*) = 1 and max(etapa) = 3 and max(dados->>'qtd_x') = '4' from rascunhos where user_id = '00000000-0000-0000-0000-0000000000b5'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b5', true);
  perform salvar_rascunho('00000000-0000-0000-0000-0000000000e2', 'inventario', '', '{}', 0);
  raise exception 'FALHOU: rascunho em casa sem acesso';
exception when insufficient_privilege then raise notice 'OK  rascunho só em casa com acesso';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b5', true);
  perform salvar_rascunho('00000000-0000-0000-0000-0000000000e1', 'inventario', '', '[1, 2]', 0);
  raise exception 'FALHOU: rascunho que não é objeto';
exception when check_violation then raise notice 'OK  rascunho precisa ser um objeto';
end $$;

-- ninguém mais vê o rascunho (nem a nutrição)
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
grant execute on all functions in schema pg_temp to public;  -- desde a 0048 função nova nasce fechada
set role authenticated;
select count(*) as outros from rascunhos \gset
reset role;
select pg_temp.ok('só quem escreveu vê o rascunho', :outros = 0);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b5';
set role authenticated;
select count(*) as meus from rascunhos \gset
reset role;
select pg_temp.ok('quem escreveu vê o próprio', :meus = 1);

-- rascunho velho some no próximo salvamento; apagar ao finalizar
update rascunhos set atualizado_em = now() - interval '20 days' where user_id = '00000000-0000-0000-0000-0000000000b5';
select salvar_rascunho('00000000-0000-0000-0000-0000000000e1', 'saida', '', '{}', 0);
select pg_temp.ok('rascunho parado há mais de 14 dias é descartado',
  not exists (select 1 from rascunhos where user_id = '00000000-0000-0000-0000-0000000000b5' and tipo = 'inventario'));
select apagar_rascunho('00000000-0000-0000-0000-0000000000e1', 'saida', '');
select pg_temp.ok('finalizar apaga o rascunho', not exists (select 1 from rascunhos where user_id = '00000000-0000-0000-0000-0000000000b5'));

\echo '== RASCUNHOS OK'
