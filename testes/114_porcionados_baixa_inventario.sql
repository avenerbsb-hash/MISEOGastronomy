-- Porcionados, fatia 2: baixa pelas vendas, saídas e inventário cego (migração 0038). Rodar depois do 113.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set timezone = 'America/Sao_Paulo';
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

-- b1 açougue e b2 nutrição vêm do 113; b3 volta a ser cozinha; b5 conta o inventário
insert into auth.users values ('00000000-0000-0000-0000-0000000000b5', 'inventario.alma@jf.test');
insert into perfis (user_id, nome) values ('00000000-0000-0000-0000-0000000000b5', 'Contador');
select definir_funcoes('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000e1', array['cozinha']);
select definir_funcoes('00000000-0000-0000-0000-0000000000b5', '00000000-0000-0000-0000-0000000000e1', array['inventario']);
select (calc.hoje_casa() - 1)::text as ontem, calc.hoje_casa()::text as hoje \gset

\echo '== Preparo: cortes, produção conferida e pratos'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select salvar_corte(null, 'Ancho T', 200, null, '00000000-0000-0000-0000-0000000000e1', true) as ancho \gset
select salvar_corte(null, 'Costela T', null, null, '00000000-0000-0000-0000-0000000000e1', true, 'peso') as costela \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', null, null, null, current_date + 3, 0,
  jsonb_build_array(jsonb_build_object('corte_id', :'ancho', 'quantidade', 20),
                    jsonb_build_object('corte_id', :'costela', 'quantidade', 3000))) as prod \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select conferir_producao_porcionados(:'prod',
  (select jsonb_agg(jsonb_build_object('item_id', i.id, 'recebida', i.quantidade_produzida))
     from producao_porcionados_itens i where i.producao_id = :'prod'));
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select salvar_prato_porcionados(null, '00000000-0000-0000-0000-0000000000e1', 'ANCHO TESTE 800G', false,
  jsonb_build_array(jsonb_build_object('corte_id', :'ancho', 'quantidade', 4)));
select salvar_prato_porcionados(null, '00000000-0000-0000-0000-0000000000e1', 'ESCONDIDINHO T', false,
  jsonb_build_array(jsonb_build_object('corte_id', :'costela', 'quantidade', 400))) as escondidinho \gset

create or replace function pg_temp.saldo(p_corte uuid) returns numeric language sql as $$
  select coalesce((select quantidade from estoque_porcoes('00000000-0000-0000-0000-0000000000e1') where corte_id = p_corte), 0)
$$;

\echo '== Baixa pelas vendas'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select importar_vendas('00000000-0000-0000-0000-0000000000e1', 'gibar', jsonb_build_array(
  jsonb_build_object('data_inicio', :'ontem', 'codigo', '501', 'produto', 'Ancho Teste 800g', 'tipo', 'COMIDAS', 'quantidade', 2, 'valor', 400),
  jsonb_build_object('data_inicio', :'ontem', 'codigo', '502', 'produto', 'ESCONDIDINHO T', 'tipo', 'COMIDAS', 'quantidade', 1, 'valor', 60),
  jsonb_build_object('data_inicio', :'ontem', 'codigo', '503', 'produto', 'PICANHA T', 'tipo', 'COMIDAS', 'quantidade', 1, 'valor', 90),
  jsonb_build_object('data_inicio', :'ontem', 'codigo', '504', 'produto', 'AGUA T', 'tipo', 'BEBIDAS', 'quantidade', 5, 'valor', 30)));
select pg_temp.ok('sem data de início, as vendas não baixam', pg_temp.saldo(:'ancho') = 20 and pg_temp.saldo(:'costela') = 3000);
select pg_temp.ok('sem data de início, nada é ligado', not exists (select 1 from vinculos_venda_pratos));

do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform definir_inicio_baixa_porcionados('00000000-0000-0000-0000-0000000000e1', calc.hoje_casa() - 1);
  raise exception 'FALHOU: nutrição definiu o início da baixa';
exception when insufficient_privilege then raise notice 'OK  início da baixa só pelo proprietário';
end $$;
select definir_inicio_baixa_porcionados('00000000-0000-0000-0000-0000000000e1', :'ontem') as ligados \gset
select pg_temp.ok('ao definir o início, liga pelo nome (sem acento e maiúsculas)', :ligados = 2, :'ligados');
select pg_temp.ok('baixa: 2 × Ancho 800g = 8 porções', pg_temp.saldo(:'ancho') = 12, pg_temp.saldo(:'ancho')::text);
select pg_temp.ok('baixa a peso: 400 g de costela', pg_temp.saldo(:'costela') = 2600, pg_temp.saldo(:'costela')::text);

-- prato novo com nome igual a produto já vendido: liga sozinho
select salvar_corte(null, 'Picanha T', 200, null, '00000000-0000-0000-0000-0000000000e1', true) as picanha \gset
select salvar_prato_porcionados(null, '00000000-0000-0000-0000-0000000000e1', 'PICANHA T', false,
  jsonb_build_array(jsonb_build_object('corte_id', :'picanha', 'quantidade', 1))) as prato_picanha \gset
select pg_temp.ok('prato novo liga ao produto já vendido', (select prato_id = :'prato_picanha' and automatico
  from vinculos_venda_pratos where estabelecimento_id = '00000000-0000-0000-0000-0000000000e1' and chave = 'cod:503'));
select pg_temp.ok('sem produção, a venda deixa o saldo negativo à vista', pg_temp.saldo(:'picanha') = -1);

select pg_temp.ok('situação: 1 produto sem ligação (água)',
  (select produtos_sem_ligacao = 1 and baixa_desde = :'ontem'::date and vendas_ate = :'ontem'::date
     from porcionados_situacao('00000000-0000-0000-0000-0000000000e1')));
select vincular_venda_prato('00000000-0000-0000-0000-0000000000e1', 'cod:504', null, true);
select pg_temp.ok('marcar "sem proteína" tira da lista de pendentes',
  (select produtos_sem_ligacao = 0 from porcionados_situacao('00000000-0000-0000-0000-0000000000e1')));
select pg_temp.ok('lista de produtos traz quantidade e prato',
  (select quantidade = 2 and prato = 'ANCHO TESTE 800G' from produtos_venda_porcionados('00000000-0000-0000-0000-0000000000e1') where chave = 'cod:501'));

-- desligar e religar refaz a baixa
select vincular_venda_prato('00000000-0000-0000-0000-0000000000e1', 'cod:502', null, false);
select pg_temp.ok('desligar o produto devolve a baixa', pg_temp.saldo(:'costela') = 3000);
select vincular_venda_prato('00000000-0000-0000-0000-0000000000e1', 'cod:502', :'escondidinho', false);
select pg_temp.ok('religar volta a baixar', pg_temp.saldo(:'costela') = 2600);
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform vincular_venda_prato('00000000-0000-0000-0000-0000000000e1', 'cod:504', null, false);
  raise exception 'FALHOU: nutrição alterou ligação';
exception when insufficient_privilege then raise notice 'OK  ligações só pelo proprietário';
end $$;

-- reimportar o dia substitui (não duplica a baixa)
select importar_vendas('00000000-0000-0000-0000-0000000000e1', 'gibar', jsonb_build_array(
  jsonb_build_object('data_inicio', :'ontem', 'codigo', '501', 'produto', 'ANCHO TESTE 800G', 'tipo', 'COMIDAS', 'quantidade', 3, 'valor', 600),
  jsonb_build_object('data_inicio', :'ontem', 'codigo', '502', 'produto', 'ESCONDIDINHO T', 'tipo', 'COMIDAS', 'quantidade', 1, 'valor', 60),
  jsonb_build_object('data_inicio', :'ontem', 'codigo', '504', 'produto', 'AGUA T', 'tipo', 'BEBIDAS', 'quantidade', 5, 'valor', 30)));
select pg_temp.ok('reimportar o dia refaz a baixa (3 × 4 = 12)', pg_temp.saldo(:'ancho') = 8, pg_temp.saldo(:'ancho')::text);
select pg_temp.ok('produto que sumiu da venda deixa de baixar', pg_temp.saldo(:'picanha') = 0);

\echo '== Saídas extraordinárias (0044: só a nutrição; a cozinha não registra)'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select registrar_saida_porcionados('00000000-0000-0000-0000-0000000000e1', :'ancho', 1, 'perda', 'Caiu no chão no serviço') as saida \gset
select pg_temp.ok('saída da nutrição baixa o estoque', pg_temp.saldo(:'ancho') = 7);
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b3', true);
  perform registrar_saida_porcionados('00000000-0000-0000-0000-0000000000e1', (select id from cortes_porcionados where nome = 'Ancho T'), 1, 'perda', 'teste');
  raise exception 'FALHOU: cozinha registrou saída';
exception when insufficient_privilege then raise notice 'OK  cozinha não registra saída (as vendas baixam sozinhas)';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_saida_porcionados('00000000-0000-0000-0000-0000000000e1', (select id from cortes_porcionados where nome = 'Ancho T'), 1, 'perda', 'teste');
  raise exception 'FALHOU: açougue registrou saída';
exception when insufficient_privilege then raise notice 'OK  açougue não registra saída';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform registrar_saida_porcionados('00000000-0000-0000-0000-0000000000e1', (select id from cortes_porcionados where nome = 'Ancho T'), 0.5, 'perda', 'meia porção');
  raise exception 'FALHOU: meia porção aceita';
exception when check_violation then raise notice 'OK  saída de porção é inteira';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform registrar_saida_porcionados('00000000-0000-0000-0000-0000000000e1', (select id from cortes_porcionados where nome = 'Ancho T'), 1, 'cortesia', '');
  raise exception 'FALHOU: saída sem justificativa';
exception when check_violation then raise notice 'OK  saída exige justificativa';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b3', true);
  perform cancelar_saida_porcionados((select id from saidas_porcoes order by registrado_em desc limit 1), 'engano');
  raise exception 'FALHOU: cozinha cancelou saída';
exception when insufficient_privilege then raise notice 'OK  cancelar só nutrição ou proprietário';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select cancelar_saida_porcionados(:'saida', 'Porção achada na câmara');
select pg_temp.ok('saída cancelada volta ao saldo e fica registrada', pg_temp.saldo(:'ancho') = 8
  and (select cancelada_por = '00000000-0000-0000-0000-0000000000b2' from saidas_porcoes where id = :'saida'));
select pg_temp.ok('lista de saídas mostra quem registrou e quem cancelou',
  (select registrado_por = 'Gabriela' and cancelada_por = 'Gabriela' and motivo_cancelamento is not null
     from saidas_porcionados_lista('00000000-0000-0000-0000-0000000000e1') where id = :'saida'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform cancelar_saida_porcionados((select id from saidas_porcoes order by registrado_em desc limit 1), 'de novo');
  raise exception 'FALHOU: cancelou duas vezes';
exception when check_violation then raise notice 'OK  não cancela duas vezes';
end $$;

\echo '== Lotes: consumo do que vence primeiro'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', null, null, null, current_date + 6, 0,
  jsonb_build_array(jsonb_build_object('corte_id', :'ancho', 'quantidade', 5))) as prod2 \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select conferir_producao_porcionados(:'prod2',
  (select jsonb_agg(jsonb_build_object('item_id', i.id, 'recebida', i.quantidade_produzida))
     from producao_porcionados_itens i where i.producao_id = :'prod2'));
select pg_temp.ok('saldo 13 em dois lotes: 8 do mais antigo e 5 do novo',
  pg_temp.saldo(:'ancho') = 13
  and (select array_agg(quantidade::int order by validade) = '{8,5}' from lotes_porcoes_saldo('00000000-0000-0000-0000-0000000000e1') where corte_id = :'ancho'));

\echo '== Inventário cego'
-- b5 conta: tudo igual ao esperado, menos o Ancho (12 em vez de 13)
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b5';
select count(*) as n_cortes from cortes_para_inventario('00000000-0000-0000-0000-0000000000e1') \gset
select pg_temp.ok('lista para contar só tem nome e controle', :n_cortes >= 3, :'n_cortes');
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b5', true);
  perform estoque_porcoes('00000000-0000-0000-0000-0000000000e1');
  raise exception 'FALHOU: contador viu o estoque';
exception when insufficient_privilege then raise notice 'OK  quem conta não vê o saldo';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b5', true);
  perform registrar_inventario_porcionados('00000000-0000-0000-0000-0000000000e1', calc.hoje_casa() - 1,
    jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Ancho T'), 'quantidade', 12)));
  raise exception 'FALHOU: contagem incompleta aceita';
exception when check_violation then raise notice 'OK  contagem exige todos os cortes';
end $$;
select registrar_inventario_porcionados('00000000-0000-0000-0000-0000000000e1', :'ontem',
  (select jsonb_agg(jsonb_build_object('corte_id', c.corte_id,
          'quantidade', case when c.corte_id = :'ancho' then 12 else greatest(coalesce(s.saldo, 0), 0) end))
     from cortes_para_inventario('00000000-0000-0000-0000-0000000000e1') c
     left join calc.saldo_porcoes('00000000-0000-0000-0000-0000000000e1', now(), :'ontem') s on s.corte_id = c.corte_id),
  'Contagem da manhã') as inv \gset
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b5', true);
  perform inventario_porcionados_resultado((select id from inventarios_porcoes order by contado_em desc limit 1));
  raise exception 'FALHOU: contador viu o resultado';
exception when insufficient_privilege then raise notice 'OK  quem conta não vê o resultado';
end $$;
select pg_temp.ok('contador vê a própria contagem, sem divergência',
  (select contador = 'Contador' and divergencias is null from inventarios_porcionados_lista('00000000-0000-0000-0000-0000000000e1') where id = :'inv'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform registrar_inventario_porcionados('00000000-0000-0000-0000-0000000000e1', calc.hoje_casa() - 1, '[]');
  raise exception 'FALHOU: nutrição contou';
exception when insufficient_privilege then raise notice 'OK  contagem só pela função inventário';
end $$;
do $$ begin
  update inventario_porcoes_itens set quantidade = 13;
  raise exception 'FALHOU: contagem alterada';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if;
  raise notice 'OK  contagem não muda depois de enviada';
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select pg_temp.ok('nutrição vê 1 divergência', (select divergencias = 1 and vendas_chegaram
  from inventarios_porcionados_lista('00000000-0000-0000-0000-0000000000e1') where id = :'inv'));
select pg_temp.ok('resultado: Ancho contado 12, esperado 13, diferença −1',
  (select contado = 12 and esperado = 13 and diferenca = -1 and vendas = 12 and entradas = 25
     from inventario_porcionados_resultado(:'inv') where corte_id = :'ancho'));
select pg_temp.ok('os outros cortes batem', (select count(*) = 1 from inventario_porcionados_resultado(:'inv') where diferenca <> 0));

-- contagem que considera vendas de hoje (ainda não chegaram): resultado espera
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b5';
select registrar_inventario_porcionados('00000000-0000-0000-0000-0000000000e1', :'hoje',
  (select jsonb_agg(jsonb_build_object('corte_id', c.corte_id, 'quantidade', 0))
     from cortes_para_inventario('00000000-0000-0000-0000-0000000000e1') c)) as inv2 \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select pg_temp.ok('sem as vendas do dia, a lista não compara', (select not vendas_chegaram and divergencias is null
  from inventarios_porcionados_lista('00000000-0000-0000-0000-0000000000e1') where id = :'inv2'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform inventario_porcionados_resultado((select id from inventarios_porcoes order by contado_em desc limit 1));
  raise exception 'FALHOU: resultado sem as vendas do dia';
exception when check_violation then raise notice 'OK  resultado espera as vendas do Gibar';
end $$;

\echo '== Quem vê o quê'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b3';
grant execute on all functions in schema pg_temp to public;  -- desde a 0048 função nova nasce fechada
set role authenticated;
select (select count(*) from saidas_porcoes) as co_saidas, (select count(*) from vinculos_venda_pratos) as co_vinc,
       (select count(*) from inventarios_porcoes) as co_inv \gset
reset role;
select pg_temp.ok('cozinha não vê saídas, ligações nem inventários', :co_saidas = 0 and :co_vinc = 0 and :co_inv = 0);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b5';
set role authenticated;
select (select count(*) from inventarios_porcoes) as ct_inv, (select count(*) from saidas_porcoes) as ct_saidas,
       (select count(*) from inventario_porcoes_itens) as ct_itens \gset
reset role;
select pg_temp.ok('contador vê só as próprias contagens', :ct_inv = 2 and :ct_saidas = 0 and :ct_itens > 0);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
set role authenticated;
select (select count(*) from saidas_porcoes) + (select count(*) from inventarios_porcoes) + (select count(*) from vinculos_venda_pratos) as ac_tudo \gset
reset role;
select pg_temp.ok('açougue não vê saídas, inventários nem ligações', :ac_tudo = 0);

\echo '== PORCIONADOS BAIXA OK'
