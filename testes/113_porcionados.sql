-- Proteínas porcionadas e funções por setor (migração 0037). Rodar no aceite, depois do 112.
\set ON_ERROR_STOP on
set client_min_messages = notice;
set timezone = 'America/Sao_Paulo';
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

-- Pessoas: açougueiro (b1), nutricionista (b2), cozinheiro (b3), açougueiro e nutricionista (b4)
insert into auth.users values
  ('00000000-0000-0000-0000-0000000000b1', 'acougue.alma@jf.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'nutricao.alma@jf.test'),
  ('00000000-0000-0000-0000-0000000000b3', 'cozinha.alma@jf.test'),
  ('00000000-0000-0000-0000-0000000000b4', 'duas.funcoes@jf.test');
insert into perfis (user_id, nome) values
  ('00000000-0000-0000-0000-0000000000b1', 'Açougueiro'),
  ('00000000-0000-0000-0000-0000000000b2', 'Gabriela'),
  ('00000000-0000-0000-0000-0000000000b3', 'Cozinheiro'),
  ('00000000-0000-0000-0000-0000000000b4', 'Duas funções');

\echo '== Funções por setor'
select definir_funcoes('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e1', array['acougue']);
select definir_funcoes('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000e1', array['nutricao']);
select definir_funcoes('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000e1', array['cozinha']);
select definir_funcoes('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000e1', array['acougue', 'nutricao']);
select pg_temp.ok('só funções na casa vira papel setor',
  (select papel::text = 'setor' from acessos_estabelecimento where user_id = '00000000-0000-0000-0000-0000000000b1' and estabelecimento_id = '00000000-0000-0000-0000-0000000000e1'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  if tem_acesso('00000000-0000-0000-0000-0000000000e1') then raise exception 'FALHOU: setor passou no tem_acesso'; end if;
  if pode_ver_custos('00000000-0000-0000-0000-0000000000e1') then raise exception 'FALHOU: setor vê custos'; end if;
  if not tem_funcao('00000000-0000-0000-0000-0000000000e1', 'acougue') then raise exception 'FALHOU: açougue sem a função'; end if;
  if tem_funcao('00000000-0000-0000-0000-0000000000e1', 'nutricao') then raise exception 'FALHOU: açougue com função de nutrição'; end if;
  if tem_funcao('00000000-0000-0000-0000-0000000000e2', 'acougue') then raise exception 'FALHOU: função vazou para outra casa'; end if;
  raise notice 'OK  setor não tem o acesso geral da casa nem R$; função só na casa dada';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform definir_funcoes('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e1', array['nutricao']);
  raise exception 'FALHOU: não administrador definiu funções';
exception when insufficient_privilege then raise notice 'OK  só administrador define funções';
end $$;
do $$ begin
  perform definir_funcoes('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000e1', array['gerente']);
  raise exception 'FALHOU: função inválida aceita';
exception when check_violation then raise notice 'OK  função inválida recusada';
end $$;
-- nível 0 com funções: continua como setor; tirar as funções tira o acesso
select definir_acesso_nivel('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000e1', 2);
select definir_acesso_nivel('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000e1', 0);
select pg_temp.ok('nível 0 com funções mantém o papel setor',
  (select papel::text = 'setor' from acessos_estabelecimento where user_id = '00000000-0000-0000-0000-0000000000b3' and estabelecimento_id = '00000000-0000-0000-0000-0000000000e1'));

\echo '== Cortes'
select salvar_corte(null, 'Bife de filé', 200, '00000000-0000-0000-0000-0000000000c1', null, true) as bife \gset
select salvar_corte(null, 'Tornedor', 200, '00000000-0000-0000-0000-0000000000c1', null, true) as tornedor \gset
select salvar_corte(null, 'Corte do Recreio', 150, null, '00000000-0000-0000-0000-0000000000e2', true) as recreio \gset
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform salvar_corte(null, 'Picadinho', 120, null, '00000000-0000-0000-0000-0000000000e1', true);
  raise exception 'FALHOU: nutrição cadastrou corte';
exception when insufficient_privilege then raise notice 'OK  corte só pelo administrador ou proprietário';
end $$;

\echo '== Produção do açougue'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000c1',
  'NF 1285', 12000, current_date + 3, 800,
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 25, 'peso_total_g', 5000),
                    jsonb_build_object('corte_id', :'tornedor', 'quantidade', 30)), 'teste') as prod1 \gset
select pg_temp.ok('produção nasce aguardando conferência',
  (select status = 'aguardando' and produzido_por = '00000000-0000-0000-0000-0000000000b1' from producoes_porcionados where id = :'prod1'));
do $$ begin
  perform registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', null, null, null, current_date + 3, 0,
    jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Corte do Recreio'), 'quantidade', 5)));
  raise exception 'FALHOU: corte de outra casa aceito';
exception when check_violation then raise notice 'OK  corte de outra casa recusado';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', null, null, null, current_date + 3, 0,
    jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Tornedor'), 'quantidade', 5)));
  raise exception 'FALHOU: nutrição registrou produção';
exception when insufficient_privilege then raise notice 'OK  só o açougue registra produção';
end $$;

\echo '== Conferência'
-- açougueiro não confere a própria produção (nem tendo a função de nutrição)
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b4';
select registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', null, null, null, current_date + 2, 0,
  jsonb_build_array(jsonb_build_object('corte_id', :'tornedor', 'quantidade', 4))) as prod_b4 \gset
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b4', true);
  perform recusar_producao_porcionados((select id from producoes_porcionados where produzido_por = '00000000-0000-0000-0000-0000000000b4'), 'x');
  raise exception 'FALHOU: conferiu a própria produção';
exception when insufficient_privilege then raise notice 'OK  quem produziu não confere (segregação)';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b3', true);
  perform solicitar_reconferencia_porcionados((select id from producoes_porcionados where produzido_por = '00000000-0000-0000-0000-0000000000b1'), 'x');
  raise exception 'FALHOU: cozinha conferiu';
exception when insufficient_privilege then raise notice 'OK  só a nutrição confere';
end $$;

-- reconferência: nutrição devolve, açougueiro corrige, volta a aguardar
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select solicitar_reconferencia_porcionados(:'prod1', 'Contei 24 bifes');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select corrigir_producao_porcionados(:'prod1',
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 25, 'peso_total_g', 5000),
                    jsonb_build_object('corte_id', :'tornedor', 'quantidade', 30)), 800, null);
select pg_temp.ok('correção volta a produção para aguardando', (select status = 'aguardando' from producoes_porcionados where id = :'prod1'));

-- conferência com 1 bife a menos e aparas confirmadas
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select conferir_producao_porcionados(:'prod1',
  (select jsonb_agg(jsonb_build_object('item_id', i.id,
          'recebida', case when i.corte_id = :'bife' then 24 else i.quantidade_produzida end,
          'nao_conformidade', case when i.corte_id = :'bife' then 'Faltou 1 porção' end))
     from producao_porcionados_itens i where i.producao_id = :'prod1'), 800, 'Ok com ressalva') as status1 \gset
select pg_temp.ok('divergência marca recebida_com_divergencia', :'status1' = 'recebida_com_divergencia');
select pg_temp.ok('conferente e hora gravados',
  (select conferido_por = '00000000-0000-0000-0000-0000000000b2' and conferido_em is not null from producoes_porcionados where id = :'prod1'));
select pg_temp.ok('estoque recebe só o que foi recebido (24 bifes, 30 tornedores)',
  (select bool_and(case when corte = 'Bife de filé' then quantidade = 24 and peso_g = 4800 else quantidade = 30 end)
     from estoque_porcoes('00000000-0000-0000-0000-0000000000e1')));
select pg_temp.ok('aparas em estoque separado', (select peso_g = 800 from aparas_porcionados where producao_id = :'prod1'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform conferir_producao_porcionados((select id from producoes_porcionados where numero = (select min(numero) from producoes_porcionados)), '[]');
  raise exception 'FALHOU: conferiu duas vezes';
exception when check_violation then raise notice 'OK  produção conferida não é conferida de novo';
end $$;
do $$ begin
  update movimentos_porcoes set quantidade = 99;
  raise exception 'FALHOU: movimento alterado';
exception when raise_exception then
  if sqlerrm like 'FALHOU%' then raise; end if;
  raise notice 'OK  movimentos de porções são somente-inserção';
end $$;

-- recusa total: nada entra no estoque
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select recusar_producao_porcionados(:'prod_b4', 'Cor alterada');
select pg_temp.ok('recusa não gera lote', not exists (
  select 1 from lotes_porcoes l join producao_porcionados_itens i on i.id = l.producao_item_id where i.producao_id = :'prod_b4'));

\echo '== Quem vê o quê'
grant usage on schema public to authenticated;
-- consultas como usuário comum (RLS valendo); as conferências vêm depois, de volta como superusuário
grant execute on all functions in schema pg_temp to public;  -- desde a 0048 função nova nasce fechada
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select (select count(*) from producoes_porcionados) as ac_prod,
       (select count(*) from lotes_porcoes) + (select count(*) from movimentos_porcoes) + (select count(*) from aparas_porcionados) as ac_estoque \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b3';
select (select count(*) from lotes_porcoes) as co_lotes, (select count(*) from producoes_porcionados) as co_prod,
       (select count(*) from movimentos_porcoes) as co_mov, (select count(*) from historico_precos) as co_precos \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select (select count(*) from producoes_porcionados) as nu_prod \gset
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select (select count(*) from producoes_porcionados) as pr_prod, (select count(*) from movimentos_porcoes) as pr_mov \gset
reset role;
select pg_temp.ok('açougue vê só as próprias produções', :ac_prod = 1);
select pg_temp.ok('açougue não vê lotes, movimentos nem aparas', :ac_estoque = 0);
select pg_temp.ok('cozinha vê lotes mas não produções nem movimentos', :co_lotes = 2 and :co_prod = 0 and :co_mov = 0);
select pg_temp.ok('cozinha não vê preços de compra', :co_precos = 0);
select pg_temp.ok('nutrição vê todas as produções da casa', :nu_prod = 2);
select pg_temp.ok('proprietário vê produções e movimentos', :pr_prod = 2 and :pr_mov = 2);
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select pg_temp.ok('resumo do açougue: só a própria produção, com nomes',
  (select count(*) = 1 and bool_and(produtor = 'Açougueiro' and conferente = 'Gabriela' and porcoes_produzidas = 55 and porcoes_recebidas = 54)
     from producoes_porcionados_resumo('00000000-0000-0000-0000-0000000000e1')));
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b3';
select pg_temp.ok('resumo vazio para a cozinha', not exists (select 1 from producoes_porcionados_resumo('00000000-0000-0000-0000-0000000000e1')));
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', true);
  perform estoque_porcoes('00000000-0000-0000-0000-0000000000e1');
  raise exception 'FALHOU: açougue viu o estoque';
exception when insufficient_privilege then raise notice 'OK  açougue não vê o estoque de porções';
end $$;

\echo '== Peso, unidade e composição dos pratos'
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select salvar_corte(null, 'Aparas bovinas', null, null, '00000000-0000-0000-0000-0000000000e1', true, 'peso') as aparas_corte \gset
select salvar_corte(null, 'Camarão 31/40', 13, null, '00000000-0000-0000-0000-0000000000e1', true, 'unidade') as camarao \gset
do $$ begin
  perform salvar_corte(null, 'Sem gramatura', null, null, null, true, 'porcao');
  raise exception 'FALHOU: porção sem gramatura aceita';
exception when check_violation then raise notice 'OK  porção exige gramatura';
end $$;
select pg_temp.ok('corte a peso não guarda gramatura', (select gramatura_g is null from cortes_porcionados where id = :'aparas_corte'));

set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', null, null, null, current_date + 2, 0,
  jsonb_build_array(jsonb_build_object('corte_id', :'aparas_corte', 'quantidade', 1850.5),
                    jsonb_build_object('corte_id', :'camarao', 'quantidade', 40))) as prod_peso \gset
do $$ begin
  perform registrar_producao_porcionados('00000000-0000-0000-0000-0000000000e1', null, null, null, current_date + 2, 0,
    jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Tornedor'), 'quantidade', 2.5)));
  raise exception 'FALHOU: meia porção aceita';
exception when check_violation then raise notice 'OK  porções e unidades só inteiras';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
select conferir_producao_porcionados(:'prod_peso',
  (select jsonb_agg(jsonb_build_object('item_id', i.id, 'recebida', i.quantidade_produzida))
     from producao_porcionados_itens i where i.producao_id = :'prod_peso')) as status_peso \gset
select pg_temp.ok('peso e unidade conferidos sem divergência', :'status_peso' = 'recebida');
select pg_temp.ok('estoque a peso em gramas e unidade em unidades',
  (select quantidade = 1850.5 and peso_g = 1850.5 from estoque_porcoes('00000000-0000-0000-0000-0000000000e1') where corte_id = :'aparas_corte')
  and (select quantidade = 40 and peso_g = 520 from estoque_porcoes('00000000-0000-0000-0000-0000000000e1') where corte_id = :'camarao'));

-- composição: Ancho 800 g = 4 porções de 200 g; prato com mais de um corte
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
select salvar_prato_porcionados(null, '00000000-0000-0000-0000-0000000000e1', 'CHAPA TESTE', false,
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 2), jsonb_build_object('corte_id', :'aparas_corte', 'quantidade', 150))) as prato \gset
select pg_temp.ok('prato com dois cortes', (select count(*) = 2 from pratos_porcionados_itens where prato_id = :'prato'));
select salvar_prato_porcionados(:'prato', '00000000-0000-0000-0000-0000000000e1', 'CHAPA TESTE EX', true,
  jsonb_build_array(jsonb_build_object('corte_id', :'bife', 'quantidade', 4)));
select pg_temp.ok('alterar o prato substitui a composição',
  (select count(*) = 1 and sum(quantidade) = 4 from pratos_porcionados_itens where prato_id = :'prato')
  and (select executivo from pratos_porcionados where id = :'prato'));
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
  perform salvar_prato_porcionados(null, '00000000-0000-0000-0000-0000000000e1', 'OUTRA CASA', false,
    jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Corte do Recreio'), 'quantidade', 1)));
  raise exception 'FALHOU: corte de outra casa no prato';
exception when check_violation then raise notice 'OK  prato só com cortes da casa';
end $$;
do $$ begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
  perform salvar_prato_porcionados(null, '00000000-0000-0000-0000-0000000000e1', 'NUTRI', false,
    jsonb_build_array(jsonb_build_object('corte_id', (select id from cortes_porcionados where nome = 'Tornedor'), 'quantidade', 1)));
  raise exception 'FALHOU: nutrição definiu prato';
exception when insufficient_privilege then raise notice 'OK  pratos só pelo administrador ou proprietário';
end $$;

-- limpa: tirar as funções tira o acesso de quem era só setor
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
select definir_funcoes('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000e1', '{}');
select pg_temp.ok('sem funções, setor perde o acesso à casa', not exists (
  select 1 from acessos_estabelecimento where user_id = '00000000-0000-0000-0000-0000000000b3'));
\echo '== PORCIONADOS OK'
