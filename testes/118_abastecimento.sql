\set ON_ERROR_STOP on
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$
declare
 casa_id uuid := '00000000-0000-0000-0000-0000000000e1';
 gin uuid := '00000000-0000-0000-0000-0000000000c2';
 operador uuid := '00000000-0000-0000-0000-0000000000a3';
 admin_id uuid := auth.uid();
 estado jsonb;
 ref jsonb;
begin
 perform abastecer(casa_id,'bar','configurar',jsonb_build_object('item',gin,'grupo','bebidas','categoria','Gin',
  'minimo',10,'caixa',6,'unidade','garrafa','fator',750,'ativo',true));
 perform abastecer(casa_id,'bar','acesso',jsonb_build_object('pessoa',operador,'liberar',true));
 perform set_config('request.jwt.claim.sub',operador::text,true);
 assert (abastecer(casa_id,'ceasa')->>'restrito')::boolean;
 estado:=abastecer(casa_id,'bar','nova');
 assert estado#>>'{itens,0,price}' is null and estado->>'catalogo' is null;
 ref:=jsonb_build_object('ciclo',estado#>>'{ciclo,id}','rev',0);
 begin
  perform abastecer(casa_id,'bar','finalizar',ref);
  raise exception 'Aceitou bebida em branco' using errcode='23514';
 exception when raise_exception then
  if sqlerrm<>'Bebidas em branco' then raise; end if;
 end;
 perform abastecer(casa_id,'bar','salvar',ref||jsonb_build_object('itens',jsonb_build_array(jsonb_build_object('item',gin,'b',1.5))));
 begin
  perform abastecer(casa_id,'bar','zerar',ref);
  raise exception 'Aceitou revisão antiga' using errcode='23514';
 exception when raise_exception then
  if sqlerrm not like 'Contagem atualizada%' then raise; end if;
 end;
 perform abastecer(casa_id,'bar','finalizar',ref||'{"rev":1}'::jsonb);
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 estado:=abastecer(casa_id,'bar','pedir',ref||'{"rev":2}'::jsonb);
 assert (estado#>>'{historico,0,itens,0,pedido}')::numeric=8.5;
 perform abastecer(casa_id,'bar','receber',ref||jsonb_build_object('item',gin,'quantidade',8));
 estado:=abastecer(casa_id,'bar','nova');
 assert (estado#>>'{historico,0,itens,0,recebido}')::numeric=8 and estado#>>'{itens,0,b}' is null;
 raise notice 'OK ABASTECIMENTO';
end $$;
rollback;
