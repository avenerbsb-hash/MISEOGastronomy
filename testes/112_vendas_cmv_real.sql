-- Vendas importadas e CMV real (migração 0033). Rodar no aceite, depois do 111.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

\echo '== Vendas e CMV real'
-- Alma (e1): "Fitzgerald" (item 2a, ficha d5) tem nome igual ao do cardápio → liga sozinho.
-- "PRATO DA CASA" (cód. 900) não tem nome igual → fica sem ligação até o gestor ligar.
-- "AGUA COM GAS" fica sem ficha e depois é marcada para ignorar.
select importar_vendas('00000000-0000-0000-0000-0000000000e1', 'produto_por_dia_teste.xlsx', '[
  {"data_inicio":"2026-11-02","codigo":"44","produto":"FITZGERALD","tipo":"BEBIDAS","modo":"Salão","quantidade":10,"valor":352,"valor_sem_servico":320},
  {"data_inicio":"2026-11-03","codigo":"44","produto":"FITZGERALD","tipo":"BEBIDAS","modo":"Salão","quantidade":5,"valor":176,"valor_sem_servico":160},
  {"data_inicio":"2026-11-02","codigo":"900","produto":"PRATO DA CASA","tipo":"COMIDAS","modo":"Salão","quantidade":4,"valor":88,"valor_sem_servico":80},
  {"data_inicio":"2026-11-02","codigo":"117","produto":"AGUA COM GAS","tipo":"BEBIDAS","modo":"Salão","quantidade":20,"valor":198,"valor_sem_servico":180}
]'::jsonb) as r \gset
select pg_temp.ok('importou 4 linhas', (:'r'::jsonb->>'linhas')::int = 4);
select pg_temp.ok('ligou sozinho o produto de nome igual (Fitzgerald)',
  (select item_id = '00000000-0000-0000-0000-00000000002a' and automatico from vinculos_venda
    where estabelecimento_id = '00000000-0000-0000-0000-0000000000e1' and chave = 'cod:44'));
select pg_temp.ok('produto sem nome igual fica sem ligação',
  not exists (select 1 from vinculos_venda where chave = 'cod:900'));

create temporary table _r as select * from resumo_vendas('00000000-0000-0000-0000-0000000000e1', '2026-11-01', '2026-11-30');
select pg_temp.ok('vendas com serviço somadas', (select vendas = 814 from _r), (select vendas::text from _r));
select pg_temp.ok('vendas sem serviço e serviço separados', (select vendas_sem_servico = 740 and servico = 74 from _r));
select pg_temp.ok('cobertura = só Fitzgerald (480 de 740)', (select cobertura_pct = round(100 * 480 / 740.0, 1) from _r),
  (select cobertura_pct::text from _r));
select pg_temp.ok('CMV real = 15 × custo da semana ÷ 480',
  (select cmv_real_pct = round(100 * 15 * round(calc.custo_unitario_receita('00000000-0000-0000-0000-0000000000d5',
      '00000000-0000-0000-0000-0000000000e1', '2026-11-03 23:59:59'::timestamptz), 6) / 480, 1) from _r),
  (select cmv_real_pct::text from _r));
select pg_temp.ok('CMV teórico do mix ao lado', (select cmv_teorico_mix_pct is not null from _r));
select pg_temp.ok('2 produtos sem ligação somando 260', (select produtos_sem_ligacao = 2 and vendas_sem_ligacao = 260 from _r));

-- gestor liga o prato e ignora a água
select vincular_produto_venda('00000000-0000-0000-0000-0000000000e1', 'cod:900', '00000000-0000-0000-0000-00000000001a');
select vincular_produto_venda('00000000-0000-0000-0000-0000000000e1', 'cod:117', null, true);
create temporary table _p as select * from vendas_por_produto('00000000-0000-0000-0000-0000000000e1', '2026-11-01', '2026-11-30');
select pg_temp.ok('prato ligado tem custo', (select situacao = 'ok' and custo_total > 0 from _p where chave = 'cod:900'));
select pg_temp.ok('água ignorada', (select situacao = 'ignorado' from _p where chave = 'cod:117'));
select pg_temp.ok('preço médio sem serviço', (select preco_medio = 32 from _p where chave = 'cod:44'));
select pg_temp.ok('vendas por dia: 2 dias',
  (select count(*) = 2 from vendas_por_dia('00000000-0000-0000-0000-0000000000e1', '2026-11-01', '2026-11-30')));
do $$ begin
  perform vincular_produto_venda('00000000-0000-0000-0000-0000000000e2', 'cod:44', '00000000-0000-0000-0000-00000000002a');
  raise exception 'FALHOU: ligou item do Alma no Recreio';
exception when check_violation then raise notice 'OK  não liga item de outra casa';
end $$;

-- reimportar o mesmo período substitui (não duplica) e mantém as ligações
select importar_vendas('00000000-0000-0000-0000-0000000000e1', 'reimportado.xlsx', '[
  {"data_inicio":"2026-11-02","codigo":"44","produto":"FITZGERALD","quantidade":12,"valor":422.4,"valor_sem_servico":384},
  {"data_inicio":"2026-11-03","codigo":"900","produto":"PRATO DA CASA","quantidade":1,"valor":22,"valor_sem_servico":20}
]'::jsonb, true);
select pg_temp.ok('reimportação substitui o período',
  (select sum(quantidade) = 13 from vendas_produtos where estabelecimento_id = '00000000-0000-0000-0000-0000000000e1'));
select pg_temp.ok('importação antiga sem linhas some',
  (select count(*) = 1 from importacoes_vendas where estabelecimento_id = '00000000-0000-0000-0000-0000000000e1'));
select pg_temp.ok('ligações continuam', (select count(*) = 3 from vinculos_venda where estabelecimento_id = '00000000-0000-0000-0000-0000000000e1'));

-- planilha de período (sem dia): linha conta pelo fim do período
select importar_vendas('00000000-0000-0000-0000-0000000000e1', 'periodo.xlsx', '[
  {"data_inicio":"2026-10-01","data_fim":"2026-10-31","produto":"Fitzgerald","quantidade":100,"valor":3200}
]'::jsonb);
select pg_temp.ok('linha de período liga pelo nome e entra no mês certo',
  (select situacao = 'ok' and quantidade = 100 from vendas_por_produto('00000000-0000-0000-0000-0000000000e1', '2026-10-01', '2026-10-31')
    where chave = 'nome:FITZGERALD'));

-- Casa Demo não recebe vendas
insert into estabelecimentos (id, nome, cmv_alvo_padrao, regra_arredondamento)
values ('00000000-0000-0000-0000-0000000000e9', 'Casa Demo', 30, 'x90') on conflict do nothing;
do $$ begin
  perform importar_vendas((select id from estabelecimentos where nome = 'Casa Demo' limit 1), 'x', '[{"data_inicio":"2026-11-01","produto":"X","quantidade":1,"valor":1}]');
  raise exception 'FALHOU: Casa Demo recebeu vendas';
exception when check_violation then raise notice 'OK  Casa Demo não recebe vendas';
end $$;

-- data no futuro é recusada
do $$ begin
  perform importar_vendas('00000000-0000-0000-0000-0000000000e1', 'x', jsonb_build_array(jsonb_build_object(
    'data_inicio', (current_date + 10)::text, 'produto', 'X', 'quantidade', 1, 'valor', 1)));
  raise exception 'FALHOU: aceitou venda no futuro';
exception when check_violation then raise notice 'OK  recusa venda no futuro';
end $$;

-- produção (a3) não vê vendas nem importa
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a3';
grant execute on all functions in schema pg_temp to public;  -- desde a 0048 função nova nasce fechada
set role authenticated;
select pg_temp.ok('produção não lê vendas', (select count(*) = 0 from vendas_produtos));
do $$ begin
  perform resumo_vendas('00000000-0000-0000-0000-0000000000e1', '2026-11-01', '2026-11-30');
  raise exception 'FALHOU: produção viu o resumo';
exception when insufficient_privilege then raise notice 'OK  produção não vê o resumo de vendas';
end $$;
do $$ begin
  insert into vendas_produtos (importacao_id, estabelecimento_id, data_inicio, data_fim, chave, produto, quantidade, valor, valor_sem_servico)
  select id, estabelecimento_id, '2026-11-01', '2026-11-01', 'x', 'x', 1, 1, 1 from importacoes_vendas limit 1;
  raise exception 'FALHOU: gravou direto na tabela';
exception when insufficient_privilege then raise notice 'OK  ninguém grava direto na tabela de vendas';
end $$;
reset role;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
\echo '== VENDAS OK'
