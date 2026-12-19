-- =====================================================================
-- 0045 — Compras F1: contagem em andamento, em branco ≠ zero, grupos
-- (migração do setor Compras do jf-vinhos; especificação em
--  docs/migracao-compras/compras-logica.md, plano em PLANO.md)
--
-- • estoque_itens ganha grupo (bebidas / copos / ceasa), caixa (pack),
--   uso (drinks) e ordem.
-- • A contagem vira uma sessão: EM ANDAMENTO (grava item a item, pode
--   corrigir) → FINALIZADA (congelada, como antes). Uma em andamento por casa.
-- • Em branco não é zero: na contagem em andamento, item sem linha = não
--   contado. Basta estoque OU bar para contar (o outro vale 0). No CEASA
--   digita-se direto a quantidade a pedir (pedir_direto).
-- • Só finaliza quando toda BEBIDA ativa com mínimo > 0 tem número
--   (zerar_em_branco marca como 0 os que estão em branco).
-- • pedido_compras(): o pedido novo, só da ÚLTIMA CONTAGEM FINALIZADA,
--   com zerado, excesso (≥ 3× o mínimo e ≥ 4 acima) e não contado.
--
-- Não muda nada do que já funciona: registrar_contagem() continua criando
-- contagens já finalizadas, e pedido_semanal() continua igual (só passa a
-- ignorar contagens em andamento). Nenhum estoque mínimo é alterado.
-- Pode rodar de novo.
-- =====================================================================

-- ------------------------------------------------------------ itens
alter table estoque_itens add column if not exists grupo text not null default 'bebidas';
alter table estoque_itens add column if not exists pack  int  not null default 1;
alter table estoque_itens add column if not exists uso   text;
alter table estoque_itens add column if not exists ordem int  not null default 0;
do $$ begin
  alter table estoque_itens add constraint estoque_itens_grupo check (grupo in ('bebidas', 'copos', 'ceasa'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table estoque_itens add constraint estoque_itens_pack check (pack >= 1);
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------ contagens
alter table contagens_estoque add column if not exists status         text not null default 'finalizada';
alter table contagens_estoque add column if not exists finalizada_em  timestamptz;
alter table contagens_estoque add column if not exists finalizada_por uuid;
alter table contagens_estoque add column if not exists origem         text;          -- ex.: "Contagem do Notion: Destilados 05/12/2026"
alter table contagens_estoque add column if not exists data_real      timestamptz;   -- data real (página do Notion), se diferente
do $$ begin
  alter table contagens_estoque add constraint contagens_estoque_status check (status in ('em_andamento', 'finalizada'));
exception when duplicate_object then null; end $$;
-- as contagens antigas já nasceram finalizadas
update contagens_estoque set finalizada_em = criado_em, finalizada_por = criado_por
 where status = 'finalizada' and finalizada_em is null;
create unique index if not exists contagem_em_andamento_por_casa
  on contagens_estoque (estabelecimento_id) where status = 'em_andamento';

alter table contagem_itens add column if not exists pedir_direto  numeric;
alter table contagem_itens add column if not exists atualizado_por uuid default auth.uid();
alter table contagem_itens add column if not exists atualizado_em  timestamptz not null default now();
do $$ begin
  alter table contagem_itens add constraint contagem_itens_pedir_direto check (pedir_direto is null or pedir_direto >= 0);
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------ ajudantes
-- Contagem em andamento, travada para gravar; confere a casa
create or replace function public._contagem_aberta(p_contagem uuid)
returns contagens_estoque language plpgsql security definer set search_path = public as $$
declare c contagens_estoque;
begin
  select * into c from contagens_estoque where id = p_contagem for update;
  if not found then raise exception 'Contagem não encontrada' using errcode = 'no_data_found'; end if;
  if not tem_acesso(c.estabelecimento_id) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  if c.status <> 'em_andamento' then
    raise exception 'Esta contagem já foi finalizada: comece uma nova' using errcode = 'check_violation';
  end if;
  return c;
end $$;
revoke all on function public._contagem_aberta(uuid) from public;

-- ------------------------------------------------------------ iniciar
-- Abre a contagem em andamento da casa (ou devolve a que já está aberta)
create or replace function public.iniciar_contagem(p_estab uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not tem_acesso(p_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  select id into v_id from contagens_estoque where estabelecimento_id = p_estab and status = 'em_andamento';
  if v_id is not null then return v_id; end if;
  begin
    insert into contagens_estoque (estabelecimento_id, status, finalizada_em, finalizada_por)
    values (p_estab, 'em_andamento', null, null)
    returning id into v_id;
  exception when unique_violation then   -- outra pessoa abriu ao mesmo tempo
    select id into v_id from contagens_estoque where estabelecimento_id = p_estab and status = 'em_andamento';
  end;
  return v_id;
end $$;

-- ------------------------------------------------------------ gravar
-- Grava itens da contagem em andamento. p_itens: [{insumo_id, deposito, bar, pedir}]
-- • bebidas/copos: deposito e bar em branco (null) = não contado (apaga a linha);
--   com um dos dois, o outro vale 0.
-- • ceasa: pedir em branco = apaga; senão grava a quantidade a pedir.
-- Só itens ativos da casa. Devolve quantos itens foram gravados ou limpos.
create or replace function public.gravar_itens_contagem(p_contagem uuid, p_itens jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare c contagens_estoque; x jsonb; e estoque_itens; n int := 0;
        v_dep numeric; v_bar numeric; v_ped numeric;
begin
  c := _contagem_aberta(p_contagem);
  if jsonb_typeof(coalesce(p_itens, '[]')) <> 'array' then
    raise exception 'Itens da contagem inválidos' using errcode = 'invalid_parameter_value';
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_itens, '[]')) loop
    select * into e from estoque_itens
     where estabelecimento_id = c.estabelecimento_id and insumo_id = (x->>'insumo_id')::uuid and ativo;
    if not found then continue; end if;
    v_dep := nullif(x->>'deposito', '')::numeric;
    v_bar := nullif(x->>'bar', '')::numeric;
    v_ped := nullif(x->>'pedir', '')::numeric;
    if coalesce(v_dep, 0) < 0 or coalesce(v_bar, 0) < 0 or coalesce(v_ped, 0) < 0 then
      raise exception 'Contagem não pode ser negativa' using errcode = 'check_violation';
    end if;
    if (e.grupo = 'ceasa' and v_ped is null) or (e.grupo <> 'ceasa' and v_dep is null and v_bar is null) then
      delete from contagem_itens where contagem_id = c.id and insumo_id = e.insumo_id;
    elsif e.grupo = 'ceasa' then
      insert into contagem_itens (contagem_id, insumo_id, deposito, bar, pedir_direto, atualizado_por, atualizado_em)
      values (c.id, e.insumo_id, 0, 0, v_ped, auth.uid(), now())
      on conflict (contagem_id, insumo_id) do update
        set deposito = 0, bar = 0, pedir_direto = excluded.pedir_direto,
            atualizado_por = excluded.atualizado_por, atualizado_em = excluded.atualizado_em;
    else
      insert into contagem_itens (contagem_id, insumo_id, deposito, bar, pedir_direto, atualizado_por, atualizado_em)
      values (c.id, e.insumo_id, coalesce(v_dep, 0), coalesce(v_bar, 0), null, auth.uid(), now())
      on conflict (contagem_id, insumo_id) do update
        set deposito = excluded.deposito, bar = excluded.bar, pedir_direto = null,
            atualizado_por = excluded.atualizado_por, atualizado_em = excluded.atualizado_em;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------ em branco
-- Bebidas ativas com mínimo > 0 ainda sem número nesta contagem (bloqueiam a finalização)
create or replace function public.itens_em_branco(p_contagem uuid)
returns table (insumo_id uuid, insumo text, categoria text, estoque_minimo numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_estab uuid;
begin
  select estabelecimento_id into v_estab from contagens_estoque where id = p_contagem;
  if v_estab is null then raise exception 'Contagem não encontrada' using errcode = 'no_data_found'; end if;
  if not tem_acesso(v_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select e.insumo_id, i.nome, coalesce(cp.nome || ' › ' || ca.nome, ca.nome, 'Sem categoria'), e.estoque_minimo
    from estoque_itens e
    join insumos i on i.id = e.insumo_id
    left join categorias ca on ca.id = i.categoria_id
    left join categorias cp on cp.id = ca.pai_id
   where e.estabelecimento_id = v_estab and e.ativo and e.grupo = 'bebidas' and e.estoque_minimo > 0
     and not exists (select 1 from contagem_itens ci where ci.contagem_id = p_contagem and ci.insumo_id = e.insumo_id)
   order by 3, e.ordem, i.nome;
end $$;

-- Marca como 0 (estoque e bar) as bebidas com mínimo que estão em branco. Devolve quantas.
create or replace function public.zerar_em_branco(p_contagem uuid)
returns int language plpgsql security definer set search_path = public as $$
declare c contagens_estoque; n int;
begin
  c := _contagem_aberta(p_contagem);
  insert into contagem_itens (contagem_id, insumo_id, deposito, bar, atualizado_por, atualizado_em)
  select c.id, b.insumo_id, 0, 0, auth.uid(), now() from itens_em_branco(c.id) b;
  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------ finalizar / descartar
-- Finaliza: recusa enquanto houver bebida com mínimo em branco; depois disso a contagem fica congelada
create or replace function public.finalizar_contagem(p_contagem uuid, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c contagens_estoque; v_branco text; n int;
begin
  c := _contagem_aberta(p_contagem);
  select count(*), string_agg(b.insumo, ', ') into n, v_branco from itens_em_branco(c.id) b;
  if n > 0 then
    raise exception '% % em branco: %. Digite 0 se não tem nenhum.', n,
      case when n = 1 then 'item com mínimo está' else 'itens com mínimo estão' end, v_branco
      using errcode = 'check_violation';
  end if;
  if not exists (select 1 from contagem_itens where contagem_id = c.id) then
    raise exception 'Preencha a contagem de pelo menos um item' using errcode = 'check_violation';
  end if;
  update contagens_estoque
     set status = 'finalizada', finalizada_em = now(), finalizada_por = auth.uid(),
         data = coalesce((data_real at time zone 'America/Sao_Paulo')::date, (now() at time zone 'America/Sao_Paulo')::date),
         observacao = coalesce(nullif(btrim(coalesce(p_obs, '')), ''), observacao)
   where id = c.id;
end $$;

-- Descarta a contagem em andamento (as finalizadas nunca se apagam)
create or replace function public.descartar_contagem(p_contagem uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c contagens_estoque;
begin
  c := _contagem_aberta(p_contagem);
  delete from contagem_itens where contagem_id = c.id;
  delete from contagens_estoque where id = c.id;
end $$;

-- ------------------------------------------------------------ itens para contar
-- Todos os itens ativos da casa com o que já foi digitado na contagem em andamento
-- e o total da última contagem finalizada (referência). Para a tela de contagem.
create or replace function public.itens_da_contagem(p_contagem uuid)
returns table (insumo_id uuid, insumo text, grupo text, categoria text, ordem int, unidade_compra text, pack int,
               uso text, estoque_minimo numeric, contado boolean, deposito numeric, bar numeric, pedir_direto numeric,
               total_anterior numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_estab uuid; v_ant uuid;
begin
  select estabelecimento_id into v_estab from contagens_estoque where id = p_contagem;
  if v_estab is null then raise exception 'Contagem não encontrada' using errcode = 'no_data_found'; end if;
  if not tem_acesso(v_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  select id into v_ant from contagens_estoque
   where estabelecimento_id = v_estab and status = 'finalizada' and id <> p_contagem
   order by data desc, coalesce(finalizada_em, criado_em) desc limit 1;
  return query
  select e.insumo_id, i.nome, e.grupo, coalesce(cp.nome || ' › ' || ca.nome, ca.nome, 'Sem categoria'), e.ordem,
         e.unidade_compra, e.pack, e.uso, e.estoque_minimo,
         ci.insumo_id is not null, ci.deposito, ci.bar, ci.pedir_direto, ant.total
    from estoque_itens e
    join insumos i on i.id = e.insumo_id
    left join categorias ca on ca.id = i.categoria_id
    left join categorias cp on cp.id = ca.pai_id
    left join contagem_itens ci  on ci.contagem_id = p_contagem and ci.insumo_id = e.insumo_id
    left join contagem_itens ant on ant.contagem_id = v_ant and ant.insumo_id = e.insumo_id
   where e.estabelecimento_id = v_estab and e.ativo
   order by case e.grupo when 'bebidas' then 1 when 'copos' then 2 else 3 end, 4, e.ordem, i.nome;
end $$;

-- ------------------------------------------------------------ pedido novo
-- Pedido da ÚLTIMA CONTAGEM FINALIZADA (sem misturar contagens de dias diferentes).
-- bebidas/copos: não contado → pedir 0; contado → max(0, mínimo − total).
-- ceasa: pedir = quantidade digitada. Preço e valor só para quem vê custos (e fora do CEASA).
create or replace function public.pedido_compras(p_estab uuid)
returns table (insumo_id uuid, codigo text, insumo text, grupo text, categoria text, ordem int, unidade_compra text,
               pack int, uso text, conteudo numeric, estoque_minimo numeric,
               contagem_id uuid, data_contagem timestamptz, origem text,
               contado boolean, deposito numeric, bar numeric, total numeric, pedir_direto numeric,
               pedir numeric, zerado boolean, excesso boolean, preco_unidade numeric, valor_estimado numeric)
language plpgsql stable security definer set search_path = public, calc as $$
declare v_custos boolean := pode_ver_custos(p_estab); c contagens_estoque;
begin
  if not tem_acesso(p_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  select * into c from contagens_estoque
   where estabelecimento_id = p_estab and status = 'finalizada'
   order by data desc, coalesce(finalizada_em, criado_em) desc limit 1;
  return query
  with base as (
    select e.insumo_id, i.codigo, i.nome, e.grupo, coalesce(cp.nome || ' › ' || ca.nome, ca.nome, 'Sem categoria') as cat,
           e.ordem, e.unidade_compra, e.pack, e.uso, e.conteudo, e.estoque_minimo as mn,
           ci.insumo_id is not null as contado, ci.deposito, ci.bar, ci.total as tot, ci.pedir_direto,
           case when v_custos and e.grupo <> 'ceasa' and e.conteudo is not null
                then e.conteudo * calc.custo_insumo(e.insumo_id, p_estab) end as preco
      from estoque_itens e
      join insumos i on i.id = e.insumo_id
      left join categorias ca on ca.id = i.categoria_id
      left join categorias cp on cp.id = ca.pai_id
      left join contagem_itens ci on ci.contagem_id = c.id and ci.insumo_id = e.insumo_id
     where e.estabelecimento_id = p_estab and e.ativo
  ), calc_ as (
    select b.*,
           case when b.grupo = 'ceasa' then coalesce(b.pedir_direto, 0)
                when b.contado then greatest(b.mn - b.tot, 0) else 0 end as ped
      from base b
  )
  select x.insumo_id, x.codigo, x.nome, x.grupo, x.cat, x.ordem, x.unidade_compra, x.pack, x.uso, x.conteudo, x.mn,
         c.id, coalesce(c.data_real, c.finalizada_em, c.criado_em), c.origem,
         x.contado,
         case when x.grupo = 'ceasa' then null else x.deposito end,
         case when x.grupo = 'ceasa' then null else x.bar end,
         case when x.grupo = 'ceasa' then null else x.tot end,
         x.pedir_direto, x.ped,
         x.grupo <> 'ceasa' and x.contado and x.mn > 0 and x.tot = 0,
         x.grupo <> 'ceasa' and x.contado and x.mn > 0 and x.tot >= 3 * x.mn and x.tot - x.mn >= 4,
         x.preco,
         case when x.preco is not null and x.ped > 0 then x.ped * x.preco end
    from calc_ x
   order by case x.grupo when 'bebidas' then 1 when 'copos' then 2 else 3 end, x.cat, x.ordem, x.nome;
end $$;

-- ------------------------------------------------------------ o que já existia ignora as em andamento
create or replace function public.pedido_semanal(p_estab uuid)
returns table (insumo_id uuid, insumo text, grupo text, unidade_compra text, conteudo numeric, estoque_minimo numeric,
               deposito numeric, bar numeric, atual numeric, data_contagem date, pedir numeric,
               valor_estimado numeric)
language plpgsql stable security definer set search_path = public, calc as $$
declare v_custos boolean := pode_ver_custos(p_estab);
begin
  if not tem_acesso(p_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  with ult as (
    select distinct on (ci.insumo_id) ci.insumo_id, ci.deposito, ci.bar, ci.total, c.data
      from contagem_itens ci join contagens_estoque c on c.id = ci.contagem_id
     where c.estabelecimento_id = p_estab and c.status = 'finalizada'
     order by ci.insumo_id, c.data desc, c.criado_em desc
  )
  select e.insumo_id, i.nome,
         coalesce(cp.nome || ' › ' || c.nome, c.nome, 'Sem categoria'),
         e.unidade_compra, e.conteudo, e.estoque_minimo,
         u.deposito, u.bar, u.total, u.data,
         greatest(e.estoque_minimo - coalesce(u.total, 0), 0),
         case when v_custos and e.conteudo is not null
              then greatest(e.estoque_minimo - coalesce(u.total, 0), 0) * e.conteudo * calc.custo_insumo(e.insumo_id, p_estab) end
    from estoque_itens e
    join insumos i on i.id = e.insumo_id
    left join categorias c on c.id = i.categoria_id
    left join categorias cp on cp.id = c.pai_id
    left join ult u on u.insumo_id = e.insumo_id
   where e.estabelecimento_id = p_estab and e.ativo
   order by 3, i.nome;
end $$;

create or replace function public.ultimas_contagens(p_estab uuid, p_limite int default 10)
returns table (contagem_id uuid, data date, feita_em timestamptz, responsavel text, observacao text, itens int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not tem_acesso(p_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select c.id, c.data, c.criado_em, coalesce(p.nome, 'Usuário não identificado'), c.observacao,
         (select count(*)::int from contagem_itens ci where ci.contagem_id = c.id)
    from contagens_estoque c
    left join perfis p on p.user_id = c.criado_por
   where c.estabelecimento_id = p_estab and c.status = 'finalizada'
   order by c.data desc, c.criado_em desc
   limit greatest(p_limite, 1);
end $$;

create or replace function public.situacao_pedido_estoque(p_estab uuid)
returns table (contagem_id uuid, feita_em timestamptz, responsavel text, emitido_em timestamptz, emitido_por text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not tem_acesso(p_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select c.id, c.criado_em, coalesce(pc.nome, 'Usuário não identificado'), c.pedido_emitido_em,
         case when c.pedido_emitido_em is not null then coalesce(pe.nome, 'Usuário não identificado') end
    from contagens_estoque c
    left join perfis pc on pc.user_id = c.criado_por
    left join perfis pe on pe.user_id = c.pedido_emitido_por
   where c.estabelecimento_id = p_estab and c.status = 'finalizada'
   order by c.data desc, c.criado_em desc
   limit 1;
end $$;

create or replace function public.marcar_pedido_emitido(p_estab uuid, p_contagem uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(papel_em(p_estab), '') not in ('admin', 'gestor', 'gerente', 'estoquista') then
    raise exception 'Só gestor, gerência ou estoquista emitem o pedido' using errcode = 'insufficient_privilege';
  end if;
  update contagens_estoque
     set pedido_emitido_em = now(), pedido_emitido_por = auth.uid()
   where id = p_contagem and estabelecimento_id = p_estab and status = 'finalizada' and pedido_emitido_em is null;
end $$;

-- Power BI: só contagens finalizadas (mesmas colunas de antes)
do $$ begin
  if exists (select 1 from information_schema.views where table_schema = 'bi' and table_name = 'contagens_estoque') then
    execute $v$
      create or replace view bi.contagens_estoque as
      select ci.id as contagem_item_id, ce.id as contagem_id, ce.data, ce.estabelecimento_id as casa_id,
             ci.insumo_id, ci.deposito, ci.bar, ci.total,
             ei.unidade_compra, ei.estoque_minimo
        from contagem_itens ci
        join contagens_estoque ce on ce.id = ci.contagem_id
        left join estoque_itens ei on ei.estabelecimento_id = ce.estabelecimento_id and ei.insumo_id = ci.insumo_id
       where ce.status = 'finalizada'
    $v$;
  end if;
end $$;

-- ------------------------------------------------------------ permissões
revoke all on function public.iniciar_contagem(uuid), public.gravar_itens_contagem(uuid, jsonb),
  public.itens_em_branco(uuid), public.zerar_em_branco(uuid), public.finalizar_contagem(uuid, text),
  public.descartar_contagem(uuid), public.itens_da_contagem(uuid), public.pedido_compras(uuid) from public;
grant execute on function public.iniciar_contagem(uuid) to authenticated;
grant execute on function public.gravar_itens_contagem(uuid, jsonb) to authenticated;
grant execute on function public.itens_em_branco(uuid) to authenticated;
grant execute on function public.zerar_em_branco(uuid) to authenticated;
grant execute on function public.finalizar_contagem(uuid, text) to authenticated;
grant execute on function public.descartar_contagem(uuid) to authenticated;
grant execute on function public.itens_da_contagem(uuid) to authenticated;
grant execute on function public.pedido_compras(uuid) to authenticated;

-- Sem login não chama nada disto; o ajudante interno nem com login
revoke all on function public._contagem_aberta(uuid) from authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public._contagem_aberta(uuid), public.iniciar_contagem(uuid),
      public.gravar_itens_contagem(uuid, jsonb), public.itens_em_branco(uuid), public.zerar_em_branco(uuid),
      public.finalizar_contagem(uuid, text), public.descartar_contagem(uuid), public.itens_da_contagem(uuid),
      public.pedido_compras(uuid) from anon';
  end if;
end $$;
