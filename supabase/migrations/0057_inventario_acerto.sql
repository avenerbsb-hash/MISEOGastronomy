-- =====================================================================
-- 0057 · Proteínas: aceitar a diferença do inventário e perda repetida
--
-- • O administrador ou o proprietário aceita a diferença de um corte com um
--   motivo. Isso vira um acerto, guardado com quem e quando: o saldo passa a
--   ser o contado e a mesma falta não aparece no inventário seguinte.
--   Só vale para o inventário mais recente da casa, uma vez por corte.
--   O resultado do inventário continua mostrando a diferença original.
-- • Saída igual (mesmo corte, quantidade e motivo) nas últimas 2 horas pede
--   confirmação, para um toque repetido não baixar o estoque duas vezes.
-- Nada é apagado. Pode rodar de novo.
-- =====================================================================
begin;

create table if not exists acertos_inventario (
  id                  uuid primary key default gen_random_uuid(),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  inventario_id       uuid not null references inventarios_porcoes(id),
  corte_id            uuid not null references cortes_porcionados(id),
  quantidade          numeric not null check (quantidade <> 0),   -- contado − esperado, na unidade do corte
  motivo              text not null check (length(btrim(motivo)) >= 3),
  vale_desde          timestamptz not null,                        -- hora da contagem
  criado_por          uuid default auth.uid(),
  criado_em           timestamptz not null default now(),
  unique (inventario_id, corte_id)
);
comment on table acertos_inventario is 'Diferença de inventário aceita pelo gestor: corrige o saldo de porções';
create index if not exists acertos_inventario_casa on acertos_inventario (estabelecimento_id, corte_id);
alter table acertos_inventario enable row level security;
drop policy if exists leitura on acertos_inventario;
create policy leitura on acertos_inventario for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
revoke all on acertos_inventario from public, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on acertos_inventario from anon; end if;
end $$;
grant select on acertos_inventario to authenticated;
drop trigger if exists auditoria on acertos_inventario;
create trigger auditoria after insert or update or delete on acertos_inventario
  for each row execute function calc.tg_auditar();
drop trigger if exists somente_insercao on acertos_inventario;
create trigger somente_insercao before update or delete on acertos_inventario
  for each row execute function calc.tg_somente_insercao();

-- Saldo com os acertos: sobra entra nas entradas, falta entra nas saídas.
-- "vale_desde < momento": o próprio inventário continua mostrando a diferença que ele achou.
create or replace function calc.saldo_porcoes(p_estab uuid, p_momento timestamptz, p_vendas_ate date)
returns table (corte_id uuid, entradas numeric, saidas numeric, vendas numeric, saldo numeric)
language sql stable security definer set search_path = public, calc as $$
  with a as (
    select x.corte_id, sum(greatest(x.quantidade, 0)) mais, sum(greatest(-x.quantidade, 0)) menos from acertos_inventario x
     where x.estabelecimento_id = p_estab and x.vale_desde < p_momento group by 1
  ), e as (
    select m.corte_id, sum(m.quantidade) q from movimentos_porcoes m
     where m.estabelecimento_id = p_estab and m.criado_em <= p_momento group by 1
  ), s as (
    select x.corte_id, sum(x.quantidade) q from saidas_porcoes x
     where x.estabelecimento_id = p_estab and x.registrado_em <= p_momento
       and (x.cancelada_em is null or x.cancelada_em > p_momento) group by 1
  ), v as (
    select b.corte_id, sum(b.quantidade) q from calc.baixas_vendas_porcoes(p_estab, p_vendas_ate) b group by 1
  ), c as (select corte_id from e union select corte_id from s union select corte_id from v union select corte_id from a),
  t as (
    select c.corte_id, coalesce(e.q, 0) + coalesce(a.mais, 0) as ent, coalesce(s.q, 0) + coalesce(a.menos, 0) as sai, coalesce(v.q, 0) as ven
      from c left join e using (corte_id) left join s using (corte_id) left join v using (corte_id) left join a using (corte_id)
  )
  select t.corte_id, t.ent, t.sai, t.ven, t.ent - t.sai - t.ven from t
$$;

create or replace function public.aceitar_diferenca_inventario(p_inventario uuid, p_cortes uuid[], p_motivo text) returns int
language plpgsql security definer set search_path = public, calc as $$
declare i inventarios_porcoes; n int; v_pedidos int := cardinality(array(select distinct unnest(p_cortes)));
begin
  select * into i from inventarios_porcoes where id = p_inventario;
  if i.id is null then raise exception 'Inventário não encontrado' using errcode = 'no_data_found'; end if;
  perform calc.exigir_gestor_casa(i.estabelecimento_id);
  if coalesce(v_pedidos, 0) = 0 then raise exception 'Escolha pelo menos um corte' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Explique a diferença (o que houve)' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtext('acerto:' || i.estabelecimento_id::text));
  if exists (select 1 from inventarios_porcoes x where x.estabelecimento_id = i.estabelecimento_id and x.contado_em > i.contado_em) then
    raise exception 'Já existe um inventário mais novo: aceite a diferença nele' using errcode = 'check_violation';
  end if;
  if exists (select 1 from acertos_inventario a where a.inventario_id = i.id and a.corte_id = any(p_cortes)) then
    raise exception 'A diferença deste corte já foi aceita' using errcode = 'unique_violation';
  end if;
  -- a mesma conta da tela de resultado (exige as vendas do dia)
  insert into acertos_inventario (estabelecimento_id, inventario_id, corte_id, quantidade, motivo, vale_desde)
  select i.estabelecimento_id, i.id, r.corte_id, r.diferenca, left(btrim(p_motivo), 500), i.contado_em
    from inventario_porcionados_resultado(i.id) r
   where r.corte_id = any(p_cortes) and r.contado is not null and r.diferenca <> 0;
  get diagnostics n = row_count;
  if n <> v_pedidos then
    raise exception 'Só dá para aceitar corte contado e com diferença. Atualize a tela e tente de novo' using errcode = 'check_violation';
  end if;
  return n;
end $$;

-- A lista de inventários conta só as diferenças ainda sem explicação
do $$
declare v text := pg_get_functiondef('public.inventarios_porcionados_lista(uuid, integer)'::regprocedure);
        a text := 'where coalesce(x.quantidade, 0) <> coalesce(s.saldo, 0)';
begin
  if v like '%acertos_inventario%' then return; end if;
  if position(a in v) = 0 then raise exception 'inventarios_porcionados_lista diferente do esperado'; end if;
  execute replace(v, a, a || '
                       and not exists (select 1 from acertos_inventario ac where ac.inventario_id = i.id and ac.corte_id = coalesce(x.corte_id, s.corte_id))');
end $$;

-- Saída repetida pede confirmação
do $$
declare v text; a text := '  insert into saidas_porcoes (estabelecimento_id, corte_id, quantidade, motivo, observacao)';
begin
  if to_regprocedure('public.registrar_saida_porcionados(uuid, uuid, numeric, text, text)') is null then return; end if;
  v := pg_get_functiondef('public.registrar_saida_porcionados(uuid, uuid, numeric, text, text)'::regprocedure);
  if position(a in v) = 0 or position('p_observacao text)' in v) = 0 then raise exception 'registrar_saida_porcionados diferente do esperado'; end if;
  v := replace(v, 'p_observacao text)', 'p_observacao text, p_confirmar boolean DEFAULT false)');
  v := replace(v, a, '  perform pg_advisory_xact_lock(hashtext(''saida:'' || p_estab::text || p_corte::text));
  if not coalesce(p_confirmar, false) and exists (
    select 1 from saidas_porcoes x
     where x.estabelecimento_id = p_estab and x.corte_id = p_corte and x.quantidade = p_quantidade and x.motivo = p_motivo
       and x.cancelada_em is null and x.registrado_em > now() - interval ''2 hours'') then
    raise exception ''Já existe uma saída igual (mesmo corte, quantidade e motivo) nas últimas 2 horas. Se for outra, volte, abra uma nova saída e marque a confirmação''
      using errcode = ''check_violation'';
  end if;
' || a);
  drop function public.registrar_saida_porcionados(uuid, uuid, numeric, text, text);
  execute v;
end $$;

do $$
declare f text;
begin
  foreach f in array array['aceitar_diferenca_inventario(uuid, uuid[], text)', 'registrar_saida_porcionados(uuid, uuid, numeric, text, text, boolean)'] loop
    execute format('revoke all on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function public.%s from anon', f); end if;
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;

-- Conferência: deve aparecer "ok"
select case when to_regclass('public.acertos_inventario') is not null
             and to_regprocedure('public.registrar_saida_porcionados(uuid, uuid, numeric, text, text, boolean)') is not null
            then 'ok' else 'CONFERIR' end as migracao_0057;
