-- Painel da pesquisa de clima (migração 0047). Rodar depois do 119.
\set ON_ERROR_STOP on
set client_min_messages = notice;

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
create or replace function pg_temp.negado(p_nome text, p_uid text, p_sql text, p_estado text) returns void
language plpgsql as $$ begin
  perform set_config('request.jwt.claim.sub', p_uid, true);
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_estado then raise notice 'OK  %', p_nome; return; end if;
    raise;
  end;
  raise exception 'FALHOU: %', p_nome;
end $$;

\echo '== Painel da pesquisa de clima'
-- a2 = gestor (não administrador); vazio = sem login
select pg_temp.negado('gestor não vê o painel', '00000000-0000-0000-0000-0000000000a2', 'select * from clima_jf_painel()', '42501');
select pg_temp.negado('gestor não vê o resultado', '00000000-0000-0000-0000-0000000000a2', 'select * from clima_jf_resultado()', '42501');
select pg_temp.negado('gestor não abre nem encerra', '00000000-0000-0000-0000-0000000000a2', 'select clima_jf_definir(null, true)', '42501');
select pg_temp.negado('sem login não vê o resultado', '', 'select * from clima_jf_resultado()', '42501');
select pg_temp.negado('sem login não abre nem encerra', '', 'select clima_jf_definir(null, true)', '42501');

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
delete from clima_jf_respostas;
insert into estabelecimentos (id, nome) values
  ('00000000-0000-0000-0000-0000000000c1', 'Clima A'), ('00000000-0000-0000-0000-0000000000c2', 'Clima B'),
  ('00000000-0000-0000-0000-0000000000c3', 'Clima C');
insert into estabelecimentos (id, nome) select '00000000-0000-0000-0000-0000000000cd', 'Casa Demo'
 where not exists (select 1 from estabelecimentos where nome = 'Casa Demo');
insert into clima_jf_links (unidade, ativo) select id, true from estabelecimentos where nome = 'Casa Demo';

select clima_jf_definir(null, true);
select pg_temp.ok('abrir todas cria os links e deixa a Demo de fora do painel',
  (select bool_and(aberta) and count(*) filter (where codigo is null) = 0 and count(*) filter (where casa = 'Casa Demo') = 0 from clima_jf_painel()));
select pg_temp.negado('médias escondidas com a pesquisa aberta', '00000000-0000-0000-0000-0000000000a1', 'select * from clima_jf_resultado()', '55000');

-- A: 6 pessoas · B: 5 · C: 4 (escondida) · Demo: 9 (fora)
insert into clima_jf_respostas (envio, unidade, respostas)
select gen_random_uuid(), '00000000-0000-0000-0000-0000000000c1',
       jsonb_build_object('ritmo', i * 2, 'comissao', case when i < 5 then to_jsonb(i) else '"Não se aplica"' end,
         'prioridades', case when i < 3 then '["Liderança","Reconhecimento"]'::jsonb else '["Liderança"]' end,
         'saida', case when i = 0 then 'Já decidi sair' else 'Não' end, 'ficar', 'Sim', 'livre', 'segredo')
       || case when i < 4 then '{"pico": 9}'::jsonb else '{}' end
  from generate_series(0, 5) i;
insert into clima_jf_respostas (envio, unidade, respostas)
select gen_random_uuid(), '00000000-0000-0000-0000-0000000000c2',
       jsonb_build_object('ritmo', 10, 'prioridades', '["Datas de pagamento"]'::jsonb, 'saida', case when i < 3 then 'Uma vez' else 'Não' end)
  from generate_series(0, 4) i;
insert into clima_jf_respostas (envio, unidade, respostas)
select gen_random_uuid(), '00000000-0000-0000-0000-0000000000c3', '{"ritmo": 0, "prioridades": ["Liderança"], "saida": "Com frequência"}'
  from generate_series(0, 3) i;
insert into clima_jf_respostas (envio, unidade, respostas)
select gen_random_uuid(), id, '{"ritmo": 0}' from estabelecimentos, generate_series(0, 8) i where nome = 'Casa Demo';

select clima_jf_definir(id, false) from clima_jf_painel() where casa <> 'Clima C';
select pg_temp.negado('uma casa aberta ainda esconde as médias', '00000000-0000-0000-0000-0000000000a1', 'select * from clima_jf_resultado()', '55000');
select clima_jf_definir(null, false);
select pg_temp.ok('encerrar todas', (select not bool_or(aberta) from clima_jf_painel()));
select pg_temp.ok('a Demo não muda com "todas" nem prende o resultado',
  (select l.ativo from clima_jf_links l join estabelecimentos e on e.id = l.unidade where e.nome = 'Casa Demo'));
select pg_temp.ok('participação por casa', (select string_agg(respostas::text, ',' order by casa) = '6,5,4' from clima_jf_painel() where casa like 'Clima _'));

create temporary table _r as select * from clima_jf_resultado();
create or replace function pg_temp.v(p_item text, p_casa text) returns text language sql as $$
  select situacao || coalesce(' ' || valor::text, '') from _r
   where item = p_item and casa_id is not distinct from (case when p_casa <> '' then ('00000000-0000-0000-0000-0000000000' || p_casa)::uuid end)
   order by ordem limit 1
$$;
select pg_temp.ok('notas por casa e no grupo (pessoas, não média das médias)',
  pg_temp.v('Tempo para fazer as tarefas com qualidade', 'c1') = 'ok 5.00' and pg_temp.v('Tempo para fazer as tarefas com qualidade', 'c2') = 'ok 10.00'
  and pg_temp.v('Tempo para fazer as tarefas com qualidade', '') = 'ok 7.27');
select pg_temp.ok('casa com 4 pessoas fica escondida', pg_temp.v('Tempo para fazer as tarefas com qualidade', 'c3') = 'poucas');
select pg_temp.ok('pergunta com 4 respostas fica escondida na casa e no grupo',
  pg_temp.v('Quantidade de pessoas no horário de pico', 'c1') = 'poucas' and pg_temp.v('Quantidade de pessoas no horário de pico', '') = 'poucas');
select pg_temp.ok('não se aplica fora da média e zero conta', pg_temp.v('Clareza do cálculo da comissão', 'c1') = 'ok 2.00');
select pg_temp.ok('prioridades em %', pg_temp.v('Liderança', 'c1') = 'ok 100' and pg_temp.v('Liderança', 'c2') = 'ok 0'
  and pg_temp.v('Liderança', 'c3') = 'poucas' and pg_temp.v('Liderança', '') = 'ok 55');
select pg_temp.ok('sair: só no grupo, e opção rara escondida', pg_temp.v('Já decidi sair', 'c1') = 'so_grupo'
  and pg_temp.v('Já decidi sair', '') = 'menos_de_3' and pg_temp.v('Uma vez', '') = 'ok 27' and pg_temp.v('Com frequência', '') = 'ok 0');
select pg_temp.ok('sensível com uma casa só fica escondido', pg_temp.v('Provavelmente sim', '') = 'poucas');
select pg_temp.ok('valor só vem com situação ok e nenhum comentário sai',
  (select count(*) = 0 from _r where (valor is not null) <> (situacao = 'ok')) and (select count(*) = 0 from _r where item like '%segredo%'));

\echo '== PAINEL PESQUISA OK'
