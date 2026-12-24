-- =====================================================================
-- 0056 · Pedido de compra: falta contar, caixas, a caminho e recebido
--
-- • Item que nunca foi contado não entra no pedido: aparece em "falta contar".
-- • Item comprado em caixa: o pedido arredonda para caixas inteiras
--   (caixa = campo "pack" do item; 1 = avulso).
-- • Emitir o pedido guarda os itens. O que está a caminho sai do próximo pedido.
-- • Receber (tudo ou parte) soma ao saldo até a próxima contagem.
-- • Pedido sem recebimento há mais de 10 dias deixa de descontar e vira aviso
--   (para um pedido esquecido não travar a compra). Mudar os dias:
--   calc.dias_pedido_a_caminho().
-- Quem pede e recebe: administrador, proprietário, gerência e estoque.
-- As contagens e o pedido antigo continuam guardados. Pode rodar de novo.
-- =====================================================================
begin;

create or replace function calc.dias_pedido_a_caminho() returns int language sql immutable as $$ select 10 $$;

create table if not exists pedidos_compra (
  id                  uuid primary key default gen_random_uuid(),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  situacao            text not null default 'enviado' check (situacao in ('enviado', 'recebido', 'encerrado', 'cancelado')),
  criado_por          uuid default auth.uid(),
  criado_em           timestamptz not null default now(),
  fechado_por         uuid,
  fechado_em          timestamptz
);
create index if not exists pedidos_compra_por_casa on pedidos_compra (estabelecimento_id, criado_em desc);
create table if not exists pedidos_compra_itens (
  id              uuid primary key default gen_random_uuid(),
  pedido_id       uuid not null references pedidos_compra(id),
  insumo_id       uuid not null references insumos(id),
  quantidade      numeric not null check (quantidade > 0),
  unidade_compra  text not null,
  pack            int not null default 1,
  fornecedor      text,
  unique (pedido_id, insumo_id)
);
create table if not exists pedidos_compra_recebimentos (
  id          uuid primary key default gen_random_uuid(),
  pedido_id   uuid not null references pedidos_compra(id),
  insumo_id   uuid not null references insumos(id),
  quantidade  numeric not null check (quantidade > 0),
  criado_por  uuid default auth.uid(),
  criado_em   timestamptz not null default now()
);
create index if not exists pedidos_receb_por_pedido on pedidos_compra_recebimentos (pedido_id, insumo_id);
comment on table pedidos_compra is 'Pedido de compra emitido (bebidas, copos e secos); proteína tem recebimento próprio';

create or replace function public.pode_pedir(p_estab uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(papel_em(p_estab) in ('admin', 'gestor', 'gerente', 'estoquista'), false)
$$;

do $$
declare t text;
begin
  foreach t in array array['pedidos_compra', 'pedidos_compra_itens', 'pedidos_compra_recebimentos'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists leitura on %I', t);
    execute format('revoke all on %I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on %I from anon', t); end if;
    execute format('revoke all on %I from authenticated', t);
    execute format('grant select on %I to authenticated', t);
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I for each row execute function calc.tg_auditar()', t);
  end loop;
end $$;
create policy leitura on pedidos_compra for select using (pode_pedir(estabelecimento_id));
create policy leitura on pedidos_compra_itens for select using (pedido_id in (select p.id from pedidos_compra p));
create policy leitura on pedidos_compra_recebimentos for select using (pedido_id in (select p.id from pedidos_compra p));

-- ---------------------------------------------------------------------
-- O pedido de agora, por item
-- ---------------------------------------------------------------------
create or replace function calc.pedido_itens(p_estab uuid)
returns table (insumo_id uuid, insumo text, grupo text, unidade_compra text, conteudo numeric, estoque_minimo numeric, pack int,
               contado boolean, deposito numeric, bar numeric, atual numeric, data_contagem date,
               recebido numeric, a_caminho numeric, falta numeric, caixas int, pedir numeric)
language plpgsql stable set search_path = public, calc as $$
begin
  return query
  with ult as (
    select distinct on (ci.insumo_id) ci.insumo_id, ci.deposito, ci.bar, ci.total, ci.pedir_direto, c.data,
           coalesce(c.finalizada_em, c.criado_em) as em
      from contagem_itens ci join contagens_estoque c on c.id = ci.contagem_id
     where c.estabelecimento_id = p_estab and c.status = 'finalizada'
     order by ci.insumo_id, c.data desc, c.criado_em desc
  ), rec as (
    select r.insumo_id, sum(r.quantidade) as q
      from pedidos_compra_recebimentos r join pedidos_compra p on p.id = r.pedido_id
      join ult u on u.insumo_id = r.insumo_id and r.criado_em > u.em
     where p.estabelecimento_id = p_estab
     group by r.insumo_id
  ), cam as (
    select i.insumo_id, sum(greatest(i.quantidade - coalesce((select sum(r.quantidade) from pedidos_compra_recebimentos r
                                                               where r.pedido_id = p.id and r.insumo_id = i.insumo_id), 0), 0)) as q
      from pedidos_compra p join pedidos_compra_itens i on i.pedido_id = p.id
     where p.estabelecimento_id = p_estab and p.situacao = 'enviado'
       and p.criado_em > now() - make_interval(days => calc.dias_pedido_a_caminho())
     group by i.insumo_id
  ), base as (
    select e.*, i.nome, coalesce(cp.nome || ' › ' || ca.nome, ca.nome, 'Sem categoria') as cat,
           u.insumo_id is not null as tem, u.deposito as dep, u.bar as b, u.total as tot, u.data as dt,
           coalesce(rec.q, 0) as rec, coalesce(cam.q, 0) as cam,
           case when u.insumo_id is null then 0
                else greatest(case when e.grupo = 'ceasa' and u.pedir_direto is not null then u.pedir_direto
                                   else e.estoque_minimo - u.total end - coalesce(rec.q, 0) - coalesce(cam.q, 0), 0) end as flt
      from estoque_itens e
      join insumos i on i.id = e.insumo_id
      left join categorias ca on ca.id = i.categoria_id
      left join categorias cp on cp.id = ca.pai_id
      left join ult u on u.insumo_id = e.insumo_id
      left join rec on rec.insumo_id = e.insumo_id
      left join cam on cam.insumo_id = e.insumo_id
     where e.estabelecimento_id = p_estab and e.ativo
  ), cx as (
    select x.*, case when x.pack > 1 then ceil(x.flt / x.pack)::int end as ncx from base x
  ), fim as (
    select c.*, case when c.ncx is not null then (c.ncx * c.pack)::numeric else c.flt end as ped from cx c
  )
  select f.insumo_id, f.nome, f.cat, f.unidade_compra, f.conteudo, f.estoque_minimo, f.pack,
         f.tem, f.dep, f.b, f.tot, f.dt, f.rec, f.cam, f.flt, f.ncx, f.ped
    from fim f;
end $$;

create or replace function public.pedido_atual(p_estab uuid)
returns table (insumo_id uuid, insumo text, grupo text, unidade_compra text, conteudo numeric, estoque_minimo numeric, pack int,
               contado boolean, deposito numeric, bar numeric, atual numeric, data_contagem date,
               recebido numeric, a_caminho numeric, falta numeric, caixas int, pedir numeric, valor_estimado numeric)
language plpgsql stable security definer set search_path = public, calc as $$
declare v_custos boolean := pode_ver_custos(p_estab);
begin
  if not tem_acesso(p_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select x.*, case when v_custos and x.conteudo is not null and x.pedir > 0
                   then x.pedir * x.conteudo * calc.custo_insumo(x.insumo_id, p_estab) end
    from calc.pedido_itens(p_estab) x
   order by x.grupo, x.insumo;
end $$;

-- Aviso do menu: a última contagem ainda não virou pedido e existe item para pedir
create or replace function public.pedido_pendente(p_estab uuid) returns boolean
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if not pode_pedir(p_estab) then return false; end if;
  if not exists (select 1 from situacao_pedido_estoque(p_estab) s where s.emitido_em is null) then return false; end if;
  return exists (select 1 from calc.pedido_itens(p_estab) x where x.pedir > 0);
end $$;

-- ---------------------------------------------------------------------
-- Emitir: guarda o que está para pedir agora
-- ---------------------------------------------------------------------
create or replace function public.emitir_pedido(p_estab uuid) returns uuid
language plpgsql security definer set search_path = public, calc as $$
declare v_id uuid; n int;
begin
  if not pode_pedir(p_estab) then
    raise exception 'Só proprietário, gerência ou estoque emitem o pedido' using errcode = 'insufficient_privilege';
  end if;
  -- dois cliques ou duas pessoas ao mesmo tempo: o segundo espera e não repete os itens
  perform pg_advisory_xact_lock(hashtext('pedido:' || p_estab::text));
  insert into pedidos_compra (estabelecimento_id) values (p_estab) returning id into v_id;
  insert into pedidos_compra_itens (pedido_id, insumo_id, quantidade, unidade_compra, pack, fornecedor)
  select v_id, a.insumo_id, a.pedir, a.unidade_compra, a.pack, m.fornecedor
    from pedido_atual(p_estab) a
    left join melhores_fornecedores_estoque(p_estab, 10) m on m.insumo_id = a.insumo_id
   where a.pedir > 0;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Nada para pedir agora' using errcode = 'check_violation'; end if;
  update contagens_estoque set pedido_emitido_em = now(), pedido_emitido_por = auth.uid()
   where estabelecimento_id = p_estab and status = 'finalizada' and pedido_emitido_em is null
     and id = (select s.contagem_id from situacao_pedido_estoque(p_estab) s);
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- Receber: p_itens [{insumo_id, quantidade}] = o que chegou agora.
-- p_encerrar: o que faltou não vem mais (volta para o próximo pedido).
-- ---------------------------------------------------------------------
create or replace function public.receber_pedido(p_pedido uuid, p_itens jsonb, p_encerrar boolean default false) returns text
language plpgsql security definer set search_path = public as $$
declare p pedidos_compra; x jsonb; v_q numeric; v_sit text;
begin
  select * into p from pedidos_compra where id = p_pedido for update;
  if not found or not pode_pedir(p.estabelecimento_id) then
    raise exception 'Pedido não encontrado nesta casa' using errcode = 'insufficient_privilege';
  end if;
  if p.situacao <> 'enviado' then raise exception 'Este pedido já foi fechado' using errcode = 'check_violation'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_itens, '[]')) loop
    v_q := nullif(x ->> 'quantidade', '')::numeric;
    if v_q < 0 then raise exception 'A quantidade não pode ser negativa' using errcode = 'check_violation'; end if;
    continue when coalesce(v_q, 0) = 0;
    insert into pedidos_compra_recebimentos (pedido_id, insumo_id, quantidade)
    select p.id, i.insumo_id, v_q from pedidos_compra_itens i where i.pedido_id = p.id and i.insumo_id = (x ->> 'insumo_id')::uuid;
    if not found then raise exception 'Item fora deste pedido' using errcode = 'check_violation'; end if;
  end loop;
  v_sit := case
    when not exists (select 1 from pedidos_compra_itens i where i.pedido_id = p.id and i.quantidade >
           coalesce((select sum(r.quantidade) from pedidos_compra_recebimentos r where r.pedido_id = p.id and r.insumo_id = i.insumo_id), 0)) then 'recebido'
    when p_encerrar then 'encerrado' else 'enviado' end;
  if v_sit <> 'enviado' then
    update pedidos_compra set situacao = v_sit, fechado_por = auth.uid(), fechado_em = now() where id = p.id;
  end if;
  return v_sit;
end $$;

create or replace function public.cancelar_pedido(p_pedido uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p pedidos_compra;
begin
  select * into p from pedidos_compra where id = p_pedido for update;
  if not found or not pode_pedir(p.estabelecimento_id) then
    raise exception 'Pedido não encontrado nesta casa' using errcode = 'insufficient_privilege';
  end if;
  if p.situacao <> 'enviado' then raise exception 'Este pedido já foi fechado' using errcode = 'check_violation'; end if;
  if exists (select 1 from pedidos_compra_recebimentos where pedido_id = p.id) then
    raise exception 'Parte deste pedido já chegou: use "não vem mais" em vez de cancelar' using errcode = 'check_violation';
  end if;
  update pedidos_compra set situacao = 'cancelado', fechado_por = auth.uid(), fechado_em = now() where id = p.id;
end $$;

-- Pedidos da casa com o andamento
create or replace function public.pedidos_da_casa(p_estab uuid, p_limite int default 10)
returns table (pedido_id uuid, criado_em timestamptz, responsavel text, situacao text, itens int, itens_recebidos int, atrasado boolean)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if not pode_pedir(p_estab) then
    raise exception 'Sem acesso aos pedidos desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select p.id, p.criado_em, coalesce(f.nome, 'Usuário não identificado'), p.situacao, t.n, t.ok,
         p.situacao = 'enviado' and p.criado_em <= now() - make_interval(days => calc.dias_pedido_a_caminho())
    from pedidos_compra p
    left join perfis f on f.user_id = p.criado_por
    cross join lateral (
      select count(*)::int as n, (count(*) filter (where i.quantidade <= coalesce((select sum(r.quantidade) from pedidos_compra_recebimentos r
               where r.pedido_id = p.id and r.insumo_id = i.insumo_id), 0)))::int as ok
        from pedidos_compra_itens i where i.pedido_id = p.id) t
   where p.estabelecimento_id = p_estab
   order by (p.situacao = 'enviado') desc, p.criado_em desc
   limit greatest(p_limite, 1);
end $$;

do $$
declare f text;
begin
  foreach f in array array['pode_pedir(uuid)', 'pedido_atual(uuid)', 'pedido_pendente(uuid)', 'emitir_pedido(uuid)', 'receber_pedido(uuid, jsonb, boolean)',
                           'cancelar_pedido(uuid)', 'pedidos_da_casa(uuid, int)'] loop
    execute format('revoke all on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function public.%s from anon', f); end if;
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;

-- Conferência: deve aparecer "ok"
select case when to_regclass('public.pedidos_compra_recebimentos') is not null and to_regproc('public.emitir_pedido') is not null
            then 'ok' else 'CONFERIR' end as migracao_0056;
