-- Dados fictícios, apenas no banco descartável de aceite.
\set ON_ERROR_STOP on
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
insert into acessos_estabelecimento(user_id,estabelecimento_id,papel) values
 ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000e2','estoquista')
 on conflict(user_id,estabelecimento_id) do update set papel=excluded.papel;
set local role authenticated;
do $$
declare
 casa_id uuid := '00000000-0000-0000-0000-0000000000e2';
 operador uuid := '00000000-0000-0000-0000-0000000000a3';
 gestor uuid := auth.uid();
 bebida uuid := '00000000-0000-0000-0000-0000000000c2';
 copo uuid := '00000000-0000-0000-0000-0000000000c6';
 feira uuid := '00000000-0000-0000-0000-0000000000c4';
 base jsonb := '{"categoria":"Teste","caixa":6,"unidade":"un","ativo":true,"fator":1,"minimo":15}';
 s jsonb;
 ref jsonb;
begin
 perform abastecer(casa_id,'bar','configurar',base||jsonb_build_object('grupo','bebidas','item',bebida,'fator',750));
 perform abastecer(casa_id,'bar','configurar',base||jsonb_build_object('grupo','copos','item',copo));
 perform abastecer(casa_id,'ceasa','configurar',base||jsonb_build_object('grupo','ceasa','item',feira,'minimo',0));
 perform abastecer(casa_id,'bar','acesso',jsonb_build_object('pessoa',operador,'liberar',true));
 perform set_config('request.jwt.claim.sub',operador::text,true);
 assert (abastecer(casa_id,'ceasa')->>'restrito')::boolean;
 s:=abastecer(casa_id,'bar','nova');
 assert jsonb_array_length(s->'itens')=2 and s->>'rede' is null;
 ref:=jsonb_build_object('ciclo',s#>>'{ciclo,id}','rev',0);
 begin
  perform abastecer(casa_id,'bar','colar',ref||jsonb_build_object('itens',jsonb_build_array(
    jsonb_build_object('item',bebida,'e',0),jsonb_build_object('item',bebida,'e',1))));
  raise exception 'Aceitou repetição' using errcode='23514';
 exception when raise_exception then if sqlerrm<>'Itens ausentes ou repetidos' then raise; end if; end;
 perform abastecer(casa_id,'bar','colar',ref||jsonb_build_object('itens',jsonb_build_array(
   jsonb_build_object('item',bebida,'e',3,'b',1.5,'minimo',1000))));
 perform abastecer(casa_id,'bar','finalizar',ref||'{"rev":1}'::jsonb);
 begin
  perform abastecer(casa_id,'bar','pedir',ref||'{"rev":2}'::jsonb);
  raise exception 'Estoque emitiu pedido' using errcode='23514';
 exception when raise_exception then if sqlerrm<>'Somente gestão' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',gestor::text,true);
 s:=abastecer(casa_id,'bar','pedir',ref||jsonb_build_object('rev',2,'quantidades',jsonb_build_object(bebida::text,11)));
 assert jsonb_array_length(s#>'{historico,0,itens}')=1;
 assert (s#>>'{historico,0,itens,0,sugerido}')::numeric=10.5;
 assert (s#>>'{historico,0,itens,0,pedido}')::numeric=11;
 perform set_config('request.jwt.claim.sub',operador::text,true);
 s:=abastecer(casa_id,'bar','receber',ref||jsonb_build_object('item',bebida,'quantidade',10));
 assert s->>'historico' is null;
 begin
  perform abastecer(casa_id,'bar','receber',ref||jsonb_build_object('item',bebida,'quantidade',11));
  raise exception 'Aceitou recebimento duplicado' using errcode='23514';
 exception when raise_exception then if sqlerrm not like 'Confira a quantidade%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub',gestor::text,true);
 s:=abastecer(casa_id,'bar','ler');
 assert (s#>>'{historico,0,itens,0,recebido}')::numeric=10;
 s:=abastecer(casa_id,'ceasa','nova');
 ref:=jsonb_build_object('ciclo',s#>>'{ciclo,id}','rev',0);
 perform abastecer(casa_id,'ceasa','salvar',ref||jsonb_build_object('itens',jsonb_build_array(jsonb_build_object('item',feira,'q',3))));
 perform abastecer(casa_id,'ceasa','finalizar',ref||'{"rev":1}'::jsonb);
 s:=abastecer(casa_id,'ceasa','pedir',ref||'{"rev":2}'::jsonb);
 assert (s#>>'{historico,0,itens,0,pedido}')::numeric=3;
 raise notice 'OK PILOTO RECREIO';
end $$;
rollback;
