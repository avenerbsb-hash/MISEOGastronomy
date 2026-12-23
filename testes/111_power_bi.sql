-- Ligação com o Power BI (migração 0032). Rodar no aceite, depois do 110.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

\echo '== Power BI'
-- referência: o painel do app (como admin), para conferir que o BI dá o mesmo custo
create temporary table _painel as
select e.id as casa_id, p.item_id, p.custo_porcao, p.preco_publicado
  from estabelecimentos e cross join lateral public.painel_cmv(e.id) p;
create temporary table _resultado (teste text, valor boolean);
grant all on _resultado to powerbi_leitura;
grant select on _painel to powerbi_leitura;

grant execute on all functions in schema pg_temp to public;  -- desde a 0048 função nova nasce fechada
set role powerbi_leitura;
insert into _resultado
select 'lê todas as tabelas do bi',
       (select count(*) from bi.casas) > 0 and (select count(*) from bi.insumos) > 0
   and (select count(*) >= 0 from bi.fornecedores) and (select count(*) > 0 from bi.fichas)
   and (select count(*) > 0 from bi.compras) and (select count(*) >= 0 from bi.compras_mensais)
   and (select count(*) > 0 from bi.cardapio_cmv) and (select count(*) >= 0 from bi.precos_venda)
   and (select count(*) >= 0 from bi.contagens_estoque);
insert into _resultado
select 'custo e preço iguais aos do app',
       not exists (select 1 from _painel p join bi.cardapio_cmv b using (item_id)
                    where round(b.custo_porcao, 2) is distinct from p.custo_porcao  -- o painel mostra 2 casas
                       or b.preco is distinct from p.preco_publicado)
   and (select count(*) from _painel) = (select count(*) from bi.cardapio_cmv);
reset role;

-- esta conferência precisa ler historico_precos, então é feita fora do papel
insert into _resultado
select 'compras estornadas ficam de fora',
       (select count(*) from bi.compras) = (select count(*) from historico_precos where status = 'validado')
   and exists (select 1 from historico_precos where status <> 'validado');

select pg_temp.ok(teste, valor) from _resultado;

-- não vê as tabelas do app nem altera nada
set role powerbi_leitura;
do $$ begin
  begin perform 1 from public.insumos limit 1; raise exception 'FALHOU: leu tabela do app';
  exception when insufficient_privilege then raise notice 'OK  não lê as tabelas do app'; end;
  begin perform 1 from public.perfis limit 1; raise exception 'FALHOU: leu perfis';
  exception when insufficient_privilege then raise notice 'OK  não lê usuários'; end;
  begin update bi.casas set casa = casa; raise exception 'FALHOU: alterou o bi';
  exception when insufficient_privilege then raise notice 'OK  não altera nada'; end;
  begin perform calc.custo_insumo(null, null); raise exception 'FALHOU: chamou função interna';
  exception when insufficient_privilege then raise notice 'OK  não chama as outras funções internas'; end;
end $$;
reset role;

-- Fichas técnicas completas (migração 0036)
create temporary table _fichas (teste text, valor boolean);
grant all on _fichas to powerbi_leitura;
set role powerbi_leitura;
insert into _fichas
select 'lê fichas técnicas, itens e custos',
       (select count(*) > 0 from bi.fichas_tecnicas) and (select count(*) > 0 from bi.ficha_itens)
   and (select count(*) > 0 from bi.ficha_custos);
reset role;
insert into _fichas
select 'uma linha por ficha com versão aprovada',
       (select count(*) from bi.fichas_tecnicas)
     = (select count(*) from versoes_receita where status = 'aprovada');
insert into _fichas
select 'itens são os da versão aprovada',
       (select count(*) from bi.ficha_itens)
     = (select count(*) from componentes_receita c join versoes_receita v on v.id = c.versao_id where v.status = 'aprovada');
insert into _fichas
select 'custo por casa igual ao do app',
       not exists (select 1 from bi.ficha_custos b
                    where b.custo_unitario is distinct from round(calc.custo_unitario_receita(b.receita_id, b.casa_id), 6));
select pg_temp.ok(teste, valor) from _fichas;

select pg_temp.ok('usuário nasce sem login', not rolcanlogin) from pg_roles where rolname = 'powerbi_leitura';
\echo '== POWER BI OK'
