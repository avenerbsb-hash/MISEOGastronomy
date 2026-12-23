-- Beneficiamento peça a peça (migração 0040). Rodar depois do 115.
\set ON_ERROR_STOP on
set client_min_messages = notice;

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

select id as bife from cortes_porcionados where nome = 'Bife de filé' \gset
select id as camarao from cortes_porcionados where nome = 'Camarão 31/40' \gset

-- monta os dados de uma caixa; cada peça: [peso, limpeza, aparas, cortes, observação]
create or replace function pg_temp.caixa(p_pecas jsonb, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('codigo_caixa', 'CX-0001', 'insumo_id', '00000000-0000-0000-0000-0000000000c1',
           'lote_origem', 'NF 1285', 'peso_retirada_g', 10000, 'descongelamento', 'geladeira',
           'descongelamento_horas', 24, 'plastico_g', 200, 'liquido_g', 300,
           'validade', (current_date + 3)::text, 'pecas', p_pecas) || p_extra
$$;

\echo '== Beneficiamento'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
-- peça 1: 5 kg → 20 bifes (4 kg) + 600 g limpeza + 400 g aparas = fecha
-- peça 2: 4,6 kg → 18 bifes (3,6 kg) + 2 camarões pesados (26 g) + 500 g limpeza + 300 g aparas = sobra 174 g (3,8%)
select registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
  jsonb_build_object('peso_g', 5000, 'limpeza_g', 600, 'aparas_g', 400,
    'cortes', jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 20))),
  jsonb_build_object('peso_g', 4600, 'limpeza_g', 500, 'aparas_g', 300,
    'cortes', jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 18),
                                jsonb_build_object('corte_id', :'camarao', 'quantidade', 2, 'peso_total_g', 26))))))
  as ben \gset

select pg_temp.ok('caixa gravada com retirada, plástico, líquido e descongelamento',
  (select beneficiamento and codigo_caixa = 'CX-0001' and peso_retirada_g = 10000 and plastico_g = 200 and liquido_g = 300
          and descongelamento = 'geladeira' and status = 'aguardando'
     from producoes_porcionados where id = :'ben'));
select pg_temp.ok('peso bruto = soma das peças; aparas = soma das aparas',
  (select peso_bruto_g = 9600 and aparas_g = 700 from producoes_porcionados where id = :'ben'));
select pg_temp.ok('a conferência recebe a soma das peças por corte',
  (select count(*) = 2
          and sum(quantidade_produzida) filter (where corte_id = :'bife') = 38
          and max(peso_total_g) filter (where corte_id = :'bife') is null
          and sum(quantidade_produzida) filter (where corte_id = :'camarao') = 2
          and max(peso_total_g) filter (where corte_id = :'camarao') = 26
     from producao_porcionados_itens where producao_id = :'ben'));

select beneficiamento_porcionados(:'ben') as rel \gset
select pg_temp.ok('rendimento da peça 1 = 80%, sem perda não explicada',
  (select (r->'pecas'->0->>'rendimento')::numeric = 0.8 and (r->'pecas'->0->>'diferenca_g')::numeric = 0
     from (select :'rel'::jsonb r) x));
select pg_temp.ok('peça 2 mostra os 174 g que ninguém explicou',
  (select (r->'pecas'->1->>'diferenca_g')::numeric = 174 and (r->'pecas'->1->>'cortes_g')::numeric = 3626
     from (select :'rel'::jsonb r) x));

\echo '== Conferências de peso'
do $$ declare b uuid := (select id from cortes_porcionados where nome = 'Bife de filé'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
    jsonb_build_object('peso_g', 9500, 'limpeza_g', 0, 'aparas_g', 0,
      'cortes', jsonb_build_array(jsonb_build_object('corte_id', b, 'quantidade', 40))))));
  raise exception 'FALHOU: peça sem explicar 1,5 kg aceita';
exception when check_violation then raise notice 'OK  diferença acima de 5%% na peça exige explicação';
end $$;
do $$ declare b uuid := (select id from cortes_porcionados where nome = 'Bife de filé'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
    jsonb_build_object('peso_g', 9500, 'limpeza_g', 0, 'aparas_g', 0, 'observacao', 'qualquer coisa',
      'cortes', jsonb_build_array(jsonb_build_object('corte_id', b, 'quantidade', 60))))));
  raise exception 'FALHOU: cortes acima do peso da peça';
exception when check_violation then raise notice 'OK  cortes não pesam mais que a peça';
end $$;
-- com explicação, a diferença passa e fica guardada
select registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
  jsonb_build_object('peso_g', 9500, 'limpeza_g', 0, 'aparas_g', 0, 'observacao', 'osso grande não pesado',
    'cortes', jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 40)))))) as ben2 \gset
select pg_temp.ok('explicação da peça guardada',
  (select observacao = 'osso grande não pesado' from producao_porcionados_pecas where producao_id = :'ben2'));
do $$ declare b uuid := (select id from cortes_porcionados where nome = 'Bife de filé'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
    jsonb_build_object('peso_g', 7000, 'limpeza_g', 1000, 'aparas_g', 0,
      'cortes', jsonb_build_array(jsonb_build_object('corte_id', b, 'quantidade', 30))))));
  raise exception 'FALHOU: peças 2,5 kg abaixo da retirada sem explicação';
exception when check_violation then raise notice 'OK  peças × retirada sem plástico e líquido acima de 5%% exige explicação';
end $$;
do $$ declare b uuid := (select id from cortes_porcionados where nome = 'Bife de filé'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
    jsonb_build_object('peso_g', 9500, 'cortes', jsonb_build_array(jsonb_build_object('corte_id', b, 'quantidade', 40)))),
    '{"codigo_caixa": " "}'));
  raise exception 'FALHOU: sem código da caixa';
exception when check_violation then raise notice 'OK  código da caixa obrigatório';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
    jsonb_build_object('peso_g', 9500, 'limpeza_g', 9000, 'cortes', '[]'::jsonb))));
  raise exception 'FALHOU: peça sem cortes';
exception when check_violation then raise notice 'OK  toda peça precisa de cortes';
end $$;
do $$ declare b uuid := (select id from cortes_porcionados where nome = 'Bife de filé'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.caixa(jsonb_build_array(
    jsonb_build_object('peso_g', 9500, 'cortes', jsonb_build_array(jsonb_build_object('corte_id', b, 'quantidade', 47))))));
  raise exception 'FALHOU: nutrição registrou beneficiamento';
exception when insufficient_privilege then raise notice 'OK  só o açougue registra beneficiamento';
end $$;

\echo '== Quem vê as peças'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b3';
grant execute on all functions in schema pg_temp to public;  -- desde a 0048 função nova nasce fechada
set role authenticated;
select count(*) as pecas_cozinha from producao_porcionados_pecas \gset
reset role;
select pg_temp.ok('cozinha não vê as peças', :pecas_cozinha = 0);
select pg_temp.ok('cozinha não vê o relatório', beneficiamento_porcionados(:'ben') is null);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
set role authenticated;
select count(*) as pecas_nutricao from producao_porcionados_pecas where producao_id = :'ben' \gset
reset role;
select pg_temp.ok('nutrição vê as peças', :pecas_nutricao = 2);

\echo '== Conferência do beneficiamento'
select conferir_producao_porcionados(:'ben',
  (select jsonb_agg(jsonb_build_object('item_id', id, 'recebida', quantidade_produzida))
     from producao_porcionados_itens where producao_id = :'ben'), 700) as st \gset
select pg_temp.ok('conferido sem divergência, entra no estoque', :'st' = 'recebida'
  and (select count(*) = 2 from lotes_porcoes l join producao_porcionados_itens i on i.id = l.producao_item_id where i.producao_id = :'ben'));

\echo '== BENEFICIAMENTO OK'
