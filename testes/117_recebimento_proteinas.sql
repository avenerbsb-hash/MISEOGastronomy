-- Recebimento de proteínas pelo estoque (migrações 0041, 0042 e 0043). Rodar depois do 116.
\set ON_ERROR_STOP on
set client_min_messages = notice;

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

-- b7: estoquista (nível 2) da casa e1
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
insert into auth.users values ('00000000-0000-0000-0000-0000000000b7', 'estoque.alma@jf.test');
insert into perfis (user_id, nome) values ('00000000-0000-0000-0000-0000000000b7', 'Estoquista');
select definir_acesso_nivel('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-0000000000e1', 2);

-- categorias (0043): Contrafilé em Proteínas e laticínios › Bovino; açúcar e queijo não são proteína
insert into categorias (id, nome, escopo) values ('00000000-0000-0000-0000-00000000c0a0', 'Proteínas e laticínios', 'insumo');
insert into categorias (id, nome, escopo, pai_id) values
  ('00000000-0000-0000-0000-00000000c0a1', 'Bovino', 'insumo', '00000000-0000-0000-0000-00000000c0a0'),
  ('00000000-0000-0000-0000-00000000c0a2', 'Laticínios', 'insumo', '00000000-0000-0000-0000-00000000c0a0'),
  ('00000000-0000-0000-0000-00000000c0a3', 'Proteínas vegetais (tofu, PTS)', 'insumo', '00000000-0000-0000-0000-00000000c0a0');
update insumos set categoria_id = '00000000-0000-0000-0000-00000000c0a1' where id = '00000000-0000-0000-0000-0000000000c1';
update insumos set categoria_id = '00000000-0000-0000-0000-00000000c0a2' where id = '00000000-0000-0000-0000-0000000000c3';
update insumos set categoria_id = '00000000-0000-0000-0000-00000000c0a3' where id = '00000000-0000-0000-0000-0000000000c4';

create or replace function pg_temp.caixa(p_bruto numeric, p_papelao numeric, p_cons text, p_temp numeric, p_dec text,
                                         p_obs text default null, p_validade date default current_date + 60) returns jsonb
language sql as $$
  select jsonb_build_object('insumo_id', '00000000-0000-0000-0000-0000000000c1', 'lote_fabricante', 'L-778',
           'validade_fabricante', p_validade::text, 'peso_bruto_g', p_bruto, 'papelao_g', p_papelao,
           'conservacao', p_cons, 'temperatura_c', p_temp, 'decisao', p_dec, 'observacao', p_obs)
$$;

\echo '== Recebimento'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b7';
select registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object(
  'nota', 'NF 1285', 'fornecedor', 'Frigorífico Teste', 'caixas', jsonb_build_array(
    pg_temp.caixa(20500, 500, 'congelado', -18, 'aceita'),
    pg_temp.caixa(18300, 450, 'resfriado', 9, 'ressalva', 'chegou a 9 °C; usar primeiro'),
    pg_temp.caixa(19000, 500, 'congelado', -5, 'recusada', 'descongelada, devolvida ao motorista')))) as rec \gset
select (:'rec'::jsonb->>'id') as rec_id, (:'rec'::jsonb->>'numero') as rec_num \gset
select pg_temp.ok('códigos das caixas: R<número>-<caixa>',
  (:'rec'::jsonb->'codigos') = jsonb_build_array('R' || :'rec_num' || '-1', 'R' || :'rec_num' || '-2', 'R' || :'rec_num' || '-3'));
select pg_temp.ok('peso líquido = mercadoria − papelão',
  (select peso_liquido_g = 20000 from caixas_recebidas where recebimento_id = :'rec_id' and numero = 1));
select pg_temp.ok('relatório mostra a temperatura fora do limite',
  (select (j->'caixas'->1->>'temperatura_fora')::boolean and not (j->'caixas'->0->>'temperatura_fora')::boolean
     from (select recebimento_proteina(:'rec_id') j) x));

\echo '== Regras'
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 1', 'fornecedor', 'Frigorífico Teste',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'resfriado', 10, 'aceita'))));
  raise exception 'FALHOU: aceitou resfriado a 10 °C';
exception when check_violation then raise notice 'OK  temperatura fora do limite não é aceita sem ressalva';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 1', 'fornecedor', 'Frigorífico Teste',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'ressalva'))));
  raise exception 'FALHOU: ressalva sem explicação';
exception when check_violation then raise notice 'OK  ressalva exige explicação';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 1', 'fornecedor', 'Frigorífico Teste',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'aceita', null, current_date - 1))));
  raise exception 'FALHOU: aceitou produto vencido';
exception when check_violation then raise notice 'OK  produto vencido só pode ser recusado';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 1', 'fornecedor', 'Frigorífico Teste',
    'caixas', jsonb_build_array(pg_temp.caixa(500, 600, 'congelado', -18, 'aceita'))));
  raise exception 'FALHOU: papelão mais pesado que a mercadoria';
exception when check_violation then raise notice 'OK  papelão não pesa mais que a mercadoria';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', ' ', 'fornecedor', 'Frigorífico Teste',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'aceita'))));
  raise exception 'FALHOU: sem número da nota';
exception when check_violation then raise notice 'OK  número da nota obrigatório';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 1', 'fornecedor', 'Frigorífico Teste',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'aceita'))));
  raise exception 'FALHOU: açougue registrou recebimento';
exception when insufficient_privilege then raise notice 'OK  só o estoque, a gerência ou o proprietário recebem';
end $$;
do $$ begin
  update caixas_recebidas set peso_bruto_g = 1 where numero = 1;
  raise exception 'FALHOU: alterou caixa recebida';
exception when others then
  if sqlerrm like 'FALHOU%' then raise; end if;
  raise notice 'OK  recebimento não se altera';
end $$;

\echo '== Quem vê'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b3';
grant execute on all functions in schema pg_temp to public;  -- desde a 0048 função nova nasce fechada
set role authenticated;
select count(*) as cx_cozinha from caixas_recebidas \gset
reset role;
select pg_temp.ok('cozinha não vê os recebimentos', :cx_cozinha = 0);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
set role authenticated;
select count(*) as cx_nutricao from caixas_recebidas where recebimento_id = :'rec_id' \gset
reset role;
select pg_temp.ok('nutrição vê os recebimentos', :cx_nutricao = 3);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.ok('açougue acha a caixa pelo código (minúsculo e com espaço)',
  (select caixa_recebida('00000000-0000-0000-0000-0000000000e1', ' r' || :'rec_num' || '-1 ')->>'insumo_id') = '00000000-0000-0000-0000-0000000000c1');
select pg_temp.ok('açougue não lista os recebimentos', (select count(*) = 0 from recebimentos_proteina_lista('00000000-0000-0000-0000-0000000000e1')));

\echo '== Caixa no beneficiamento'
select id as bife from cortes_porcionados where nome = 'Bife de filé' \gset
create or replace function pg_temp.ben(p_codigo text) returns jsonb language sql as $$
  select jsonb_build_object('codigo_caixa', p_codigo, 'insumo_id', '00000000-0000-0000-0000-0000000000c1',
           'peso_retirada_g', 20000, 'plastico_g', 0, 'liquido_g', 0, 'validade', (current_date + 3)::text,
           'pecas', jsonb_build_array(jsonb_build_object('peso_g', 20000, 'limpeza_g', 4000,
             'cortes', jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Bife de filé'), 'quantidade', 80)))))
$$;
select registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.ben('r' || :'rec_num' || '-1')) as ben \gset
select pg_temp.ok('beneficiamento ligado à caixa, com o código e o lote dela',
  (select p.caixa_id = c.id and p.codigo_caixa = c.codigo and p.lote_origem = 'L-778'
     from producoes_porcionados p join caixas_recebidas c on c.recebimento_id = :'rec_id' and c.numero = 1 where p.id = :'ben'));
select pg_temp.ok('relatório do beneficiamento mostra o peso recebido',
  (select (beneficiamento_porcionados(:'ben')->'caixa'->>'peso_liquido_g')::numeric = 20000));
do $$ declare c text := (select codigo from caixas_recebidas where numero = 1 order by recebimento_id limit 1); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.ben(c));
  raise exception 'FALHOU: beneficiou a mesma caixa duas vezes';
exception when check_violation then raise notice 'OK  cada caixa é beneficiada uma vez';
end $$;
do $$ declare c text := (select codigo from caixas_recebidas where decisao = 'recusada' limit 1); begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform registrar_beneficiamento_porcionados('00000000-0000-0000-0000-0000000000e1', pg_temp.ben(c));
  raise exception 'FALHOU: beneficiou caixa recusada';
exception when check_violation then raise notice 'OK  caixa recusada não é beneficiada';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b7';
select pg_temp.ok('recebimento mostra a produção que usou a caixa',
  (select (recebimento_proteina(:'rec_id')->'caixas'->0->>'beneficiamento') is not null));

\echo '== Dados obrigatórios (0042)'
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 2',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'aceita'))));
  raise exception 'FALHOU: recebimento sem fornecedor';
exception when check_violation then
  if sqlerrm not like '%fornecedor%' then raise exception 'FALHOU: erro inesperado: %', sqlerrm; end if;
  raise notice 'OK  fornecedor obrigatório';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 2', 'fornecedor', 'F',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'aceita') - 'lote_fabricante')));
  raise exception 'FALHOU: caixa sem lote';
exception when check_violation then
  if sqlerrm not like '%lote%' then raise exception 'FALHOU: erro inesperado: %', sqlerrm; end if;
  raise notice 'OK  lote da etiqueta obrigatório';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 2', 'fornecedor', 'F',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'aceita') - 'validade_fabricante')));
  raise exception 'FALHOU: caixa sem validade';
exception when check_violation then
  if sqlerrm not like '%validade%' then raise exception 'FALHOU: erro inesperado: %', sqlerrm; end if;
  raise notice 'OK  validade da etiqueta obrigatória';
end $$;
select pg_temp.ok('recusa não deixa registro pela metade',
  (select count(*) = 0 from recebimentos_proteina where nota = 'NF 2'));

\echo '== Só proteínas (0043)'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b7';
select pg_temp.ok('lista de proteínas tem o contrafilé (Bovino)',
  exists (select 1 from proteinas() where id = '00000000-0000-0000-0000-0000000000c1'));
select pg_temp.ok('lista não tem laticínio, proteína vegetal nem mercearia',
  not exists (select 1 from proteinas() where id in ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c4')));
select pg_temp.ok('categoria-mãe "Proteínas e laticínios" sozinha não conta',
  not calc.categoria_proteina('00000000-0000-0000-0000-00000000c0a0'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b7', true);
  perform registrar_recebimento_proteina('00000000-0000-0000-0000-0000000000e1', jsonb_build_object('nota', 'NF 3', 'fornecedor', 'F',
    'caixas', jsonb_build_array(pg_temp.caixa(10000, 0, 'congelado', -18, 'aceita')
                                || '{"insumo_id": "00000000-0000-0000-0000-0000000000c3"}'::jsonb)));
  raise exception 'FALHOU: recebeu caixa de produto que não é proteína';
exception when check_violation then
  if sqlerrm not like '%proteína%' then raise exception 'FALHOU: erro inesperado: %', sqlerrm; end if;
  raise notice 'OK  caixa só de proteína';
end $$;

\echo '== RECEBIMENTO DE PROTEÍNAS OK'
