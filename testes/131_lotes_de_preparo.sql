-- Massas e recheios pelo lote produzido (migração 0051). Rodar depois do 130.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set timezone = 'America/Sao_Paulo';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
-- roda um comando como alguém e confere que o banco recusa (pelo código e pelo texto do erro)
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
create or replace function pg_temp.saldo(p_corte uuid) returns numeric language sql as $$
  select coalesce((select saldo from calc.saldo_porcoes('00000000-0000-0000-0000-0000000000e1', now(), calc.hoje_casa()) where corte_id = p_corte), 0) $$;

\set casa '00000000-0000-0000-0000-0000000000e1'
\set gestor '00000000-0000-0000-0000-0000000000a1'
\set acougue '00000000-0000-0000-0000-0000000000b1'
\set nutri '00000000-0000-0000-0000-0000000000b2'
select id as bife from cortes_porcionados where nome = 'Bife de filé' \gset
select id as aparas from cortes_porcionados where nome = 'Aparas bovinas' \gset
select id as ancho from cortes_porcionados where nome = 'Ancho T' \gset
select calc.hoje_casa()::text as hoje \gset

\echo '== Receita do preparo'
set request.jwt.claim.sub = :'nutri';
select salvar_preparo_porcionados(null, :'casa', 'Massa de croqueta', 5000,
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 500), jsonb_build_object('corte_id', :'bife', 'quantidade', 3))) as prep \gset
select pg_temp.ok('receita com cortes e saldo',
  (select rendimento_g = 5000 and ativo and jsonb_array_length(itens) = 2
          and (select (x->>'saldo')::numeric = pg_temp.saldo(:'aparas') from jsonb_array_elements(itens) x where x->>'corte_id' = :'aparas')
     from preparos_porcionados_lista(:'casa') where id = :'prep'));
select pg_temp.recusa('nome repetido', :'nutri', format('select salvar_preparo_porcionados(null, %L, %L, null, %L)', :'casa', 'massa de CROQUETA',
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 1))), '23514', 'Já existe');
select pg_temp.recusa('receita vazia', :'nutri', format('select salvar_preparo_porcionados(null, %L, %L, null, %L)', :'casa', 'Vazia', '[]'), '23514', 'pelo menos um corte');
select pg_temp.recusa('meia porção na receita', :'nutri', format('select salvar_preparo_porcionados(null, %L, %L, null, %L)', :'casa', 'Meia',
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 1.5))), '23514', 'inteiras');
select pg_temp.recusa('açougue não cadastra preparo', :'acougue', format('select salvar_preparo_porcionados(null, %L, %L, null, %L)', :'casa', 'Outra',
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 1))), '42501');
select pg_temp.recusa('açougue não vê os preparos', :'acougue', format('select * from preparos_porcionados_lista(%L)', :'casa'), '42501');

\echo '== Lote produzido'
select pg_temp.saldo(:'aparas') as aparas_antes, pg_temp.saldo(:'bife') as bife_antes \gset
select coalesce(sum(quantidade), 0) as perdas_antes from (select set_config('request.jwt.claim.sub', :'gestor', false)) g,
  perdas_porcoes_periodo(:'casa', :'hoje', :'hoje') where origem = 'saida' \gset
set request.jwt.claim.sub = :'nutri';
-- 2 lotes: previsto 1000 g e 6 bifes; usado 1100 g e 6
select registrar_lote_preparo(:'casa', :'prep', 2, 9800,
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 1100), jsonb_build_object('corte_id', :'bife', 'quantidade', 6)), ' teste ') as lote \gset
select pg_temp.ok('o estoque baixa o que foi usado',
  pg_temp.saldo(:'aparas') = :aparas_antes - 1100 and pg_temp.saldo(:'bife') = :bife_antes - 6);
select pg_temp.ok('guarda usado e previsto, quem fez e o peso pronto',
  (select preparo = 'Massa de croqueta' and lotes = 2 and peso_pronto_g = 9800 and rendimento_previsto_g = 10000 and registrado_por = 'Gabriela'
          and (select (x->>'quantidade')::numeric = 1100 and (x->>'prevista')::numeric = 1000 from jsonb_array_elements(itens) x where x->>'nome' = 'Aparas bovinas')
     from lotes_preparo_lista(:'casa') where id = :'lote'));
select pg_temp.ok('não aparece nas saídas avulsas',
  (select count(*) = 0 from saidas_porcionados_lista(:'casa', 30) where motivo = 'preparo'));
set request.jwt.claim.sub = :'gestor';
select pg_temp.ok('não conta como perda no painel',
  (select coalesce(sum(quantidade), 0) = :perdas_antes from perdas_porcoes_periodo(:'casa', :'hoje', :'hoje') where origem = 'saida'));
select pg_temp.ok('a gerência vê os lotes', (select count(*) = 1 from lotes_preparo_lista(:'casa') where id = :'lote'));

\echo '== O que o banco recusa'
select pg_temp.recusa('faltou um corte da receita', :'nutri', format('select registrar_lote_preparo(%L, %L, 1, null, %L)', :'casa', :'prep',
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 500))), '23514', 'todos os cortes');
select pg_temp.recusa('corte fora da receita', :'nutri', format('select registrar_lote_preparo(%L, %L, 1, null, %L)', :'casa', :'prep',
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 500), jsonb_build_object('corte_id', :'bife', 'quantidade', 1),
                    jsonb_build_object('corte_id', :'ancho', 'quantidade', 1))), '23514', 'não é da receita');
select pg_temp.recusa('tudo zero', :'nutri', format('select registrar_lote_preparo(%L, %L, 1, null, %L)', :'casa', :'prep',
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 0), jsonb_build_object('corte_id', :'bife', 'quantidade', 0))), '23514', 'pelo menos um');
select pg_temp.recusa('zero lotes', :'nutri', format('select registrar_lote_preparo(%L, %L, 0, null, %L)', :'casa', :'prep', '[]'), '23514', 'quantos lotes');
select pg_temp.recusa('açougue não registra lote', :'acougue', format('select registrar_lote_preparo(%L, %L, 1, null, %L)', :'casa', :'prep', '[]'), '42501');
select pg_temp.recusa('saída de lote não se cancela sozinha', :'nutri',
  format('select cancelar_saida_porcionados(%L, %L)', (select id from saidas_porcoes where lote_preparo_id = :'lote' limit 1), 'engano'), '23514', 'cancele o lote');
select pg_temp.recusa('cancelar sem motivo', :'nutri', format('select cancelar_lote_preparo(%L, %L)', :'lote', ''), '23514', 'motivo');
select pg_temp.recusa('açougue não cancela lote', :'acougue', format('select cancelar_lote_preparo(%L, %L)', :'lote', 'engano'), '42501');

\echo '== Cancelamento'
set request.jwt.claim.sub = :'nutri';
select cancelar_lote_preparo(:'lote', 'lançado duas vezes');
select pg_temp.ok('o estoque volta', pg_temp.saldo(:'aparas') = :aparas_antes and pg_temp.saldo(:'bife') = :bife_antes);
select pg_temp.ok('o lote cancelado fica no histórico',
  (select cancelada_por = 'Gabriela' and motivo_cancelamento = 'lançado duas vezes' and jsonb_array_length(itens) = 2 from lotes_preparo_lista(:'casa') where id = :'lote'));
select pg_temp.recusa('não cancela duas vezes', :'nutri', format('select cancelar_lote_preparo(%L, %L)', :'lote', 'de novo'), '23514', 'já cancelado');

\echo '== Preparo inativo'
set request.jwt.claim.sub = :'nutri';
select salvar_preparo_porcionados(:'prep', :'casa', 'Massa de croqueta', null, jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 600)), false);
select pg_temp.ok('some da lista de quem registra, fica no cadastro',
  (select count(*) = 0 from preparos_porcionados_lista(:'casa', true) where id = :'prep')
  and (select not ativo and jsonb_array_length(itens) = 1 from preparos_porcionados_lista(:'casa') where id = :'prep'));
select pg_temp.recusa('inativo não recebe lote', :'nutri', format('select registrar_lote_preparo(%L, %L, 1, null, %L)', :'casa', :'prep',
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 500))), '23514', 'inativo');

\echo '== Quem não tem acesso à casa é barrado (correção da 0037 e 0038)'
\set estranho '00000000-0000-0000-0000-0000000ffff1'
select pg_temp.ok('sem papel na casa', (select papel_em(:'casa') is null from (select set_config('request.jwt.claim.sub', :'estranho', false)) x));
select pg_temp.recusa('estranho não cria corte', :'estranho', format('select salvar_corte(null, %L, 200, null, %L, true, %L)', 'Corte invasor', :'casa', 'porcao'), '42501');
select pg_temp.recusa('estranho não cria prato', :'estranho', format('select salvar_prato_porcionados(null, %L, %L, false, %L)', :'casa', 'Prato invasor',
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 1))), '42501');
select pg_temp.recusa('estranho não muda o início da baixa', :'estranho', format('select definir_inicio_baixa_porcionados(%L, %L)', :'casa', :'hoje'), '42501');
select pg_temp.recusa('estranho não cancela saída', :'estranho',
  format('select cancelar_saida_porcionados(%L, %L)', (select id from saidas_porcoes where motivo = 'perda' and cancelada_em is null limit 1), 'invasão'), '42501');
select pg_temp.recusa('estranho não cancela lote', :'estranho', format('select cancelar_lote_preparo(%L, %L)', :'lote', 'invasão'), '42501');

-- uma receita ativa para as telas
set request.jwt.claim.sub = :'nutri';
select salvar_preparo_porcionados(:'prep', :'casa', 'Massa de croqueta', 5000,
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas', 'quantidade', 500), jsonb_build_object('corte_id', :'bife', 'quantidade', 3)), true);

\echo '== LOTES DE PREPARO OK'
