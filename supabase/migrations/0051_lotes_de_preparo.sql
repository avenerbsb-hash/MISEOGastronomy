-- =====================================================================
-- 0051 · Módulo 03: baixa de massas e recheios pelo lote produzido
--
-- Coxinha, croqueta, pastel, feijoada: a carne vai numa massa ou recheio
-- feito em lote e não sai por porção vendida.
-- 1. Receita do preparo: quanto de cada corte entra em 1 lote
--    (cadastro da nutrição ou do proprietário).
-- 2. Lote produzido: a nutrição informa o que foi usado de verdade; o
--    estoque baixa na hora. Fica guardado o previsto pela receita.
--    A cozinha continua sem registrar saída (0044).
-- 3. A baixa usa saidas_porcoes (motivo "preparo"), então saldo, lotes e
--    inventário cego já consideram. Não conta como perda no painel.
-- 4. Correção de acesso: quem não tem acesso à casa passava pela checagem
--    de "só o proprietário" em cortes, pratos, ligações e cancelamento.
-- Depende da 0050. Pode rodar de novo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------
create table if not exists preparos_porcionados (
  id                 uuid primary key default gen_random_uuid(),
  estabelecimento_id uuid not null references estabelecimentos(id),
  nome               text not null check (length(btrim(nome)) between 2 and 120),
  rendimento_g       numeric check (rendimento_g > 0),        -- peso pronto de 1 lote (opcional)
  ativo              boolean not null default true,
  criado_por         uuid default auth.uid(),
  criado_em          timestamptz not null default now()
);
create unique index if not exists preparos_porcionados_unico on preparos_porcionados (estabelecimento_id, lower(btrim(nome)));

create table if not exists preparos_porcionados_itens (
  preparo_id  uuid not null references preparos_porcionados(id) on delete cascade,
  corte_id    uuid not null references cortes_porcionados(id),
  quantidade  numeric not null check (quantidade > 0),         -- por lote, na unidade do corte (gramas quando a peso)
  primary key (preparo_id, corte_id)
);

create table if not exists lotes_preparo (
  id                  uuid primary key default gen_random_uuid(),
  numero              bigint generated always as identity,
  estabelecimento_id  uuid not null references estabelecimentos(id),
  preparo_id          uuid not null references preparos_porcionados(id),
  lotes               numeric not null check (lotes > 0 and lotes <= 100),
  peso_pronto_g       numeric check (peso_pronto_g > 0),
  observacao          text check (length(observacao) <= 500),
  registrado_por      uuid not null default auth.uid(),
  registrado_em       timestamptz not null default now(),
  cancelada_por       uuid,
  cancelada_em        timestamptz,
  motivo_cancelamento text,
  check ((cancelada_em is null) = (motivo_cancelamento is null))
);
create index if not exists lotes_preparo_casa on lotes_preparo (estabelecimento_id, registrado_em);

alter table saidas_porcoes
  add column if not exists lote_preparo_id uuid references lotes_preparo(id),
  add column if not exists prevista numeric check (prevista >= 0);
create index if not exists saidas_porcoes_lote_preparo on saidas_porcoes (lote_preparo_id) where lote_preparo_id is not null;
alter table saidas_porcoes drop constraint if exists saidas_porcoes_motivo_check;
alter table saidas_porcoes add constraint saidas_porcoes_motivo_check
  check (motivo in ('vencimento', 'perda', 'refeicao_equipe', 'cortesia', 'outro', 'preparo'));
alter table saidas_porcoes drop constraint if exists saidas_porcoes_preparo_check;
alter table saidas_porcoes add constraint saidas_porcoes_preparo_check check ((motivo = 'preparo') = (lote_preparo_id is not null));

do $$
declare t text;
begin
  foreach t in array array['preparos_porcionados', 'preparos_porcionados_itens', 'lotes_preparo'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists leitura on %I', t);
    execute format('revoke all on %I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on %I from anon', t); end if;
    execute format('grant select on %I to authenticated', t);
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I
                    for each row execute function calc.tg_auditar()', t);
  end loop;
end $$;
create policy leitura on preparos_porcionados for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
create policy leitura on lotes_preparo for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
create policy leitura on preparos_porcionados_itens for select using (
  exists (select 1 from preparos_porcionados p where p.id = preparo_id
           and (tem_funcao(p.estabelecimento_id, 'nutricao') or pode_ver_custos(p.estabelecimento_id))));

-- ---------------------------------------------------------------------
-- 2. Receitas dos preparos
-- ---------------------------------------------------------------------
-- Cria ou altera e substitui a composição. p_itens: [{corte_id, quantidade}]
create or replace function public.salvar_preparo_porcionados(p_id uuid, p_estab uuid, p_nome text, p_rendimento_g numeric,
                                                             p_itens jsonb, p_ativo boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; n int;
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao')
                                     or coalesce(papel_em(p_estab) in ('admin', 'gestor'), false)) then
    raise exception 'Só a nutrição ou o proprietário cadastra os preparos' using errcode = 'insufficient_privilege';
  end if;
  if length(btrim(coalesce(p_nome, ''))) < 2 then raise exception 'Informe o nome do preparo' using errcode = 'check_violation'; end if;
  if p_rendimento_g <= 0 then raise exception 'O rendimento precisa ser maior que zero' using errcode = 'check_violation'; end if;
  if exists (select 1 from preparos_porcionados p where p.estabelecimento_id = p_estab
              and lower(btrim(p.nome)) = lower(btrim(p_nome)) and p.id is distinct from p_id) then
    raise exception 'Já existe um preparo com este nome' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_itens, '[]')) x
      left join cortes_porcionados c on c.id = (x->>'corte_id')::uuid
     where c.id is null or not (c.estabelecimento_id is null or c.estabelecimento_id = p_estab)
        or coalesce((x->>'quantidade')::numeric, 0) <= 0
        or (c.controle <> 'peso' and (x->>'quantidade')::numeric <> trunc((x->>'quantidade')::numeric))) then
    raise exception 'Receita inválida: corte de outra casa ou quantidade inválida (porções e unidades são inteiras)' using errcode = 'check_violation';
  end if;
  if p_id is null then
    insert into preparos_porcionados (estabelecimento_id, nome, rendimento_g, ativo)
    values (p_estab, btrim(p_nome), p_rendimento_g, coalesce(p_ativo, true)) returning id into v_id;
  else
    update preparos_porcionados set nome = btrim(p_nome), rendimento_g = p_rendimento_g, ativo = coalesce(p_ativo, true)
     where id = p_id and estabelecimento_id = p_estab returning id into v_id;
    if v_id is null then raise exception 'Preparo não encontrado' using errcode = 'no_data_found'; end if;
    delete from preparos_porcionados_itens where preparo_id = v_id;
  end if;
  insert into preparos_porcionados_itens (preparo_id, corte_id, quantidade)
  select v_id, (x->>'corte_id')::uuid, sum((x->>'quantidade')::numeric)
    from jsonb_array_elements(coalesce(p_itens, '[]')) x group by 2;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Informe pelo menos um corte no preparo' using errcode = 'check_violation'; end if;
  return v_id;
end $$;

-- Receitas da casa, com o saldo de cada corte (para avisar quando o lote pede mais do que há)
create or replace function public.preparos_porcionados_lista(p_estab uuid, p_so_ativos boolean default false)
returns table (id uuid, nome text, rendimento_g numeric, ativo boolean, itens jsonb)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)) then
    raise exception 'Os preparos são da nutrição e da gerência' using errcode = 'insufficient_privilege';
  end if;
  return query
  with s as (select * from calc.saldo_porcoes(p_estab, now(), calc.hoje_casa()))
  select p.id, p.nome, p.rendimento_g, p.ativo,
         jsonb_agg(jsonb_build_object('corte_id', k.id, 'nome', k.nome, 'controle', k.controle, 'gramatura_g', k.gramatura_g,
                                      'quantidade', i.quantidade, 'saldo', coalesce(s.saldo, 0)) order by k.nome, k.gramatura_g)
    from preparos_porcionados p
    join preparos_porcionados_itens i on i.preparo_id = p.id
    join cortes_porcionados k on k.id = i.corte_id
    left join s on s.corte_id = k.id
   where p.estabelecimento_id = p_estab and (p.ativo or not coalesce(p_so_ativos, false))
   group by p.id
   order by not p.ativo, p.nome;
end $$;

-- ---------------------------------------------------------------------
-- 3. Lotes produzidos
-- ---------------------------------------------------------------------
-- p_itens: o que foi usado de verdade, [{corte_id, quantidade}], todos os cortes da receita (0 = não usou)
create or replace function public.registrar_lote_preparo(p_estab uuid, p_preparo uuid, p_lotes numeric, p_peso_pronto_g numeric,
                                                         p_itens jsonb, p_observacao text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare p preparos_porcionados; v_id uuid; v_numero bigint; n int;
begin
  if auth.uid() is not null and not tem_funcao(p_estab, 'nutricao') then
    raise exception 'Só a nutrição registra os lotes de preparo' using errcode = 'insufficient_privilege';
  end if;
  select * into p from preparos_porcionados where id = p_preparo and estabelecimento_id = p_estab for share;
  if p.id is null or not p.ativo then raise exception 'Preparo não encontrado ou inativo' using errcode = 'check_violation'; end if;
  if coalesce(p_lotes, 0) <= 0 or p_lotes > 100 then
    raise exception 'Informe quantos lotes foram feitos (até 100)' using errcode = 'check_violation';
  end if;
  if p_peso_pronto_g <= 0 then raise exception 'O peso pronto precisa ser maior que zero' using errcode = 'check_violation'; end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' then
    raise exception 'Informe quanto foi usado de cada corte' using errcode = 'check_violation';
  end if;
  if exists (select 1 from jsonb_array_elements(p_itens) x group by x->>'corte_id' having count(*) > 1) then
    raise exception 'Corte repetido no lote' using errcode = 'check_violation';
  end if;
  if exists (select 1 from jsonb_array_elements(p_itens) x
              where not exists (select 1 from preparos_porcionados_itens i where i.preparo_id = p.id and i.corte_id = (x->>'corte_id')::uuid)) then
    raise exception 'Há corte que não é da receita deste preparo' using errcode = 'check_violation';
  end if;
  if exists (select 1 from preparos_porcionados_itens i
              left join jsonb_array_elements(p_itens) x on (x->>'corte_id')::uuid = i.corte_id
              where i.preparo_id = p.id and (x->>'quantidade') is null) then
    raise exception 'Informe todos os cortes da receita (0 se não usou)' using errcode = 'check_violation';
  end if;
  if exists (select 1 from jsonb_array_elements(p_itens) x join cortes_porcionados c on c.id = (x->>'corte_id')::uuid
              where (x->>'quantidade')::numeric < 0
                 or (c.controle <> 'peso' and (x->>'quantidade')::numeric <> trunc((x->>'quantidade')::numeric))) then
    raise exception 'Quantidade inválida: porções e unidades são números inteiros' using errcode = 'check_violation';
  end if;

  insert into lotes_preparo (estabelecimento_id, preparo_id, lotes, peso_pronto_g, observacao)
  values (p_estab, p.id, p_lotes, p_peso_pronto_g, nullif(left(btrim(coalesce(p_observacao, '')), 500), ''))
  returning id, numero into v_id, v_numero;
  insert into saidas_porcoes (estabelecimento_id, corte_id, quantidade, motivo, observacao, lote_preparo_id, prevista)
  select p_estab, i.corte_id, (x->>'quantidade')::numeric, 'preparo', format('Lote nº %s de %s', v_numero, p.nome), v_id, i.quantidade * p_lotes
    from preparos_porcionados_itens i join jsonb_array_elements(p_itens) x on (x->>'corte_id')::uuid = i.corte_id
   where i.preparo_id = p.id and (x->>'quantidade')::numeric > 0;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'O lote precisa usar pelo menos um corte' using errcode = 'check_violation'; end if;
  return v_id;
end $$;

-- Lançado por engano: cancela o lote e devolve tudo ao estoque (fica registrado)
create or replace function public.cancelar_lote_preparo(p_lote uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare l lotes_preparo; v_motivo text := left(btrim(coalesce(p_motivo, '')), 500);
begin
  select * into l from lotes_preparo where id = p_lote for update;
  if l.id is null then raise exception 'Lote não encontrado' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not (tem_funcao(l.estabelecimento_id, 'nutricao')
                                     or coalesce(papel_em(l.estabelecimento_id) in ('admin', 'gestor'), false)) then
    raise exception 'Só a nutrição ou o proprietário cancela lotes' using errcode = 'insufficient_privilege';
  end if;
  if l.cancelada_em is not null then raise exception 'Lote já cancelado' using errcode = 'check_violation'; end if;
  if length(v_motivo) < 3 then raise exception 'Informe o motivo do cancelamento' using errcode = 'check_violation'; end if;
  update lotes_preparo set cancelada_em = now(), cancelada_por = auth.uid(), motivo_cancelamento = v_motivo where id = l.id;
  update saidas_porcoes set cancelada_em = now(), cancelada_por = auth.uid(), motivo_cancelamento = v_motivo
   where lote_preparo_id = l.id and cancelada_em is null;
end $$;

create or replace function public.lotes_preparo_lista(p_estab uuid, p_dias int default 30)
returns table (id uuid, numero bigint, preparo text, lotes numeric, peso_pronto_g numeric, rendimento_previsto_g numeric,
               observacao text, registrado_em timestamptz, registrado_por text,
               cancelada_em timestamptz, cancelada_por text, motivo_cancelamento text, itens jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)) then
    raise exception 'Os lotes de preparo são da nutrição e da gerência' using errcode = 'insufficient_privilege';
  end if;
  return query
  select l.id, l.numero, p.nome, l.lotes, l.peso_pronto_g, p.rendimento_g * l.lotes, l.observacao, l.registrado_em, pr.nome,
         l.cancelada_em, pc.nome, l.motivo_cancelamento,
         (select jsonb_agg(jsonb_build_object('nome', k.nome, 'controle', k.controle, 'gramatura_g', k.gramatura_g,
                                              'quantidade', s.quantidade, 'prevista', s.prevista) order by k.nome, k.gramatura_g)
            from saidas_porcoes s join cortes_porcionados k on k.id = s.corte_id where s.lote_preparo_id = l.id)
    from lotes_preparo l
    join preparos_porcionados p on p.id = l.preparo_id
    left join perfis pr on pr.user_id = l.registrado_por
    left join perfis pc on pc.user_id = l.cancelada_por
   where l.estabelecimento_id = p_estab
     and l.registrado_em >= now() - make_interval(days => greatest(coalesce(p_dias, 30), 1))
   order by l.registrado_em desc;
end $$;

-- ---------------------------------------------------------------------
-- 4. Funções que já existiam: o lote de preparo não é perda nem saída avulsa
-- ---------------------------------------------------------------------
create or replace function public.cancelar_saida_porcionados(p_saida uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, calc as $$
declare s saidas_porcoes;
begin
  select * into s from saidas_porcoes where id = p_saida for update;
  if s.id is null then raise exception 'Saída não encontrada' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not (tem_funcao(s.estabelecimento_id, 'nutricao') or eh_admin()
                                     or coalesce(papel_em(s.estabelecimento_id) in ('admin', 'gestor'), false)) then
    raise exception 'Só a nutrição ou o proprietário cancelam saídas' using errcode = 'insufficient_privilege';
  end if;
  if s.lote_preparo_id is not null then
    raise exception 'Esta saída é de um lote de preparo: cancele o lote inteiro' using errcode = 'check_violation';
  end if;
  if s.cancelada_em is not null then raise exception 'Saída já cancelada' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo do cancelamento' using errcode = 'check_violation';
  end if;
  update saidas_porcoes set cancelada_em = now(), cancelada_por = auth.uid(), motivo_cancelamento = left(btrim(p_motivo), 500)
   where id = p_saida;
end $$;

create or replace function public.saidas_porcionados_lista(p_estab uuid, p_dias int default 30)
returns table (id uuid, numero bigint, registrado_em timestamptz, corte_id uuid, corte text, controle text, gramatura_g numeric,
               quantidade numeric, motivo text, observacao text, registrado_por text,
               cancelada_em timestamptz, cancelada_por text, motivo_cancelamento text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)) then
    raise exception 'Sem acesso às saídas desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select x.id, x.numero, x.registrado_em, c.id, c.nome, c.controle, c.gramatura_g, x.quantidade, x.motivo, x.observacao,
         pr.nome, x.cancelada_em, pc.nome, x.motivo_cancelamento
    from saidas_porcoes x
    join cortes_porcionados c on c.id = x.corte_id
    left join perfis pr on pr.user_id = x.registrado_por
    left join perfis pc on pc.user_id = x.cancelada_por
   where x.estabelecimento_id = p_estab
     and x.lote_preparo_id is null
     and x.registrado_em >= now() - make_interval(days => greatest(coalesce(p_dias, 30), 1))
   order by x.registrado_em desc;
end $$;

create or replace function public.perdas_porcoes_periodo(p_estab uuid, p_de date, p_ate date)
returns table (origem text, motivo text, corte_id uuid, corte text, controle text, quantidade numeric,
               peso_g numeric, valor numeric, referencia text)
language plpgsql stable security definer set search_path = public, calc as $$
declare inv inventarios_porcoes;
begin
  if auth.uid() is not null and not pode_ver_custos(p_estab) then
    raise exception 'As perdas em R$ são da gerência' using errcode = 'insufficient_privilege';
  end if;

  return query
  select 'saida'::text, s.motivo, k.id, k.nome, k.controle, sum(s.quantidade),
         sum(calc.peso_corte_g(k.controle, k.gramatura_g, s.quantidade, null)),
         sum(calc.peso_corte_g(k.controle, k.gramatura_g, s.quantidade, null) * calc.custo_g_corte(k.id, p_estab, s.registrado_em)),
         null::text
    from saidas_porcoes s join cortes_porcionados k on k.id = s.corte_id
   where s.estabelecimento_id = p_estab and s.cancelada_em is null and s.lote_preparo_id is null
     and (s.registrado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by s.motivo, k.id, k.nome, k.controle;

  -- o último inventário do período cujas vendas já chegaram
  select * into inv from inventarios_porcoes i
   where i.estabelecimento_id = p_estab
     and (i.contado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
     and exists (select 1 from vendas_produtos vp where vp.estabelecimento_id = p_estab and vp.data_fim >= i.vendas_ate)
   order by i.contado_em desc limit 1;
  if inv.id is null then return; end if;

  return query
  select 'inventario'::text, case when r.diferenca < 0 then 'falta' else 'sobra' end, r.corte_id, r.corte, r.controle,
         r.diferenca, calc.peso_corte_g(r.controle, r.gramatura_g, r.diferenca, null),
         calc.peso_corte_g(r.controle, r.gramatura_g, r.diferenca, null) * calc.custo_g_corte(r.corte_id, p_estab, inv.contado_em),
         'Inventário nº ' || inv.numero || ' de ' || to_char(inv.contado_em at time zone 'America/Sao_Paulo', 'DD/MM')
    from public.inventario_porcionados_resultado(inv.id) r
   where r.diferenca <> 0;
end $$;

-- ---------------------------------------------------------------------
-- 5. Correção de acesso (0037 e 0038): papel_em devolve nulo para quem não
--    tem acesso à casa, e "não (… ou nulo)" não barrava. Só essa condição muda.
-- ---------------------------------------------------------------------
do $$
declare f record; v_nova text;
begin
  for f in select p.oid from pg_proc p
            where p.oid in ('calc.exigir_gestor_casa(uuid)'::regprocedure,
                            'public.salvar_prato_porcionados(uuid, uuid, text, boolean, jsonb, boolean)'::regprocedure)
               or (p.pronamespace = 'public'::regnamespace and p.proname = 'salvar_corte')
  loop
    v_nova := regexp_replace(pg_get_functiondef(f.oid),
      'or papel_em\(p_estab\) in \(''admin'', ''gestor''\)', 'or coalesce(papel_em(p_estab) in (''admin'', ''gestor''), false)', 'g');
    v_nova := regexp_replace(v_nova,
      'or \(p_estab is not null and papel_em\(p_estab\) in \(''admin'', ''gestor''\)\)',
      'or (p_estab is not null and coalesce(papel_em(p_estab) in (''admin'', ''gestor''), false))', 'g');
    if v_nova !~ 'coalesce\(papel_em\(p_estab\)' then
      raise exception 'Não consegui corrigir a checagem de %', f.oid::regprocedure;
    end if;
    execute v_nova;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 6. Permissões
-- ---------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'salvar_preparo_porcionados(uuid, uuid, text, numeric, jsonb, boolean)', 'preparos_porcionados_lista(uuid, boolean)',
    'registrar_lote_preparo(uuid, uuid, numeric, numeric, jsonb, text)', 'cancelar_lote_preparo(uuid, text)',
    'lotes_preparo_lista(uuid, int)'] loop
    execute format('revoke all on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function public.%s from anon', f); end if;
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
