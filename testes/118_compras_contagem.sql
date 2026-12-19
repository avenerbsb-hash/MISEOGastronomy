-- Compras F1: contagem em andamento, em branco ≠ zero, grupos, pedido_compras (migração 0045).
-- Rodar no aceite, depois do 117. Usa a casa e2 (Recreio), sem mexer nas contagens da e1.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

-- gin R$ 100 a garrafa de 1 L; vodka e rum sem preço; taça (copos); limão (CEASA)
select set_config('app.conferido', 'sim', false);
insert into insumos (id, codigo, nome, dimensao) values
  ('00000000-0000-0000-0000-000000000f21', 'TES-021', 'Teste compras gin', 'volume'),
  ('00000000-0000-0000-0000-000000000f22', 'TES-022', 'Teste compras vodka', 'volume'),
  ('00000000-0000-0000-0000-000000000f23', 'TES-023', 'Teste compras rum', 'volume'),
  ('00000000-0000-0000-0000-000000000f24', 'TES-024', 'Teste compras taça', 'contagem'),
  ('00000000-0000-0000-0000-000000000f25', 'TES-025', 'Teste compras limão', 'massa');
insert into historico_precos (insumo_id, estabelecimento_id, data_compra, quantidade, unidade, valor_total, status)
values ('00000000-0000-0000-0000-000000000f21', '00000000-0000-0000-0000-0000000000e2', '2026-09-01', 1, 'l', 100, 'validado');
select set_config('app.conferido', '', false);

insert into estoque_itens (estabelecimento_id, insumo_id, unidade_compra, conteudo, estoque_minimo, grupo, pack) values
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000f21', 'garrafa', 1000, 6,  'bebidas', 6),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000f22', 'garrafa', 1000, 2,  'bebidas', 1),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000f23', 'garrafa', 1000, 0,  'bebidas', 1),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000f24', 'unidade', null, 10, 'copos',   24),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-000000000f25', 'kg',      null, 0,  'ceasa',   1);

\echo '== Compras: contagem'
create temporary table _c (id uuid, fase text);
insert into _c select iniciar_contagem('00000000-0000-0000-0000-0000000000e2'), 'primeira';
select pg_temp.ok('iniciar de novo devolve a mesma contagem em andamento',
  (select iniciar_contagem('00000000-0000-0000-0000-0000000000e2') = id from _c where fase = 'primeira'));
select pg_temp.ok('contagem nasce em andamento',
  (select status = 'em_andamento' and finalizada_em is null from contagens_estoque where id = (select id from _c where fase = 'primeira')));

-- gestor da Alma não tem acesso ao Recreio
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
  perform iniciar_contagem('00000000-0000-0000-0000-0000000000e2');
  raise exception 'FALHOU: abriu contagem em casa sem acesso';
exception when insufficient_privilege then raise notice 'OK  sem acesso à casa não abre contagem';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
  perform gravar_itens_contagem((select id from _c where fase = 'primeira'), '[{"insumo_id":"00000000-0000-0000-0000-000000000f21","deposito":1}]');
  raise exception 'FALHOU: gravou contagem de casa sem acesso';
exception when insufficient_privilege then raise notice 'OK  sem acesso à casa não grava contagem';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

select pg_temp.ok('antes de finalizar não há pedido: nada contado, nada a pedir',
  (select bool_and(not contado and pedir = 0 and contagem_id is null) from pedido_compras('00000000-0000-0000-0000-0000000000e2')));

-- gin só no estoque (bar em branco vale 0); vodka toda em branco; rum contado e depois limpo; limão a pedir
select gravar_itens_contagem((select id from _c where fase = 'primeira'), '[
  {"insumo_id":"00000000-0000-0000-0000-000000000f21","deposito":3,"bar":null},
  {"insumo_id":"00000000-0000-0000-0000-000000000f22","deposito":null,"bar":null},
  {"insumo_id":"00000000-0000-0000-0000-000000000f23","deposito":1,"bar":1},
  {"insumo_id":"00000000-0000-0000-0000-000000000f25","pedir":4}]');
select gravar_itens_contagem((select id from _c where fase = 'primeira'),
  '[{"insumo_id":"00000000-0000-0000-0000-000000000f23","deposito":"","bar":""}]');
select pg_temp.ok('estoque sem bar conta (bar = 0); em branco não grava; limpar apaga a linha',
  (select count(*) = 2 and bool_and(case when insumo_id = '00000000-0000-0000-0000-000000000f21' then deposito = 3 and bar = 0
                                         else pedir_direto = 4 end)
     from contagem_itens where contagem_id = (select id from _c where fase = 'primeira')));

select pg_temp.ok('em branco que bloqueia: só a vodka (rum tem mínimo 0; copos e CEASA não bloqueiam)',
  (select count(*) = 1 and bool_and(insumo = 'Teste compras vodka')
     from itens_em_branco((select id from _c where fase = 'primeira')) where insumo like 'Teste compras%'));

do $$ begin
  perform finalizar_contagem((select id from _c where fase = 'primeira'));
  raise exception 'FALHOU: finalizou com item em branco';
exception when check_violation then
  if sqlerrm not like '%Teste compras vodka%' then raise exception 'FALHOU: mensagem sem o item: %', sqlerrm; end if;
  raise notice 'OK  não finaliza com bebida com mínimo em branco (mensagem cita o item)';
end $$;

do $$ begin
  perform gravar_itens_contagem((select id from _c where fase = 'primeira'), '[{"insumo_id":"00000000-0000-0000-0000-000000000f21","deposito":-1}]');
  raise exception 'FALHOU: aceitou contagem negativa';
exception when check_violation then raise notice 'OK  contagem negativa recusada';
end $$;

select pg_temp.ok('marcar em branco como 0: 1 item',
  (select zerar_em_branco((select id from _c where fase = 'primeira')) >= 1));
-- taça 40 com mínimo 10: excesso (≥ 3× e ≥ 4 acima)
select gravar_itens_contagem((select id from _c where fase = 'primeira'),
  '[{"insumo_id":"00000000-0000-0000-0000-000000000f24","deposito":40,"bar":0}]');
select finalizar_contagem((select id from _c where fase = 'primeira'), 'teste 118');
select pg_temp.ok('finalizada: status, hora e responsável',
  (select status = 'finalizada' and finalizada_em is not null and finalizada_por = '00000000-0000-0000-0000-0000000000a1'
     from contagens_estoque where id = (select id from _c where fase = 'primeira')));

do $$ begin
  perform gravar_itens_contagem((select id from _c where fase = 'primeira'), '[{"insumo_id":"00000000-0000-0000-0000-000000000f21","deposito":9}]');
  raise exception 'FALHOU: alterou contagem finalizada';
exception when check_violation then raise notice 'OK  contagem finalizada fica congelada';
end $$;

\echo '== Compras: pedido'
create temporary table _p as select * from pedido_compras('00000000-0000-0000-0000-0000000000e2');
select pg_temp.ok('gin: 3 de mínimo 6 → pedir 3, R$ 300, não zerado',
  (select contado and total = 3 and pedir = 3 and not zerado and not excesso and preco_unidade = 100 and valor_estimado = 300 and pack = 6
     from _p where insumo_id = '00000000-0000-0000-0000-000000000f21'));
select pg_temp.ok('vodka marcada como 0: zerada, pedir o mínimo inteiro (2)',
  (select contado and total = 0 and pedir = 2 and zerado from _p where insumo_id = '00000000-0000-0000-0000-000000000f22'));
select pg_temp.ok('rum não contado: pedir 0',
  (select not contado and pedir = 0 from _p where insumo_id = '00000000-0000-0000-0000-000000000f23'));
select pg_temp.ok('taça 40 com mínimo 10: excesso, pedir 0',
  (select excesso and pedir = 0 from _p where insumo_id = '00000000-0000-0000-0000-000000000f24'));
select pg_temp.ok('limão (CEASA): pedir o digitado (4), sem estoque, bar nem valor',
  (select pedir = 4 and deposito is null and total is null and valor_estimado is null and grupo = 'ceasa'
     from _p where insumo_id = '00000000-0000-0000-0000-000000000f25'));

-- produção não vê R$ (e a produção da Alma nem vê o Recreio)
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', true);
  perform * from pedido_compras('00000000-0000-0000-0000-0000000000e2');
  raise exception 'FALHOU: produção da Alma viu o pedido do Recreio';
exception when insufficient_privilege then raise notice 'OK  pedido só para quem tem acesso à casa';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

\echo '== Compras: contagem seguinte'
insert into _c select iniciar_contagem('00000000-0000-0000-0000-0000000000e2'), 'segunda';
select pg_temp.ok('contagem nova é outra',
  (select a.id <> b.id from _c a, _c b where a.fase = 'primeira' and b.fase = 'segunda'));
select gravar_itens_contagem((select id from _c where fase = 'segunda'),
  '[{"insumo_id":"00000000-0000-0000-0000-000000000f21","deposito":50,"bar":0}]');
select pg_temp.ok('itens da contagem: o digitado agora e o total da anterior',
  (select contado and deposito = 50 and total_anterior = 3 from itens_da_contagem((select id from _c where fase = 'segunda'))
    where insumo_id = '00000000-0000-0000-0000-000000000f21'));
select pg_temp.ok('itens da contagem: vodka ainda em branco nesta',
  (select not contado and total_anterior = 0 from itens_da_contagem((select id from _c where fase = 'segunda'))
    where insumo_id = '00000000-0000-0000-0000-000000000f22'));
select pg_temp.ok('contagem em andamento não entra no pedido novo nem no antigo',
  (select (select total from pedido_compras('00000000-0000-0000-0000-0000000000e2') where insumo_id = '00000000-0000-0000-0000-000000000f21') = 3
      and (select atual from pedido_semanal('00000000-0000-0000-0000-0000000000e2') where insumo_id = '00000000-0000-0000-0000-000000000f21') = 3));
select pg_temp.ok('contagem em andamento fora da lista de contagens e da situação do pedido',
  (select not exists (select 1 from ultimas_contagens('00000000-0000-0000-0000-0000000000e2', 10) where contagem_id = (select id from _c where fase = 'segunda'))
      and (select contagem_id from situacao_pedido_estoque('00000000-0000-0000-0000-0000000000e2')) = (select id from _c where fase = 'primeira')));

select descartar_contagem((select id from _c where fase = 'segunda'));
select pg_temp.ok('descartar apaga a contagem em andamento',
  (select not exists (select 1 from contagens_estoque where id = (select id from _c where fase = 'segunda'))));
do $$ begin
  perform descartar_contagem((select id from _c where fase = 'primeira'));
  raise exception 'FALHOU: descartou contagem finalizada';
exception when check_violation then raise notice 'OK  contagem finalizada não se descarta';
end $$;

-- a contagem antiga (registrar_contagem) continua funcionando e já nasce finalizada
select registrar_contagem('00000000-0000-0000-0000-0000000000e2',
  '[{"insumo_id":"00000000-0000-0000-0000-000000000f21","deposito":6,"bar":0}]', 'teste 118 antigo');
select pg_temp.ok('registrar_contagem antiga: finalizada e vira a última do pedido novo',
  (select total = 6 and pedir = 0 from pedido_compras('00000000-0000-0000-0000-0000000000e2')
    where insumo_id = '00000000-0000-0000-0000-000000000f21'));
\echo '== COMPRAS CONTAGEM OK'
