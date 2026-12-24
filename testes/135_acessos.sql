-- Acessos (migração 0055). Rodar no aceite, depois do 110.
\set ON_ERROR_STOP on
set client_min_messages = notice;
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;
-- roda como um usuário do app (com as regras de acesso) e devolve o texto do resultado ou "ERRO código"
create or replace function pg_temp.como(p_user text, p_sql text) returns text
language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-' || lpad(p_user, 12, '0'), true);
  begin
    set local role authenticated;
    execute p_sql into r;
  exception when others then r := 'ERRO ' || sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  return coalesce(r, '');
end $$;

\echo '== Acessos'
begin;
-- 1351 gestor da casa 1 · 1352 gestor da casa 2 · 1353 gerente da casa 1 · 1354 produção da casa 1
insert into auth.users (id) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1351, 1354) n;
insert into perfis (user_id, nome) select ('00000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid, 'Teste ' || n from generate_series(1351, 1354) n;
select definir_acesso_nivel(('00000000-0000-0000-0000-' || lpad(u, 12, '0'))::uuid, ('00000000-0000-0000-0000-0000000000' || c)::uuid, n)
  from (values ('1351', 'e1', 4), ('1352', 'e2', 4), ('1353', 'e1', 3), ('1354', 'e1', 5)) x(u, c, n);
insert into insumos (codigo, nome, dimensao) values ('T135', 'Insumo teste 135', 'massa');
insert into receitas (codigo, nome, tipo, dimensao_saida, estabelecimento_id) values
  ('T135-G', 'Ficha do grupo 135', 'final', 'contagem', null),
  ('T135-2', 'Ficha da casa 2 135', 'final', 'contagem', '00000000-0000-0000-0000-0000000000e2');
insert into versoes_receita (receita_id, numero, rendimento_quantidade, rendimento_unidade, modo_preparo)
select id, 1, 1, 'un', 'segredo' from receitas where codigo like 'T135-%';
insert into componentes_receita (versao_id, ordem, insumo_id, quantidade, unidade)
select v.id, 1, i.id, 50, 'g' from versoes_receita v join receitas r on r.id = v.receita_id and r.codigo like 'T135-%', insumos i where i.codigo = 'T135';
insert into custos_adicionais_versao (versao_id, descricao, valor)
select v.id, 'extra', 1 from versoes_receita v join receitas r on r.id = v.receita_id and r.codigo like 'T135-%';
select set_config('app.aprovando', 'sim', true);
update versoes_receita set status = 'aprovada', aprovado_em = now(), vigente_desde = now()
 where receita_id in (select id from receitas where codigo like 'T135-%');
select set_config('app.aprovando', '', true);

create temporary table _t on commit drop as select r.codigo, r.id as receita, v.id as versao from receitas r join versoes_receita v on v.receita_id = r.id where r.codigo like 'T135-%';
grant select on _t to authenticated;
create function pg_temp.q(p_tabela text, p_codigo text) returns text language sql as $$
  select format('select count(*) from %s where %s in (select %s from _t where codigo = %L)', p_tabela,
    case when p_tabela = 'versoes_receita' then 'id' else 'versao_id' end, 'versao', p_codigo) $$;

select pg_temp.ok('receita da casa 2: gestor da casa 1 não lê ' || t, pg_temp.como('1351', pg_temp.q(t, 'T135-2')) = '0')
  from unnest(array['versoes_receita', 'componentes_receita', 'custos_adicionais_versao']) t;
select pg_temp.ok('receita da casa 2: gestor da casa 2 lê ' || t, pg_temp.como('1352', pg_temp.q(t, 'T135-2')) = '1')
  from unnest(array['versoes_receita', 'componentes_receita', 'custos_adicionais_versao']) t;
select pg_temp.ok('receita do grupo continua visível para ' || u, pg_temp.como(u, pg_temp.q('componentes_receita', 'T135-G')) = '1')
  from unnest(array['1351', '1352', '1353', '1354']) u;
select pg_temp.ok('produção não lê custos adicionais', pg_temp.como('1354', pg_temp.q('custos_adicionais_versao', 'T135-G')) = '0');
select pg_temp.ok('nova versão da receita de outra casa: recusada',
  pg_temp.como('1351', 'select nova_versao(receita) from _t where codigo = ''T135-2''') like 'ERRO 42501%');
select pg_temp.ok('nova versão da receita da própria casa: aceita',
  pg_temp.como('1352', 'select nova_versao(receita) from _t where codigo = ''T135-2''') not like 'ERRO%');
select pg_temp.ok('gravar rascunho direto na receita de outra casa: recusado',
  pg_temp.como('1351', 'insert into versoes_receita (receita_id, numero, rendimento_quantidade, rendimento_unidade) select receita, 9, 1, ''un'' from _t where codigo = ''T135-2'' returning 1') like 'ERRO 42501%');

select pg_temp.ok('gestor não tira de uso receita do grupo',
  pg_temp.como('1351', 'update receitas set ativo = false where codigo = ''T135-G'' returning 1') like 'ERRO 42501%');
select pg_temp.ok('gestor ainda corrige o nome de receita do grupo',
  pg_temp.como('1351', 'update receitas set nome = ''Ficha do grupo 135 b'' where codigo = ''T135-G'' returning 1') = '1');
select pg_temp.ok('gestor tira de uso a receita da própria casa',
  pg_temp.como('1352', 'update receitas set ativo = false where codigo = ''T135-2'' returning 1') = '1');

-- compras
create function pg_temp.compra(p_status text) returns text language sql as $$
  select format('insert into historico_precos (insumo_id, estabelecimento_id, data_compra, quantidade, unidade, valor_total, status)
    select id, ''00000000-0000-0000-0000-0000000000e1'', current_date, 1, ''kg'', 10, %L from insumos where codigo = ''T135'' returning 1', p_status) $$;
select pg_temp.ok('gerente não lança compra', pg_temp.como('1353', pg_temp.compra('validado')) like 'ERRO 42501%');
select pg_temp.ok('gestor lança compra', pg_temp.como('1351', pg_temp.compra('validado')) = '1');
select pg_temp.ok('gestor de outra casa não lança', pg_temp.como('1352', pg_temp.compra('validado')) like 'ERRO 42501%');
select pg_temp.ok('gerente continua vendo custos', pg_temp.como('1353', 'select pode_ver_custos(''00000000-0000-0000-0000-0000000000e1'')') = 'true');

-- insumos em fichas
select pg_temp.ok('insumos em fichas responde para o gestor',
  pg_temp.como('1351', 'select (select id from insumos where codigo = ''T135'') = any (insumos_em_fichas(''00000000-0000-0000-0000-0000000000e1''))') = 'true');
select pg_temp.ok('insumos em fichas de outra casa: recusado',
  pg_temp.como('1351', 'select insumos_em_fichas(''00000000-0000-0000-0000-0000000000e2'')') like 'ERRO 42501%');

-- senha provisória
select exigir_nova_senha('00000000-0000-0000-0000-000000001354');
select pg_temp.ok('senha provisória marcada', pg_temp.como('1354', 'select trocar_senha from perfis where user_id = auth.uid()') = 'true');
select pg_temp.como('1354', 'select 1 from (select senha_trocada()) x');
select pg_temp.ok('depois da troca, marca some', pg_temp.como('1354', 'select trocar_senha from perfis where user_id = auth.uid()') = 'false');
select pg_temp.ok('só o administrador exige troca', pg_temp.como('1351', 'select exigir_nova_senha(''00000000-0000-0000-0000-000000001354'')') like 'ERRO 42501%');

-- histórico de alterações
insert into estoque_itens (estabelecimento_id, insumo_id, unidade_compra, estoque_minimo, grupo)
select '00000000-0000-0000-0000-0000000000e1', id, 'kg', 5, 'bebidas' from insumos where codigo = 'T135';
update estoque_itens set estoque_minimo = 8 where insumo_id = (select id from insumos where codigo = 'T135');
select pg_temp.ok('mudança de mínimo fica no histórico com o autor', exists (
  select 1 from eventos_auditoria where tabela = 'estoque_itens' and operacao = 'UPDATE'
     and antes ->> 'estoque_minimo' = '5' and depois ->> 'estoque_minimo' = '8' and usuario_id = '00000000-0000-0000-0000-0000000000a1'));
rollback;
\echo '== ACESSOS OK'
