-- Esconder ficha em uma casa só (migração 0053). Rodar no aceite, depois do 110.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

\echo '== Ficha escondida em uma casa'
begin;
insert into insumos (codigo, nome, dimensao) values ('T133-INS', 'Insumo teste 133', 'massa');
insert into historico_precos (insumo_id, estabelecimento_id, data_compra, quantidade, unidade, valor_total, fonte, status)
select i.id, e.id, d.dia, 1, 'kg', d.valor, 'manual', 'validado'
  from insumos i, (values ('00000000-0000-0000-0000-0000000000e1'::uuid), ('00000000-0000-0000-0000-0000000000e2')) e(id),
       (values (current_date - 3, 10), (current_date, 12)) d(dia, valor) where i.codigo = 'T133-INS';
insert into receitas (codigo, nome, tipo, dimensao_saida) values ('T133-FT', 'Ficha teste 133', 'final', 'contagem');
insert into versoes_receita (receita_id, numero, rendimento_quantidade, rendimento_unidade)
select id, 1, 1, 'un' from receitas where codigo = 'T133-FT';
insert into componentes_receita (versao_id, ordem, insumo_id, quantidade, unidade)
select v.id, 1, i.id, 100, 'g' from versoes_receita v join receitas r on r.id = v.receita_id and r.codigo = 'T133-FT', insumos i where i.codigo = 'T133-INS';
select set_config('app.aprovando', 'sim', true);
update versoes_receita set status = 'aprovada', aprovado_em = now(), vigente_desde = now()
 where receita_id = (select id from receitas where codigo = 'T133-FT');
select set_config('app.aprovando', '', true);

create function pg_temp.f() returns uuid language sql as $$ select id from receitas where codigo = 'T133-FT' $$;
create function pg_temp.na_lista(p uuid) returns boolean language sql as $$ select exists (select 1 from variacao_fichas(p) where receita_id = pg_temp.f()) $$;
create function pg_temp.no_impacto(p uuid) returns boolean language sql as $$
  select exists (select 1 from impacto_insumo_fichas((select id from insumos where codigo = 'T133-INS'), p) where receita_id = pg_temp.f()) $$;

select pg_temp.ok('antes: as duas casas veem', pg_temp.na_lista('00000000-0000-0000-0000-0000000000e1') and pg_temp.na_lista('00000000-0000-0000-0000-0000000000e2'));
select ocultar_ficha(pg_temp.f(), '00000000-0000-0000-0000-0000000000e2');
select ocultar_ficha(pg_temp.f(), '00000000-0000-0000-0000-0000000000e2');
select pg_temp.ok('escondida em uma casa: some da variação e do impacto dela',
  not pg_temp.na_lista('00000000-0000-0000-0000-0000000000e2') and not pg_temp.no_impacto('00000000-0000-0000-0000-0000000000e2'));
select pg_temp.ok('a outra casa não muda',
  pg_temp.na_lista('00000000-0000-0000-0000-0000000000e1') and pg_temp.no_impacto('00000000-0000-0000-0000-0000000000e1'));
select pg_temp.ok('a ficha continua ativa', (select ativo from receitas where id = pg_temp.f()));
select ocultar_ficha(pg_temp.f(), '00000000-0000-0000-0000-0000000000e2', false);
select pg_temp.ok('mostrar de novo', pg_temp.na_lista('00000000-0000-0000-0000-0000000000e2'));

-- cardápio
select ocultar_ficha(pg_temp.f(), '00000000-0000-0000-0000-0000000000e2');
with c as (insert into cardapios (estabelecimento_id, nome) values ('00000000-0000-0000-0000-0000000000e2', 'Cardápio teste 133') returning id)
insert into itens_cardapio (cardapio_id, receita_id) select id, pg_temp.f() from c;
select pg_temp.ok('voltou ao cardápio: reaparece sozinha', not exists (select 1 from fichas_ocultas where receita_id = pg_temp.f()));
do $$ begin
  begin
    perform ocultar_ficha(pg_temp.f(), '00000000-0000-0000-0000-0000000000e2');
  exception when check_violation then raise notice 'OK  ficha no cardápio não pode ser escondida'; return; end;
  raise exception 'FALHOU: escondeu ficha que está no cardápio';
end $$;

-- quem não é gestor não esconde, nem escreve direto na tabela
insert into auth.users (id) select '00000000-0000-0000-0000-000000000133' where not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-000000000133');
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000133', true);
  begin
    perform ocultar_ficha(pg_temp.f(), '00000000-0000-0000-0000-0000000000e1');
    raise exception 'FALHOU: usuário sem papel escondeu a ficha';
  exception when insufficient_privilege then raise notice 'OK  sem ser gestor, não esconde'; end;
  begin
    set local role authenticated;
    insert into fichas_ocultas (receita_id, estabelecimento_id) values (gen_random_uuid(), '00000000-0000-0000-0000-0000000000e1');
    raise exception 'FALHOU: gravou direto na tabela';
  exception when insufficient_privilege then raise notice 'OK  tabela só é escrita pela função'; end;
end $$;
rollback;
\echo '== FICHAS OCULTAS OK'
