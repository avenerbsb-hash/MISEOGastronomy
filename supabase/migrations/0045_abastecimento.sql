-- Tabelas privadas. Apenas a RPC pública pode alterar contagens e pedidos.
begin;
create schema abastecimento;
revoke all on schema abastecimento from public, authenticated;
set local search_path = abastecimento, public;

create table permissoes (
 casa uuid references public.estabelecimentos, setor text check(setor in ('bar','ceasa')),
 pessoa uuid references public.perfis on delete cascade, primary key(casa,setor,pessoa)
);
create table catalogo (
 casa uuid references public.estabelecimentos, item uuid references public.insumos,
 grupo text not null check(grupo in ('bebidas','copos','ceasa')),
 categoria text not null check(trim(categoria)<>''),
 minimo numeric(12,2) not null check(minimo>=0),
 caixa integer not null check(caixa>=1),
 unidade text not null check(trim(unidade)<>''),
 fator numeric(14,4) not null check(fator>0),
 ativo boolean not null default true, primary key(casa,item)
);
create table auditoria (
 casa uuid, item uuid, autor uuid default auth.uid(), momento timestamptz default now(),
 anterior jsonb, atual jsonb
);
create table ciclos (
 id uuid primary key default gen_random_uuid(), casa uuid not null references public.estabelecimentos,
 setor text not null check(setor in ('bar','ceasa')), autor uuid not null default auth.uid(),
 data timestamptz not null default clock_timestamp(), origem text not null default 'Manual',
 fim timestamptz, responsavel uuid, revisao int not null default 0
);
create unique index um_aberto on ciclos(casa,setor) where fim is null;
create index recentes on ciclos(casa,setor,data desc);
create table linhas (
 ciclo uuid references ciclos, item uuid references public.insumos, primary key(ciclo,item),
 nome text not null, codigo text not null, grupo text not null, categoria text not null,
 minimo numeric not null, caixa int not null, unidade text not null, fator numeric not null,
 preco numeric, e numeric(12,2) check(e>=0), b numeric(12,2) check(b>=0), q numeric(12,2) check(q>=0),
 alterado_por uuid, atualizado timestamptz
);
create view calculo as
select l.*, case when grupo='ceasa' then coalesce(q,0)
 when e is null and b is null then 0 else greatest(0,minimo-coalesce(e,0)-coalesce(b,0)) end as falta,
 grupo='bebidas' and minimo>0 and e is null and b is null as pendente from linhas l;
create table pedidos (
 ciclo uuid primary key references ciclos, criado timestamptz default now(), autor uuid default auth.uid()
);
create table pedido_itens (
 ciclo uuid references pedidos, item uuid, sugerido numeric not null, pedido numeric(12,2) not null check(pedido>=0),
 recebido numeric(12,2) check(recebido>=0), conferido_por uuid, conferido_em timestamptz,
 primary key(ciclo,item), foreign key(ciclo,item) references linhas
);

create function public.abastecer(p_casa uuid, p_setor text, acao text default 'ler', dados jsonb default '{}')
returns jsonb language plpgsql security definer
set search_path = pg_catalog, abastecimento, public, pg_temp as $$
declare
 papel text := public.papel_em(p_casa);
 gestor boolean := coalesce(papel in ('admin','gestor'),false);
 c ciclos%rowtype;
 anterior jsonb;
 r jsonb;
 alvo uuid := (dados->>'item')::uuid;
 pessoa_id uuid := (dados->>'pessoa')::uuid;
begin
 if auth.uid() is null or papel is null or p_setor is null or p_setor not in ('bar','ceasa')
 or not exists(select from estabelecimentos where id=p_casa and ativo) then raise exception 'Casa indisponível'; end if;
 if not gestor and not exists(select from permissoes where casa=p_casa and setor=p_setor and pessoa=auth.uid())
 then return jsonb_build_object('restrito',true); end if;
 if acao <> 'ler' then perform pg_advisory_xact_lock(hashtextextended(p_casa::text,0)); end if;
 select * into c from ciclos where casa=p_casa and setor=p_setor order by data desc limit 1;
 if acao='acesso' and gestor then
   if not exists(select from acessos_estabelecimento where estabelecimento_id=p_casa and user_id=pessoa_id)
   then raise exception 'Sem vínculo com a casa'; end if;
   if (dados->>'liberar')::boolean then insert into permissoes values(p_casa,p_setor,pessoa_id) on conflict do nothing;
   else delete from permissoes where casa=p_casa and setor=p_setor and pessoa=pessoa_id; end if;
 elsif acao='configurar' and gestor then
   if not exists(select from insumos where id=alvo and ativo and (estabelecimento_id is null or estabelecimento_id=p_casa))
   or ((dados->>'grupo'='ceasa') is distinct from (p_setor='ceasa')) then raise exception 'Insumo ou setor inválido'; end if;
   select to_jsonb(t) into anterior from catalogo t where casa=p_casa and item=alvo;
   if anterior is not null and (anterior->>'grupo'='ceasa')<>(p_setor='ceasa') then raise exception 'Já cadastrado no outro setor'; end if;
   insert into catalogo values(p_casa,alvo,dados->>'grupo',trim(dados->>'categoria'),(dados->>'minimo')::numeric,
    (dados->>'caixa')::int,trim(dados->>'unidade'),(dados->>'fator')::numeric,(dados->>'ativo')::boolean)
   on conflict(casa,item) do update set grupo=excluded.grupo,categoria=excluded.categoria,minimo=excluded.minimo,
    caixa=excluded.caixa,unidade=excluded.unidade,fator=excluded.fator,ativo=excluded.ativo;
   insert into auditoria(casa,item,anterior,atual) select p_casa,alvo,anterior,to_jsonb(t) from catalogo t where casa=p_casa and item=alvo;
 elsif acao='nova' then
   insert into ciclos(casa,setor) values(p_casa,p_setor) returning * into c;
   insert into linhas(ciclo,item,nome,codigo,grupo,categoria,minimo,caixa,unidade,fator,preco)
    select c.id,i.id,i.nome,i.codigo,t.grupo,t.categoria,t.minimo,t.caixa,t.unidade,t.fator,
     calc.custo_insumo(i.id,p_casa)*t.fator
    from catalogo t join insumos i on i.id=t.item where t.casa=p_casa and t.ativo and i.ativo
     and (i.estabelecimento_id is null or i.estabelecimento_id=p_casa) and (t.grupo='ceasa')=(p_setor='ceasa');
   if not found then raise exception 'Cadastre itens ativos antes de começar'; end if;
 elsif acao in ('salvar','colar','zerar','finalizar','pedir') then
   if c.id is null or c.id is distinct from (dados->>'ciclo')::uuid or c.revisao is distinct from (dados->>'rev')::int
   then raise exception 'Contagem atualizada por outra pessoa. Recarregue antes de continuar.'; end if;
   if (acao='pedir')<>(c.fim is not null) then raise exception 'Confira a situação da contagem'; end if;
   if acao in ('salvar','colar') then
     if jsonb_typeof(dados->'itens') is distinct from 'array' or jsonb_array_length(dados->'itens')=0
       or exists(select 1 from jsonb_array_elements(dados->'itens') x group by (x->>'item')::uuid having count(*)>1)
       then raise exception 'Itens ausentes ou repetidos'; end if;
     for r in select value from jsonb_array_elements(dados->'itens') loop
       if exists(select from jsonb_each_text(r) x where x.key in ('e','b','q') and x.value !~ '^[0-9]+([.][0-9]{1,2})?$')
       then raise exception 'Quantidade inválida'; end if;
       update linhas set e=case when grupo<>'ceasa' then (r->>'e')::numeric end,
        b=case when grupo<>'ceasa' then (r->>'b')::numeric end,q=case when grupo='ceasa' then (r->>'q')::numeric end,
        atualizado=now(),alterado_por=auth.uid() where ciclo=c.id and item=(r->>'item')::uuid;
       if not found then raise exception 'Item fora da contagem'; end if;
     end loop;
   elsif acao='zerar' then
     update linhas set e=0,atualizado=now(),alterado_por=auth.uid() where ciclo=c.id and grupo='bebidas' and minimo>0 and e is null and b is null;
   else
     if exists(select from calculo where ciclo=c.id and pendente) then raise exception 'Bebidas em branco'; end if;
     if acao='finalizar' then update ciclos set fim=now(),responsavel=auth.uid() where id=c.id;
     else
       if not gestor then raise exception 'Somente gestão'; end if;
       insert into pedidos(ciclo) values(c.id);
       insert into pedido_itens(ciclo,item,sugerido,pedido)
       select ciclo,item,falta,coalesce((dados->'quantidades'->>item::text)::numeric,falta) from calculo where ciclo=c.id and falta>0;
       if not exists(select from pedido_itens where ciclo=c.id and pedido>0) then raise exception 'Pedido vazio'; end if;
     end if;
   end if;
   update ciclos set revisao=revisao+1, origem=case when acao='colar' then 'Texto colado' else origem end
    where id=c.id returning * into c;
   if acao in ('salvar','colar','zerar') then return jsonb_build_object('rev',c.revisao); end if;
 elsif acao='receber' and (gestor or papel in ('gerente','estoquista')) then
   update pedido_itens t set recebido=(dados->>'quantidade')::numeric,conferido_por=auth.uid(),conferido_em=now()
    from ciclos z where t.ciclo=z.id and z.casa=p_casa and z.setor=p_setor and z.id=(dados->>'ciclo')::uuid
    and t.item=alvo and t.pedido>0 and t.recebido is null and dados->>'quantidade' ~ '^[0-9]+([.][0-9]{1,2})?$';
   if not found then raise exception 'Confira a quantidade ou se já houve conferência'; end if;
 elsif acao is distinct from 'ler' then raise exception 'Ação não autorizada'; end if;

 return jsonb_build_object(
 'gestor',gestor,'recebe',gestor or papel in ('gerente','estoquista'),
 'ciclo',to_jsonb(c),'emitido',exists(select from pedidos where ciclo=c.id),
 'itens',(select jsonb_agg(jsonb_build_object('id',item,'unit_id',p_casa,'name',nome,'codigo',codigo,'category',categoria,
   'grp',grupo,'unit_label',unidade,'pack',caixa,'min_qty',minimo,'active',true,'sort',0,'price',case when gestor then preco end,
   'item_id',item,'e',e,'b',b,'q',q) order by grupo,categoria,nome) from linhas where ciclo=c.id),
 'catalogo',case when gestor then (select jsonb_agg(jsonb_build_object('id',i.id,'nome',i.nome,'codigo',i.codigo,'base',case i.dimensao when 'massa' then 'g' when 'volume' then 'mL' else 'un' end,
   'estoque',case when ei.ativo then jsonb_build_object('minimo',ei.estoque_minimo,'fator',ei.conteudo,'unidade',ei.unidade_compra) end,
   'config',to_jsonb(t)) order by i.nome) from insumos i left join catalogo t on t.casa=p_casa and t.item=i.id
   left join estoque_itens ei on ei.estabelecimento_id=p_casa and ei.insumo_id=i.id
   where i.ativo and (i.estabelecimento_id is null or i.estabelecimento_id=p_casa)
   and (t.item is null or (t.grupo='ceasa')=(p_setor='ceasa'))) end,
 'equipe',case when gestor then (select jsonb_agg(jsonb_build_object('id',p.user_id,'nome',p.nome,'liberado',a.pessoa is not null) order by p.nome)
   from acessos_estabelecimento v join perfis p on v.user_id=p.user_id left join permissoes a on a.casa=p_casa and a.setor=p_setor and a.pessoa=p.user_id
   where v.estabelecimento_id=p_casa and p.ativo and not p.admin and v.papel::text not in ('gestor','admin')) end,
 'historico',case when gestor or papel in ('gerente','estoquista') then (
   select jsonb_agg(h order by h.criado desc) from (
    select p.criado,p.ciclo,z.data,z.origem,
     (select jsonb_agg(jsonb_build_object('id',l.item,'nome',l.nome,'unidade',l.unidade,'grupo',l.grupo,'categoria',l.categoria,'caixa',l.caixa,'sugerido',t.sugerido,'pedido',t.pedido,
       'recebido',t.recebido,'preco',case when gestor then l.preco end) order by l.grupo,l.categoria,l.nome)
      from pedido_itens t join linhas l using(ciclo,item) where t.ciclo=p.ciclo and t.pedido>0) as itens
    from pedidos p join ciclos z on z.id=p.ciclo where z.casa=p_casa and z.setor=p_setor
    and (gestor or exists(select from pedido_itens t where t.ciclo=p.ciclo and t.pedido>0 and t.recebido is null))
    order by p.criado desc limit 60) h) end,
 'rede',case when gestor and p_setor='bar' then (
   select jsonb_agg(jsonb_build_object('id',u.id,'name',u.nome,'countedAt',z.data,'fim',z.fim,
    'itens',(select jsonb_agg(jsonb_build_object('id',l.ciclo::text||l.item::text,'item_id',l.ciclo::text||l.item::text,
     'unit_id',u.id,'name',l.nome,'category',l.categoria,'legacy_key',l.item::text||'/'||l.fator::text||'/'||l.unidade,
     'grp',l.grupo,'active',true,'min_qty',l.minimo,'e',l.e,'b',l.b,'falta',l.falta,'pendente',l.pendente,'unidade',l.unidade,
     'codigo',l.codigo) order by l.nome) from calculo l where l.ciclo=z.id and l.grupo='bebidas')) order by u.nome)
   from estabelecimentos u left join lateral (select * from ciclos where casa=u.id and setor='bar' order by data desc limit 1) z on true
   where u.ativo and public.papel_em(u.id) in ('admin','gestor')) end);
end $$;
revoke all on function public.abastecer(uuid,text,text,jsonb) from public;
do $$ begin
 if exists(select from pg_roles where rolname='anon') then
  revoke all on function public.abastecer(uuid,text,text,jsonb) from anon;
 end if;
end $$;
grant execute on function public.abastecer(uuid,text,text,jsonb) to authenticated;
commit;
