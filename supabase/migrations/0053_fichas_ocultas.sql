-- =====================================================================
-- 0053 · Esconder uma ficha técnica em uma casa só
--
-- • A ficha do grupo continua valendo para as outras casas; na casa que a
--   escondeu, sai da lista de fichas e dos avisos de aumento.
-- • Só ficha final. Ficha que está no cardápio da casa não pode ser escondida.
-- • Se a ficha voltar ao cardápio da casa, ela reaparece sozinha.
-- • Quem esconde e mostra: administrador ou gestor da casa.
-- Nada é apagado. Pode rodar de novo.
-- =====================================================================

create table if not exists fichas_ocultas (
  id                  uuid primary key default gen_random_uuid(),
  receita_id          uuid not null references receitas(id),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  ocultada_por        uuid default auth.uid(),
  ocultada_em         timestamptz not null default now(),
  unique (receita_id, estabelecimento_id)
);
create index if not exists fichas_ocultas_por_casa on fichas_ocultas (estabelecimento_id);
comment on table fichas_ocultas is 'Fichas técnicas que uma casa escondeu da própria lista (as outras casas não mudam)';

alter table fichas_ocultas enable row level security;
drop policy if exists leitura on fichas_ocultas;
create policy leitura on fichas_ocultas for select using (usuario_ativo() and tem_acesso(estabelecimento_id));
revoke all on fichas_ocultas from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on fichas_ocultas from anon; end if;
end $$;
-- escrita só pela função ocultar_ficha
revoke all on fichas_ocultas from authenticated;
grant select on fichas_ocultas to authenticated;
drop trigger if exists auditoria on fichas_ocultas;
create trigger auditoria after insert or update or delete on fichas_ocultas
  for each row execute function calc.tg_auditar();

create or replace function calc.ficha_oculta(p_receita uuid, p_estab uuid) returns boolean
language sql stable as $$
  select exists (select 1 from public.fichas_ocultas o where o.receita_id = p_receita and o.estabelecimento_id = p_estab)
$$;

-- ---------------------------------------------------------------------
-- Esconder (true) ou mostrar de novo (false)
-- ---------------------------------------------------------------------
create or replace function public.ocultar_ficha(p_receita uuid, p_estab uuid, p_ocultar boolean default true)
returns void language plpgsql security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and coalesce(papel_em(p_estab), '') not in ('admin', 'gestor') then
    raise exception 'Só o administrador ou o gestor da casa pode esconder uma ficha' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from receitas r where r.id = p_receita and r.tipo = 'final' and calc.visivel(r.estabelecimento_id, p_estab)) then
    raise exception 'Ficha não encontrada nesta casa' using errcode = 'check_violation';
  end if;
  if not p_ocultar then
    delete from fichas_ocultas where receita_id = p_receita and estabelecimento_id = p_estab;
    return;
  end if;
  if exists (select 1 from itens_cardapio it join cardapios cd on cd.id = it.cardapio_id
              where it.receita_id = p_receita and it.ativo and cd.estabelecimento_id = p_estab and cd.status <> 'arquivado') then
    raise exception 'Esta ficha está no cardápio da casa: tire do cardápio antes de esconder' using errcode = 'check_violation';
  end if;
  insert into fichas_ocultas (receita_id, estabelecimento_id) values (p_receita, p_estab)
  on conflict (receita_id, estabelecimento_id) do nothing;
end $$;
revoke all on function public.ocultar_ficha(uuid, uuid, boolean) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.ocultar_ficha(uuid, uuid, boolean) from anon;
  end if;
end $$;
grant execute on function public.ocultar_ficha(uuid, uuid, boolean) to authenticated;

-- Voltou ao cardápio da casa: deixa de estar escondida nela
create or replace function calc.tg_mostrar_ficha_no_cardapio() returns trigger
language plpgsql security definer set search_path = public, calc as $$
begin
  if new.ativo then
    delete from fichas_ocultas o using cardapios cd
     where cd.id = new.cardapio_id and cd.status <> 'arquivado'
       and o.estabelecimento_id = cd.estabelecimento_id and o.receita_id = new.receita_id;
  end if;
  return new;
end $$;
drop trigger if exists mostrar_ficha on itens_cardapio;
create trigger mostrar_ficha after insert or update of ativo, cardapio_id, receita_id on itens_cardapio
  for each row execute function calc.tg_mostrar_ficha_no_cardapio();

-- ---------------------------------------------------------------------
-- Variação, alertas e impactos da casa não consideram ficha escondida nela.
-- Só o filtro muda: o resto de cada função fica como está no banco.
-- ---------------------------------------------------------------------
do $$
declare f regprocedure; v_def text; v_nova text;
begin
  foreach f in array array[
    'public.variacao_fichas(uuid, text)', 'public.alertas_insumos(uuid, numeric, integer)',
    'public.impacto_insumo_fichas(uuid, uuid)', 'public.fichas_impactadas(uuid, uuid)']::regprocedure[] loop
    v_def := pg_get_functiondef(f);
    continue when v_def like '%calc.ficha_oculta(%';
    v_nova := regexp_replace(v_def, 'calc\.visivel\((\w+)\.estabelecimento_id, p_estab\)',
                             'calc.visivel(\1.estabelecimento_id, p_estab) and not calc.ficha_oculta(\1.id, p_estab)', 'g');
    if v_nova = v_def then raise exception 'Filtro por casa não encontrado em %', f; end if;
    execute v_nova;
  end loop;
end $$;
