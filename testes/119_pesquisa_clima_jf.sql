-- Pesquisa de clima sem login (migração 0046). Rodar depois do 118.
\set ON_ERROR_STOP on
set client_min_messages = notice;

create or replace function pg_temp.ok(p_nome text, p_cond boolean, p_detalhe text default '') returns void
language plpgsql as $$ begin
  if p_cond is not true then raise exception 'FALHOU: % %', p_nome, p_detalhe; end if;
  raise notice 'OK  %  %', p_nome, p_detalhe;
end $$;

\echo '== Pesquisa de clima'
reset role;
set request.jwt.claim.sub = '';
insert into clima_jf_links (unidade, codigo, limite_dia) values
  ('00000000-0000-0000-0000-0000000000e1', 'casa-um', 2),
  ('00000000-0000-0000-0000-0000000000e2', 'casa-dois', 150);

select pg_temp.ok('link nasce fechado', clima_jf_casa('casa-um') is null
  and receber_clima_jf('casa-um', gen_random_uuid(), '{"satisfacao": 8}') = 'fechada');
update clima_jf_links set ativo = true where codigo = 'casa-um';
select pg_temp.ok('link aberto mostra a casa', clima_jf_casa('casa-um') = (select nome from estabelecimentos where id = '00000000-0000-0000-0000-0000000000e1'));
select pg_temp.ok('código errado não abre nem recebe', clima_jf_casa('xxx') is null
  and receber_clima_jf('xxx', gen_random_uuid(), '{"satisfacao": 8}') = 'fechada');

select pg_temp.ok('recusa vazio, só setor, nota fora da escala, campo estranho, tipo errado e 4 prioridades',
  receber_clima_jf('casa-um', gen_random_uuid(), '{}') = 'invalida'
  and receber_clima_jf('casa-um', gen_random_uuid(), '{"setor": "Bar"}') = 'invalida'
  and receber_clima_jf('casa-um', gen_random_uuid(), '{"satisfacao": 11}') = 'invalida'
  and receber_clima_jf('casa-um', gen_random_uuid(), '{"satisfacao": 8, "nome": "x"}') = 'invalida'
  and receber_clima_jf('casa-um', gen_random_uuid(), '{"livre": 5}') = 'invalida'
  and receber_clima_jf('casa-um', gen_random_uuid(), '{"prioridades": ["a","b","c","d"]}') = 'invalida'
  and receber_clima_jf('casa-um', null, '{"satisfacao": 8}') = 'invalida');
select pg_temp.ok('nada recusado foi gravado', (select count(*) = 0 from clima_jf_respostas));

select pg_temp.ok('aceita nota zero, não se aplica, textos e prioridades',
  receber_clima_jf('casa-um', '00000000-0000-0000-0000-00000000c001',
    '{"satisfacao": 0, "ritmo": 10, "comissao": "Não se aplica", "livre": "ok", "prioridades": ["Liderança"]}') = 'ok');
select pg_temp.ok('repetir o mesmo envio confirma sem duplicar nem contar',
  receber_clima_jf('casa-um', '00000000-0000-0000-0000-00000000c001',
    '{"satisfacao": 0, "ritmo": 10, "comissao": "Não se aplica", "livre": "ok", "prioridades": ["Liderança"]}') = 'ok'
  and (select count(*) = 1 from clima_jf_respostas) and (select envios_dia = 1 from clima_jf_links where codigo = 'casa-um'));
select pg_temp.ok('mesmo envio com conteúdo diferente é recusado',
  receber_clima_jf('casa-um', '00000000-0000-0000-0000-00000000c001', '{"satisfacao": 5}') = 'invalida');

select pg_temp.ok('segundo envio entra', receber_clima_jf('casa-um', gen_random_uuid(), '{"satisfacao": 5}') = 'ok');
select pg_temp.ok('limite do dia segura o terceiro', receber_clima_jf('casa-um', gen_random_uuid(), '{"satisfacao": 5}') = 'limite');
update clima_jf_links set dia = dia - 1 where codigo = 'casa-um';
select pg_temp.ok('no dia seguinte o limite recomeça',
  receber_clima_jf('casa-um', gen_random_uuid(), '{"satisfacao": 5}') = 'ok');
select pg_temp.ok('e a contagem do dia volta a 1', (select envios_dia = 1 from clima_jf_links where codigo = 'casa-um'));
select pg_temp.ok('resposta fica na casa do link', (select count(*) = 3 from clima_jf_respostas where unidade = '00000000-0000-0000-0000-0000000000e1'));
update clima_jf_links set ativo = false where codigo = 'casa-um';
select pg_temp.ok('fechar o link para a coleta', receber_clima_jf('casa-um', gen_random_uuid(), '{"satisfacao": 5}') = 'fechada');

select pg_temp.ok('usuário do app não lê respostas nem códigos',
  not has_table_privilege('authenticated', 'clima_jf_respostas', 'select')
  and not has_table_privilege('authenticated', 'clima_jf_links', 'select'));

\echo '== PESQUISA DE CLIMA OK'
