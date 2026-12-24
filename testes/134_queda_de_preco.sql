-- Queda grande de preço vai para conferência (migração 0054). Rodar no aceite, depois do 104.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

\echo '== Queda de preço'
begin;
insert into insumos (id, codigo, nome, dimensao) values ('00000000-0000-0000-0000-000000013401', 'T134-GIN', 'Gin teste 134', 'volume');
create function pg_temp.compra(p_doc text, p_qtd numeric, p_valor numeric, p_dias int) returns text language plpgsql as $$
declare v text; begin
  insert into historico_precos (insumo_id, estabelecimento_id, data_compra, quantidade, unidade, valor_total, documento_ref, status)
  values ('00000000-0000-0000-0000-000000013401', '00000000-0000-0000-0000-0000000000e1', current_date - p_dias, p_qtd, 'l', p_valor, p_doc, 'validado')
  returning status::text into v;
  return v;
end $$;
create function pg_temp.custo() returns numeric language plpgsql as $$ begin
  return round(calc.custo_insumo('00000000-0000-0000-0000-000000013401', '00000000-0000-0000-0000-0000000000e1') * 1000, 2);
end $$;

select pg_temp.ok('primeira compra: R$ 100/L validada', pg_temp.compra('A', 1, 100, 9) = 'validado' and pg_temp.custo() = 100);
select pg_temp.ok('prévia de 12 L por R$ 75 avisa a queda',
  (select vai_conferir and limite_pct = 12 and round(variacao_pct, 2) = -93.75
     from previa_compra('00000000-0000-0000-0000-000000013401', '00000000-0000-0000-0000-0000000000e1', 12, 'l', 75)));
select pg_temp.ok('12 L por R$ 75 fica pendente e o custo não muda', pg_temp.compra('B', 12, 75, 8) = 'pendente' and pg_temp.custo() = 100);
select pg_temp.ok('a conferência guarda a queda e o limite de 12%',
  (select c.status = 'aberta' and c.limite_pct = 12 and round(c.variacao_pct, 2) = -93.75
     from conferencias_preco c join historico_precos h on h.id = c.historico_preco_id where h.documento_ref = 'B'
      and h.insumo_id = '00000000-0000-0000-0000-000000013401'));
select resolver_conferencia((select c.id from conferencias_preco c join historico_precos h on h.id = c.historico_preco_id
  where h.documento_ref = 'B' and h.insumo_id = '00000000-0000-0000-0000-000000013401'), 'corrigir', 'era 0,75 L', 0.75, 'l', 75);
select pg_temp.ok('corrigida para 0,75 L: custo continua R$ 100/L', pg_temp.custo() = 100);
select pg_temp.ok('queda de 12% exatos entra validada', pg_temp.compra('C', 1, 88, 7) = 'validado' and pg_temp.custo() = 88);
select pg_temp.ok('alta acima do limite da casa continua pendente', pg_temp.compra('D', 1, 120, 6) = 'pendente' and pg_temp.custo() = 88);
select pg_temp.ok('queda de 13% fica pendente', pg_temp.compra('D2', 1, 76.56, 6) = 'pendente' and pg_temp.custo() = 88);
select pg_temp.ok('queda pequena entra validada', pg_temp.compra('E', 1, 80, 5) = 'validado' and pg_temp.custo() = 80);
select pg_temp.compra('F', 1, 30, 4);
select resolver_conferencia((select c.id from conferencias_preco c join historico_precos h on h.id = c.historico_preco_id
  where h.documento_ref = 'F' and h.insumo_id = '00000000-0000-0000-0000-000000013401'), 'aprovar', 'promoção');
select pg_temp.ok('queda verdadeira aprovada passa a valer', pg_temp.custo() = 30);
select pg_temp.ok('valor zero (bonificação) não vai para conferência',
  (select not vai_conferir from previa_compra('00000000-0000-0000-0000-000000013401', '00000000-0000-0000-0000-0000000000e1', 1, 'l', 0)));
rollback;
\echo '== QUEDA DE PREÇO OK'
