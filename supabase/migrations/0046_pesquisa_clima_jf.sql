-- =====================================================================
-- 0046 — Pesquisa de clima do Grupo JF+ (sem login, um link por casa)
-- • clima_jf_links: um código por casa. O link nasce FECHADO; só recebe
--   respostas depois de aberto (ativo = true) e para quando for fechado.
-- • clima_jf_respostas: as respostas, com a casa do link. NÃO guarda usuário,
--   data, hora nem aparelho.
-- • Quem responde não lê nada: as tabelas ficam trancadas e só as duas funções
--   abaixo atendem quem não tem login. Cada uma confere o código do link.
-- • Limite de envios por casa e por dia, contra abuso do link.
-- Nenhuma tabela existente muda. Pode rodar de novo.
-- =====================================================================

create table if not exists clima_jf_links (
  unidade     uuid primary key references estabelecimentos(id),
  codigo      text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  ativo       boolean not null default false,
  limite_dia  int not null default 150 check (limite_dia > 0),
  dia         date,                           -- contador do limite: só o dia corrente
  envios_dia  int not null default 0
);

create table if not exists clima_jf_respostas (
  envio      uuid primary key,                -- aleatório, criado no aparelho: evita gravar duas vezes o mesmo envio
  unidade    uuid not null references estabelecimentos(id),
  respostas  jsonb not null
);
create index if not exists clima_jf_respostas_unidade on clima_jf_respostas (unidade);

alter table clima_jf_links enable row level security;
alter table clima_jf_respostas enable row level security;

-- Nome da casa do link; nulo se o código não existe ou a pesquisa está fechada
create or replace function public.clima_jf_casa(p_codigo text) returns text
language sql stable security definer set search_path = '' as $$
  select e.nome
    from public.clima_jf_links l
    join public.estabelecimentos e on e.id = l.unidade and e.ativo
   where l.codigo = p_codigo and l.ativo
$$;

-- Recebe um envio. Devolve: ok · fechada · limite · invalida
create or replace function public.receber_clima_jf(p_codigo text, p_id uuid, p_dados jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare
  l public.clima_jf_links;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  k text;
  v jsonb;
begin
  -- trava a linha da casa: o limite vale mesmo com envios ao mesmo tempo
  select x.* into l
    from public.clima_jf_links x
    join public.estabelecimentos e on e.id = x.unidade and e.ativo
   where x.codigo = p_codigo and x.ativo
     for update of x;
  if not found then return 'fechada'; end if;

  if p_id is null or p_dados is null or jsonb_typeof(p_dados) <> 'object'
     or octet_length(p_dados::text) > 40000
     or (p_dados - 'setor') = '{}'::jsonb then return 'invalida'; end if;
  for k, v in select * from jsonb_each(p_dados) loop
    if k in ('satisfacao','ritmo','pico','divisao','turnos','setores','treinamento','chefia','alinhamento','escuta','retorno',
             'renda','comissao','salario_data','comissao_data','escala','descanso','material','reconhecimento','crescer') then
      if v::text !~ '^(10|[0-9]|"Não se aplica")$' then return 'invalida'; end if;
    elsif k = 'prioridades' then
      if jsonb_typeof(v) <> 'array' then return 'invalida'; end if;
      if jsonb_array_length(v) not between 1 and 3 or exists (
        select 1 from jsonb_array_elements(v) x(item) where jsonb_typeof(item) <> 'string' or length(item::text) > 80
      ) then return 'invalida'; end if;
    elsif k in ('setor','manter','desgaste','reforco','comunicacao','gestao','faixa','recursos','ficar','saida','motivo','livre') then
      if jsonb_typeof(v) <> 'string' or length(trim(v #>> '{}')) not between 1 and 600 then return 'invalida'; end if;
    else
      return 'invalida';
    end if;
  end loop;

  -- repetição do mesmo envio (a internet caiu antes da confirmação): confirma sem gravar nem contar de novo
  if exists (select 1 from public.clima_jf_respostas r where r.envio = p_id) then
    return case when exists (select 1 from public.clima_jf_respostas r
                              where r.envio = p_id and r.unidade = l.unidade and r.respostas = p_dados)
                then 'ok' else 'invalida' end;
  end if;

  if l.dia = v_hoje and l.envios_dia >= l.limite_dia then return 'limite'; end if;

  insert into public.clima_jf_respostas (envio, unidade, respostas) values (p_id, l.unidade, p_dados);
  update public.clima_jf_links x
     set dia = v_hoje, envios_dia = case when l.dia = v_hoje then l.envios_dia + 1 else 1 end
   where x.unidade = l.unidade;
  return 'ok';
end $$;

revoke all on clima_jf_links, clima_jf_respostas from public, authenticated;
revoke all on function public.clima_jf_casa(text), public.receber_clima_jf(text, uuid, jsonb) from public, authenticated;
do $$ begin
  -- o papel "anon" só existe no Supabase
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.clima_jf_links, public.clima_jf_respostas from anon';
    execute 'grant execute on function public.clima_jf_casa(text), public.receber_clima_jf(text, uuid, jsonb) to anon';
  end if;
end $$;
