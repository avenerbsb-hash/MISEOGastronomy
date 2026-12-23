-- Transferência de porções entre casas (migração 0052). Rodar depois do 131.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set timezone = 'America/Sao_Paulo';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
create or replace function pg_temp.recusa(p_nome text, p_quem text, p_sql text, p_erro text, p_texto text default '') returns void
language plpgsql as $$ begin
  perform set_config('request.jwt.claim.sub', p_quem, true);
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_erro or sqlerrm not like '%' || p_texto || '%' then
      raise exception 'FALHOU: % (erro inesperado: % %)', p_nome, sqlstate, sqlerrm;
    end if;
    raise notice 'OK  %', p_nome;
    return;
  end;
  raise exception 'FALHOU: % (o banco aceitou)', p_nome;
end $$;
create or replace function pg_temp.saldo(p_casa uuid, p_corte uuid) returns numeric language sql as $$
  select coalesce((select saldo from calc.saldo_porcoes(p_casa, now(), calc.hoje_casa()) where corte_id = p_corte), 0) $$;
create or replace function pg_temp.par(p_corte uuid, p_qtd numeric) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('corte_id', p_corte, 'quantidade', p_qtd)) $$;

\set casa '00000000-0000-0000-0000-0000000000e1'
\set outra '00000000-0000-0000-0000-0000000000e2'
\set gestor '00000000-0000-0000-0000-0000000000a1'
\set acougue '00000000-0000-0000-0000-0000000000b1'
\set nutri '00000000-0000-0000-0000-0000000000b2'
\set nutri2 '00000000-0000-0000-0000-0000000000b8'
select id as ancho from cortes_porcionados where nome = 'Ancho T' \gset
select id as bife from cortes_porcionados where nome = 'Bife de filé' \gset
select calc.hoje_casa()::text as hoje \gset

-- nutricionista só do Recreio
set request.jwt.claim.sub = :'gestor';
insert into auth.users values (:'nutri2', 'nutricao.recreio@jf.test');
insert into perfis (user_id, nome) values (:'nutri2', 'Nutri Recreio');
select definir_funcoes(:'nutri2', :'outra', array['nutricao']);
-- o Ancho passa a ser só da origem: no destino, o corte é outro
update cortes_porcionados set estabelecimento_id = :'casa' where id = :'ancho';

\echo '== Envio'
set request.jwt.claim.sub = :'nutri';
select pg_temp.ok('lista só as outras casas', (select bool_and(id <> :'casa') and bool_or(id = :'outra') from casas_para_transferencia(:'casa')));
select pg_temp.saldo(:'casa', :'ancho') as ancho_antes, pg_temp.saldo(:'casa', :'bife') as bife_antes \gset
select count(*) as lotes_ancho, min(validade)::text as val1, max(validade)::text as val2 from calc.lotes_porcoes_fifo(:'casa') where corte_id = :'ancho' and quantidade > 0 \gset
select pg_temp.ok('base do teste: Ancho em duas validades', :lotes_ancho = 2 and :'val1' < :'val2');
-- 10 Anchos: 8 do lote que vence antes e 2 do seguinte
select enviar_transferencia_porcoes(:'casa', :'outra',
  jsonb_build_array(jsonb_build_object('corte_id', :'ancho', 'quantidade', 10), jsonb_build_object('corte_id', :'bife', 'quantidade', 4)), 'almoço de sábado') as t1 \gset
select pg_temp.ok('sai da origem na hora', pg_temp.saldo(:'casa', :'ancho') = :ancho_antes - 10 and pg_temp.saldo(:'casa', :'bife') = :bife_antes - 4);
select pg_temp.ok('em trânsito não está no destino', pg_temp.saldo(:'outra', :'bife') = 0);
select pg_temp.ok('separa pelas validades, a mais próxima primeiro',
  (select count(*) = 2 and sum(quantidade) = 10 and max(quantidade) filter (where validade = :'val1') = 8
     from transferencias_porcoes_itens where transferencia_id = :'t1' and corte_id = :'ancho'));
select pg_temp.ok('não aparece nas saídas avulsas', (select count(*) = 0 from saidas_porcionados_lista(:'casa', 30) where motivo = 'transferencia'));

select pg_temp.recusa('mais do que há em estoque', :'nutri', format('select enviar_transferencia_porcoes(%L, %L, %L)', :'casa', :'outra', pg_temp.par(:'ancho', 50)), '23514', 'estoque suficiente');
select pg_temp.recusa('para a própria casa', :'nutri', format('select enviar_transferencia_porcoes(%L, %L, %L)', :'casa', :'casa', pg_temp.par(:'bife', 1)), '23514', 'casa de destino');
select pg_temp.ok('a Casa Demo não é destino', (select bool_and(nome <> 'Casa Demo') from casas_para_transferencia(:'casa')));
select pg_temp.recusa('nem pelo banco', :'nutri', format('select enviar_transferencia_porcoes(%L, %L, %L)', :'casa', (select id from estabelecimentos where nome = 'Casa Demo' limit 1), pg_temp.par(:'bife', 1)), '23514', 'casa de destino');
select pg_temp.recusa('meia porção', :'nutri', format('select enviar_transferencia_porcoes(%L, %L, %L)', :'casa', :'outra', pg_temp.par(:'bife', 1.5)), '23514', 'inteiros');
select pg_temp.recusa('sem itens', :'nutri', format('select enviar_transferencia_porcoes(%L, %L, %L)', :'casa', :'outra', '[]'), '23514', 'pelo menos um');
select pg_temp.recusa('açougue não envia', :'acougue', format('select enviar_transferencia_porcoes(%L, %L, %L)', :'casa', :'outra', pg_temp.par(:'bife', 1)), '42501');
select pg_temp.recusa('nutrição de outra casa não envia por esta', :'nutri2', format('select enviar_transferencia_porcoes(%L, %L, %L)', :'casa', :'outra', pg_temp.par(:'bife', 1)), '42501');
select pg_temp.recusa('a saída não se cancela sozinha', :'nutri',
  format('select cancelar_saida_porcionados(%L, %L)', (select s.id from saidas_porcoes s join transferencias_porcoes_itens i on i.id = s.transferencia_item_id where i.transferencia_id = :'t1' limit 1), 'engano'),
  '23514', 'transferência');

\echo '== Recebimento'
create temporary table _chegou as
  select jsonb_agg(jsonb_build_object('item_id', id, 'recebida', quantidade)) as tudo,
         jsonb_agg(jsonb_build_object('item_id', id, 'recebida', case when corte_id = :'bife' then 3 else quantidade end)) as falta_um,
         jsonb_agg(jsonb_build_object('item_id', id, 'recebida', quantidade + 1)) as demais,
         jsonb_agg(jsonb_build_object('item_id', id, 'recebida', 0)) as nada
    from transferencias_porcoes_itens where transferencia_id = :'t1';
select tudo::text as tudo, falta_um::text as falta_um, demais::text as demais, nada::text as nada from _chegou \gset
select pg_temp.recusa('quem enviou não recebe', :'nutri', format('select receber_transferencia_porcoes(%L, %L)', :'t1', :'tudo'), '42501');
select pg_temp.recusa('corte sem correspondente precisa ser escolhido', :'nutri2', format('select receber_transferencia_porcoes(%L, %L)', :'t1', :'tudo'), '23514', 'Escolha em que corte');
select pg_temp.recusa('corte de outra gramatura não serve', :'nutri2', format('select receber_transferencia_porcoes(%L, %L)', :'t1',
  (select jsonb_agg(jsonb_build_object('item_id', id, 'recebida', quantidade, 'corte_id',
     (select id from cortes_porcionados where controle = 'peso' and ativo limit 1))) from transferencias_porcoes_itens where transferencia_id = :'t1')), '23514', 'mesmo controle');
set request.jwt.claim.sub = :'gestor';
select salvar_corte(null, 'ANCHO T', 200, null, :'outra', true, 'porcao') as ancho2 \gset
set request.jwt.claim.sub = :'nutri2';
select pg_temp.ok('no destino, acha o corte de mesmo nome e gramatura',
  (select sentido = 'recebida' and status = 'enviada' and enviado_por = 'Gabriela'
          and (select bool_and((x->>'corte_destino')::uuid = case when x->>'nome' = 'Ancho T' then :'ancho2'::uuid else :'bife'::uuid end) from jsonb_array_elements(itens) x)
     from transferencias_porcoes_lista(:'outra') where id = :'t1'));
select pg_temp.recusa('mais do que foi enviado', :'nutri2', format('select receber_transferencia_porcoes(%L, %L)', :'t1', :'demais'), '23514', 'no máximo');
select pg_temp.recusa('nada chegou: recusar', :'nutri2', format('select receber_transferencia_porcoes(%L, %L)', :'t1', :'nada'), '23514', 'recuse');
select pg_temp.recusa('faltou um item na conferência', :'nutri2', format('select receber_transferencia_porcoes(%L, %L)', :'t1', '[]'), '23514', 'Informe quanto chegou');
select pg_temp.recusa('diferença sem explicação', :'nutri2', format('select receber_transferencia_porcoes(%L, %L)', :'t1', :'falta_um'), '23514', 'Explique a diferença');
set request.jwt.claim.sub = :'nutri2';
select pg_temp.ok('recebida com divergência', receber_transferencia_porcoes(:'t1', :'falta_um', 'um bife caiu no transporte') = 'recebida_com_divergencia');
select pg_temp.ok('entra no destino só o que chegou', pg_temp.saldo(:'outra', :'ancho2') = 10 and pg_temp.saldo(:'outra', :'bife') = 3);
select pg_temp.ok('com a validade da origem',
  (select count(*) = 2 and min(validade) = :'val1' and max(validade) = :'val2' and bool_and(codigo like 'T%') from calc.lotes_porcoes_fifo(:'outra') where corte_id = :'ancho2'));
select pg_temp.ok('a origem continua com a saída', pg_temp.saldo(:'casa', :'bife') = :bife_antes - 4);
select pg_temp.recusa('não recebe duas vezes', :'nutri2', format('select receber_transferencia_porcoes(%L, %L)', :'t1', :'tudo'), '23514', 'já foi encerrada');
select pg_temp.recusa('não cancela depois de recebida', :'nutri', format('select devolver_transferencia_porcoes(%L, %L, %L)', :'t1', 'cancelar', 'engano'), '23514', 'já foi encerrada');
set request.jwt.claim.sub = :'gestor';
select pg_temp.ok('só o que sumiu no caminho é perda, na origem',
  (select count(*) = 1 and sum(quantidade) = 1 and bool_and(motivo = 'transporte' and corte_id = :'bife') and bool_and(valor > 0)
     from perdas_porcoes_periodo(:'casa', :'hoje', :'hoje') where motivo in ('transporte', 'transferencia'))
  and (select count(*) = 0 from perdas_porcoes_periodo(:'outra', :'hoje', :'hoje') where motivo = 'transporte'));

\echo '== Recusa e cancelamento'
set request.jwt.claim.sub = :'nutri';
select pg_temp.saldo(:'casa', :'bife') as antes \gset
select enviar_transferencia_porcoes(:'casa', :'outra', pg_temp.par(:'bife', 2)) as t2 \gset
select pg_temp.recusa('quem enviou não recusa', :'nutri', format('select devolver_transferencia_porcoes(%L, %L, %L)', :'t2', 'recusar', 'x x x'), '42501');
select pg_temp.recusa('o destino não cancela', :'nutri2', format('select devolver_transferencia_porcoes(%L, %L, %L)', :'t2', 'cancelar', 'x x x'), '42501');
select pg_temp.recusa('recusa sem motivo', :'nutri2', format('select devolver_transferencia_porcoes(%L, %L, %L)', :'t2', 'recusar', ''), '23514', 'motivo');
set request.jwt.claim.sub = :'nutri2';
select devolver_transferencia_porcoes(:'t2', 'recusar', 'chegou quente');
select pg_temp.ok('recusada volta para a origem', pg_temp.saldo(:'casa', :'bife') = :antes and (select status = 'recusada' from transferencias_porcoes where id = :'t2'));
set request.jwt.claim.sub = :'nutri';
select enviar_transferencia_porcoes(:'casa', :'outra', pg_temp.par(:'bife', 2)) as t3 \gset
select devolver_transferencia_porcoes(:'t3', 'cancelar', 'casa errada');
select pg_temp.ok('cancelada volta para a origem', pg_temp.saldo(:'casa', :'bife') = :antes and (select status = 'cancelada' from transferencias_porcoes where id = :'t3'));

\echo '== Quem vê'
select pg_temp.recusa('açougue não vê', :'acougue', format('select * from transferencias_porcoes_lista(%L)', :'casa'), '42501');
select pg_temp.recusa('nutrição não vê a lista de outra casa', :'nutri', format('select * from transferencias_porcoes_lista(%L)', :'outra'), '42501');
do $$ declare n int; begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  set local role authenticated;
  select count(*) into n from transferencias_porcoes;
  reset role;
  if n <> 0 then raise exception 'FALHOU: açougue leu a tabela de transferências'; end if;
  raise notice 'OK  a tabela também é fechada para o açougue';
end $$;

-- lote vencido no estoque impede o envio
set request.jwt.claim.sub = :'nutri';
do $$ begin
  begin
    insert into lotes_porcoes (estabelecimento_id, corte_id, codigo, validade)
      select '00000000-0000-0000-0000-0000000000e1', id, 'VENCIDO', current_date - 60 from cortes_porcionados where nome = 'Bife de filé';
    insert into movimentos_porcoes (estabelecimento_id, lote_id, corte_id, tipo, quantidade)
      select estabelecimento_id, id, corte_id, 'entrada_producao', 1000 from lotes_porcoes where codigo = 'VENCIDO';
    perform enviar_transferencia_porcoes('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000e2',
      (select pg_temp.par(id, 1) from cortes_porcionados where nome = 'Bife de filé'));
    raise exception 'FALHOU: transferiu com lote vencido';
  exception when check_violation then
    if sqlerrm not like '%vencidas%' then raise exception 'FALHOU: erro inesperado: %', sqlerrm; end if;
    raise notice 'OK  com porção vencida, pede o descarte antes';
  end;
end $$;

update cortes_porcionados set estabelecimento_id = null where id = :'ancho';
\echo '== TRANSFERÊNCIAS OK'
