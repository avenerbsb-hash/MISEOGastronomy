-- =====================================================================
-- 0039 — Rascunhos das telas em etapas
-- Cada etapa concluída de um fluxo (produção do açougue, conferência,
-- inventário…) é salva como rascunho da própria pessoa, para continuar
-- depois, inclusive em outro aparelho. Só quem escreveu vê o rascunho.
-- Ao finalizar o fluxo, o rascunho é apagado. Rascunhos parados há mais
-- de 14 dias são descartados. Pode rodar de novo.
-- =====================================================================

create table if not exists rascunhos (
  user_id             uuid not null default auth.uid(),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  tipo                text not null check (tipo ~ '^[a-z_]{3,30}$'),
  chave               text not null default '' check (length(chave) <= 80),  -- ex.: id da produção conferida
  dados               jsonb not null check (jsonb_typeof(dados) = 'object' and length(dados::text) <= 200000),
  etapa               int not null default 0 check (etapa between 0 and 200),
  atualizado_em       timestamptz not null default now(),
  primary key (user_id, estabelecimento_id, tipo, chave)
);
alter table rascunhos enable row level security;
drop policy if exists leitura on rascunhos;
create policy leitura on rascunhos for select using (user_id = auth.uid());
revoke all on rascunhos from public;
grant select on rascunhos to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on rascunhos from anon';
  end if;
end $$;

create or replace function public.salvar_rascunho(p_estab uuid, p_tipo text, p_chave text, p_dados jsonb, p_etapa int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Entre no sistema para salvar' using errcode = 'insufficient_privilege'; end if;
  if papel_em(p_estab) is null and not eh_admin() then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  delete from rascunhos where user_id = auth.uid() and atualizado_em < now() - interval '14 days';
  insert into rascunhos (user_id, estabelecimento_id, tipo, chave, dados, etapa)
  values (auth.uid(), p_estab, p_tipo, coalesce(p_chave, ''), coalesce(p_dados, '{}'::jsonb), greatest(coalesce(p_etapa, 0), 0))
  on conflict (user_id, estabelecimento_id, tipo, chave) do update
     set dados = excluded.dados, etapa = excluded.etapa, atualizado_em = now();
end $$;

create or replace function public.apagar_rascunho(p_estab uuid, p_tipo text, p_chave text)
returns void language sql security definer set search_path = public as $$
  delete from rascunhos where user_id = auth.uid() and estabelecimento_id = p_estab and tipo = p_tipo and chave = coalesce(p_chave, '')
$$;

grant execute on function public.salvar_rascunho(uuid, text, text, jsonb, int), public.apagar_rascunho(uuid, text, text) to authenticated;
