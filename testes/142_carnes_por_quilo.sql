-- Carnes por produto e por quilo, sem código de caixa (0062). Usa os dados do 116 e do 117.
\set ON_ERROR_STOP on
set client_min_messages = notice;
create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
create or replace function pg_temp.saldo() returns numeric language sql as $$
  select saldo_g from saldo_proteinas('00000000-0000-0000-0000-0000000000e1') where insumo_id = '00000000-0000-0000-0000-0000000000c1' $$;
create or replace function pg_temp.mov(p_tipo text, p_peso numeric, p_obs text default null) returns uuid language sql as $$
  select registrar_movimento_proteina('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c1', p_tipo, p_peso, p_obs) $$;
create or replace function pg_temp.erro(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'passou'; exception when others then return sqlerrm; end $$;

\echo '== Carnes por quilo'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b7';
select pg_temp.mov('contagem', 10000);
select pg_temp.ok('a contagem define o saldo', pg_temp.saldo() = 10000, pg_temp.saldo()::text);

-- 6 caixas = um lançamento de 120 kg, sem lote digitado; o recusado não entra
select registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 62', 'fornecedor', 'F', 'caixas',
  (select jsonb_agg(jsonb_build_object('insumo_id', '00000000-0000-0000-0000-0000000000c1', 'validade_fabricante', (current_date + 60)::text,
     'peso_bruto_g', p, 'papelao_g', 0, 'conservacao', 'congelado', 'temperatura_c', -18, 'decisao', d, 'observacao', 'teste'))
   from (values (120000, 'aceita'), (9000, 'recusada')) t(p, d))));
select pg_temp.ok('entrada em quilos, sem lote; recusado não soma', pg_temp.saldo() = 130000, pg_temp.saldo()::text);

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
create or replace function pg_temp.ben() returns uuid language sql as $$
  select registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', jsonb_build_object(
    'insumo_id', '00000000-0000-0000-0000-0000000000c1', 'peso_retirada_g', 20000, 'plastico_g', 0, 'liquido_g', 0,
    'validade', (current_date + 3)::text, 'pecas', jsonb_build_array(jsonb_build_object('peso_g', 20000, 'limpeza_g', 4000, 'cortes',
      jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Bife de filé'), 'quantidade', 80)))))) $$;
select pg_temp.ben() as b1 \gset
select pg_temp.ben() as b2 \gset
select pg_temp.ok('açougue retira várias vezes, sem código', (select count(*) = 2 from producoes_porcionados where id in (:'b1', :'b2') and codigo_caixa is null and caixa_id is null));
select pg_temp.ok('açougue vê o saldo descontado', pg_temp.saldo() = 90000, pg_temp.saldo()::text);
select pg_temp.ok('açougue não registra saída', pg_temp.erro($q$select pg_temp.mov('funcionarios', 1000)$q$) like 'Só o estoque%');

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b7';
select pg_temp.mov('funcionarios', 5000), pg_temp.mov('transferencia', 15000, 'Alma');
select pg_temp.ok('saídas descontam', pg_temp.saldo() = 70000, pg_temp.saldo()::text);
select pg_temp.ok('transferência pede o destino', pg_temp.erro($q$select pg_temp.mov('transferencia', 1)$q$) = 'Informe para onde foi');
select pg_temp.ok('perda pede explicação', pg_temp.erro($q$select pg_temp.mov('perda', 1)$q$) = 'Explique a perda');
select pg_temp.ok('saída zero não passa', pg_temp.erro($q$select pg_temp.mov('funcionarios', 0)$q$) = 'Informe o peso em kg');
select pg_temp.ok('movimento não se altera', pg_temp.erro('update movimentos_proteina set peso_g = 1') <> 'passou');
select pg_temp.mov('contagem', 68500);
select pg_temp.ok('nova contagem recomeça a conta', pg_temp.saldo() = 68500, pg_temp.saldo()::text);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ff';
select pg_temp.ok('quem não é da casa não vê nada', (select count(*) = 0 from saldo_proteinas('00000000-0000-0000-0000-0000000000e1')));
set request.jwt.claim.sub = '';
\echo '== CARNES POR QUILO OK'
