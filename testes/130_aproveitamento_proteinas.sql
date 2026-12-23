-- Aproveitamento em R$ e destino das aparas (migração 0050). Rodar depois do 117.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set timezone = 'America/Sao_Paulo';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

select id as bife from cortes_porcionados where nome = 'Bife de filé' \gset
select calc.hoje_casa()::text as hoje \gset
-- custo validado do contrafilé nesta base: R$ 60 o quilo (10_casos_de_aceite)

\echo '== Beneficiamentos do período'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
-- 5 kg: 20 bifes de 200 g (4 kg), 500 g de limpeza, 400 g de aparas, 100 g sem explicação
select registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', jsonb_build_object(
  'codigo_caixa', 'CX-APROV', 'insumo_id', '00000000-0000-0000-0000-0000000000c1', 'peso_retirada_g', 5000,
  'plastico_g', 0, 'liquido_g', 0, 'descongelamento', 'nao_precisou', 'validade', (current_date + 3)::text,
  'pecas', jsonb_build_array(jsonb_build_object('peso_g', 5000, 'limpeza_g', 500, 'aparas_g', 400,
    'cortes', jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 20)))))) as ben \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select conferir_producao_porcionados(:'ben',
  (select jsonb_agg(jsonb_build_object('item_id', id, 'recebida', quantidade_produzida))
     from producao_porcionados_itens where producao_id = :'ben'), 400);

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.ok('peso, cortes, limpeza, aparas, não explicado e custo do quilo',
  (select pecas = 1 and peso_g = 5000 and cortes_g = 4000 and limpeza_g = 500 and aparas_g = 400 and nao_explicado_g = 100
          and round(custo_g * 1000, 2) = 60 and acougueiro = 'Açougueiro' and proteina = 'Contrafilé bruto'
     from aproveitamento_beneficiamentos('00000000-0000-0000-0000-0000000000e1', :'hoje', :'hoje') where producao_id = :'ben'));
select pg_temp.ok('fora do período não aparece',
  (select count(*) = 0 from aproveitamento_beneficiamentos('00000000-0000-0000-0000-0000000000e1', '2020-01-01', '2020-01-31')));
select pg_temp.ok('caixa recebida traz o fornecedor',
  (select bool_and(a.fornecedor is not distinct from nullif(btrim(coalesce(r.fornecedor, '')), ''))
     from aproveitamento_beneficiamentos('00000000-0000-0000-0000-0000000000e1', :'hoje', :'hoje') a
     join producoes_porcionados p on p.id = a.producao_id join caixas_recebidas c on c.id = p.caixa_id
     join recebimentos_proteina r on r.id = c.recebimento_id));

\echo '== Perdas em R$'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select registrar_saida_porcionados('00000000-0000-0000-0000-0000000000e1', :'bife', 2, 'perda', 'caiu no chão') as saida \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.ok('porção perdida vale o custo bruto dividido pelo rendimento',
  (select quantidade = 2 and peso_g = 400 and round(valor, 4) = round(400 * 0.06 /
            calc.rendimento_proteina('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000e1'), 4)
     from perdas_porcoes_periodo('00000000-0000-0000-0000-0000000000e1', :'hoje', :'hoje')
    where origem = 'saida' and motivo = 'perda' and corte_id = :'bife'));
select pg_temp.ok('diferença do último inventário com vendas: faltou 1 Ancho',
  (select motivo = 'falta' and quantidade = -1 and peso_g = -200 and valor is null
     from perdas_porcoes_periodo('00000000-0000-0000-0000-0000000000e1', :'hoje', :'hoje')
    where origem = 'inventario' and corte = 'Ancho T'));

\echo '== Quem vê'
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform aproveitamento_beneficiamentos('00000000-0000-0000-0000-0000000000e1', current_date, current_date);
  raise exception 'FALHOU: nutrição viu custos';
exception when insufficient_privilege then raise notice 'OK  aproveitamento em R$ só para a gerência';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform perdas_porcoes_periodo('00000000-0000-0000-0000-0000000000e1', current_date, current_date);
  raise exception 'FALHOU: nutrição viu perdas em R$';
exception when insufficient_privilege then raise notice 'OK  perdas em R$ só para a gerência';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform aparas_porcionados_lista('00000000-0000-0000-0000-0000000000e1');
  raise exception 'FALHOU: açougue viu as aparas';
exception when insufficient_privilege then raise notice 'OK  açougue não vê a lista de aparas';
end $$;

\echo '== Destino das aparas'
select id as apara from aparas_porcionados where producao_id = :'ben' \gset
do $$ declare a uuid := (select a.id from aparas_porcionados a join producoes_porcionados p on p.id = a.producao_id where p.codigo_caixa = 'CX-APROV'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform destinar_aparas_porcionados(a, 'preparo');
  raise exception 'FALHOU: açougue definiu o destino';
exception when insufficient_privilege then raise notice 'OK  destino só pela nutrição';
end $$;
do $$ declare a uuid := (select a.id from aparas_porcionados a join producoes_porcionados p on p.id = a.producao_id where p.codigo_caixa = 'CX-APROV'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform destinar_aparas_porcionados(a, 'descarte');
  raise exception 'FALHOU: descarte sem motivo';
exception when check_violation then raise notice 'OK  descarte exige o motivo';
end $$;
-- hambúrguer: só bovina
update insumos set categoria_id = null where id = '00000000-0000-0000-0000-0000000000c1';
do $$ declare a uuid := (select a.id from aparas_porcionados a join producoes_porcionados p on p.id = a.producao_id where p.codigo_caixa = 'CX-APROV'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform destinar_aparas_porcionados(a, 'hamburguer');
  raise exception 'FALHOU: apara não bovina no hambúrguer';
exception when check_violation then
  if sqlerrm not like '%bovinas (confira%' then raise exception 'FALHOU: erro inesperado: %', sqlerrm; end if;
  raise notice 'OK  hambúrguer só com aparas bovinas';
end $$;
update insumos set categoria_id = '00000000-0000-0000-0000-00000000c0a1' where id = '00000000-0000-0000-0000-0000000000c1';
-- "Aparas bovinas" vem do 113; sem ela, nem um corte de aparas de frango serve
select id as corte_aparas from cortes_porcionados where nome = 'Aparas bovinas' \gset
update cortes_porcionados set ativo = false where id = :'corte_aparas';
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select salvar_corte(null, 'Aparas de frango', null, null, '00000000-0000-0000-0000-0000000000e1', true, 'peso');
do $$ declare a uuid := (select a.id from aparas_porcionados a join producoes_porcionados p on p.id = a.producao_id where p.codigo_caixa = 'CX-APROV'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform destinar_aparas_porcionados(a, 'hamburguer');
  raise exception 'FALHOU: sem o corte de aparas';
exception when check_violation then
  if sqlerrm not like 'Cadastre primeiro%' then raise exception 'FALHOU: erro inesperado: %', sqlerrm; end if;
  raise notice 'OK  pede o corte de aparas quando ele não existe';
end $$;
update cortes_porcionados set ativo = true where id = :'corte_aparas';
select coalesce((select saldo from calc.saldo_porcoes('00000000-0000-0000-0000-0000000000e1', now(), calc.hoje_casa()) where corte_id = :'corte_aparas'), 0) as antes \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select destinar_aparas_porcionados(:'apara', 'hamburguer');
select pg_temp.ok('as aparas entram no estoque que o hambúrguer baixa',
  (select quantidade = :antes + 400 from estoque_porcoes('00000000-0000-0000-0000-0000000000e1') where corte_id = :'corte_aparas')
  and (select count(*) = 1 from movimentos_porcoes where corte_id = :'corte_aparas' and tipo = 'entrada_aparas' and quantidade = 400));
select pg_temp.ok('a lista mostra destino e quem definiu',
  (select destinacao = 'hamburguer' and destinado_por = 'Gabriela' and bovina
     from aparas_porcionados_lista('00000000-0000-0000-0000-0000000000e1') where id = :'apara'));
do $$ declare a uuid := (select a.id from aparas_porcionados a join producoes_porcionados p on p.id = a.producao_id where p.codigo_caixa = 'CX-APROV'); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform destinar_aparas_porcionados(a, 'preparo');
  raise exception 'FALHOU: destino trocado';
exception when check_violation then raise notice 'OK  destino é registrado uma vez só';
end $$;

\echo '== APROVEITAMENTO OK'
