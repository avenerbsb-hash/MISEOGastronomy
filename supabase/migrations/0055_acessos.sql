-- =====================================================================
-- 0055 · Acessos: receita exclusiva, compras, senha provisória e histórico
--
-- • Versões, composição e custos adicionais seguem a mesma regra da receita:
--   receita exclusiva de uma casa só é lida e editada por quem é daquela casa.
-- • Tirar de uso uma receita compartilhada: só o administrador (como na tela).
-- • Lançar, conferir e corrigir compras: administrador e proprietário (como na tela).
-- • Nível 5 "Produção": fichas e preparos sem valores (bartender e cozinheiro).
-- • Senha provisória: a pessoa cria a própria senha no primeiro acesso.
-- • Histórico de quem mudou contagem, mínimos, limites e estrutura de custos.
-- • insumos_em_fichas passa a funcionar (antes dava erro de permissão).
-- Nada é apagado. Pode rodar de novo.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- Receita exclusiva. A lista de receitas já respeita a casa; as três tabelas
-- abaixo passam a seguir essa lista (montada uma vez por consulta).
-- ---------------------------------------------------------------------
drop policy if exists leitura on versoes_receita;
create policy leitura on versoes_receita for select
  using (receita_id in (select r.id from receitas r));
drop policy if exists gestor_escreve on versoes_receita;
create policy gestor_escreve on versoes_receita for all
  using (eh_gestor_de_alguma() and receita_id in (select r.id from receitas r where r.estabelecimento_id is null or pode_ver_custos(r.estabelecimento_id)))
  with check (eh_gestor_de_alguma() and receita_id in (select r.id from receitas r where r.estabelecimento_id is null or pode_ver_custos(r.estabelecimento_id)));

drop policy if exists leitura on componentes_receita;
create policy leitura on componentes_receita for select
  using (versao_id in (select v.id from versoes_receita v));
drop policy if exists gestor_escreve on componentes_receita;
create policy gestor_escreve on componentes_receita for all
  using (eh_gestor_de_alguma() and versao_id in (select v.id from versoes_receita v))
  with check (eh_gestor_de_alguma() and versao_id in (select v.id from versoes_receita v));

drop policy if exists leitura on custos_adicionais_versao;
create policy leitura on custos_adicionais_versao for select
  using (eh_gestor_de_alguma() and versao_id in (select v.id from versoes_receita v));
drop policy if exists gestor_escreve on custos_adicionais_versao;
create policy gestor_escreve on custos_adicionais_versao for all
  using (eh_gestor_de_alguma() and versao_id in (select v.id from versoes_receita v))
  with check (eh_gestor_de_alguma() and versao_id in (select v.id from versoes_receita v));

create or replace function calc.exigir_receita(p_receita uuid) returns void
language plpgsql stable security definer set search_path = public, calc as $$
declare v_dono uuid;
begin
  select estabelecimento_id into v_dono from receitas where id = p_receita;
  if not found or (v_dono is not null and not pode_ver_custos(v_dono)) then
    raise exception 'Ficha não encontrada nesta casa' using errcode = 'insufficient_privilege';
  end if;
end $$;

-- nova_versao: confere a casa dona (o resto da função fica como está no banco)
do $$
declare v_def text := pg_get_functiondef('public.nova_versao(uuid)'::regprocedure); v_nova text;
begin
  if v_def not like '%exigir_receita%' then
    v_nova := regexp_replace(v_def, 'select \* into v_base from versoes_receita',
      'perform calc.exigir_receita(p_receita);' || chr(10) || '  select * into v_base from versoes_receita');
    if v_nova = v_def then raise exception 'nova_versao mudou: confira a função'; end if;
    execute v_nova;
  end if;
end $$;

-- Receita compartilhada: tirar de uso ou apagar vale para todas as casas
create or replace function calc.tg_receita_compartilhada() returns trigger
language plpgsql security definer set search_path = public, calc as $$
begin
  if auth.uid() is null or eh_admin() or old.estabelecimento_id is not null then return coalesce(new, old); end if;
  if tg_op = 'DELETE' and exists (select 1 from versoes_receita v where v.receita_id = old.id and v.status <> 'rascunho') then
    raise exception 'Esta receita vale para todas as casas: só o administrador pode apagar' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' and (new.ativo is distinct from old.ativo or new.estabelecimento_id is distinct from old.estabelecimento_id) then
    raise exception 'Esta receita vale para todas as casas: só o administrador pode tirar de uso ou devolver' using errcode = 'insufficient_privilege';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists compartilhada on receitas;
create trigger compartilhada before update or delete on receitas
  for each row execute function calc.tg_receita_compartilhada();

-- ---------------------------------------------------------------------
-- Compras: administrador e proprietário da casa
-- ---------------------------------------------------------------------
create or replace function public.pode_comprar(p_estab uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(papel_em(p_estab) in ('admin', 'gestor'), false)
$$;
create or replace function calc.exigir_compras(p_estab uuid) returns void
language plpgsql stable as $$
begin
  if not public.pode_comprar(p_estab) then
    raise exception 'Só o proprietário da casa ou o administrador lança e confere compras' using errcode = 'insufficient_privilege';
  end if;
end $$;

drop policy if exists gestor_insere on historico_precos;
create policy gestor_insere on historico_precos for insert with check (pode_comprar(estabelecimento_id));
drop policy if exists gestor_insere on itens_importacao;
create policy gestor_insere on itens_importacao for insert with check (pode_comprar(estabelecimento_id));
drop policy if exists gestor_escreve on limites_conferencia_preco;
create policy gestor_escreve on limites_conferencia_preco for all
  using (pode_comprar(estabelecimento_id)) with check (pode_comprar(estabelecimento_id));

do $$
declare f regprocedure; v_def text; v_nova text; n int := 0;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace
            where s.nspname = 'public' and p.proname in ('resolver_conferencia', 'validar_preco', 'registrar_recebimento', 'confirmar_conversao', 'copiar_precos_referencia') loop
    v_def := pg_get_functiondef(f);
    n := n + 1;
    continue when v_def ~ 'exigir_compras|pode_comprar';
    v_nova := replace(replace(v_def, 'calc.exigir_custos(', 'calc.exigir_compras('), 'pode_ver_custos(', 'pode_comprar(');
    if v_nova = v_def then raise exception 'Conferência de acesso não encontrada em %', f; end if;
    execute v_nova;
  end loop;
  if n < 5 then raise exception 'Faltou função de compras (achei %)', n; end if;
end $$;

-- ---------------------------------------------------------------------
-- Insumos usados em fichas da casa: roda com a permissão do sistema
-- ---------------------------------------------------------------------
create or replace function public.insumos_em_fichas(p_estab uuid)
returns uuid[]
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if not tem_acesso(p_estab) then
    raise exception 'Sem acesso a esta casa' using errcode = 'insufficient_privilege';
  end if;
  return (select coalesce(array_agg(distinct c.insumo_id), '{}')
            from componentes_receita c
            join versoes_receita v on v.id = c.versao_id and v.status = 'aprovada'
            join receitas r on r.id = v.receita_id
           where c.insumo_id is not null and calc.visivel(r.estabelecimento_id, p_estab));
end $$;

-- ---------------------------------------------------------------------
-- Nível 5 = Produção (fichas e preparos, sem valores)
-- ---------------------------------------------------------------------
do $$
declare v_def text := pg_get_functiondef('public.definir_acesso_nivel(uuid, uuid, integer)'::regprocedure); v_nova text;
begin
  if v_def not like '%''producao''%' then
    v_nova := replace(replace(v_def, 'when 4 then ''gestor'' end', 'when 4 then ''gestor'' when 5 then ''producao'' end'),
                      'use 1 a 4', 'use 1 a 5');
    if v_nova = v_def then raise exception 'definir_acesso_nivel mudou: confira a função'; end if;
    execute v_nova;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Senha provisória: quem recebeu troca no primeiro acesso
-- ---------------------------------------------------------------------
alter table perfis add column if not exists trocar_senha boolean not null default false;
comment on column perfis.trocar_senha is 'Senha provisória: o app pede uma nova senha antes de abrir';

create or replace function public.exigir_nova_senha(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then
    raise exception 'Só o administrador pede a troca de senha' using errcode = 'insufficient_privilege';
  end if;
  update perfis set trocar_senha = true where user_id = p_user;
end $$;
create or replace function public.senha_trocada() returns void
language sql security definer set search_path = public as $$
  update perfis set trocar_senha = false where user_id = auth.uid() and trocar_senha
$$;

-- ---------------------------------------------------------------------
-- Quem mudou o quê: contagem, mínimos, limites, estrutura e vínculos
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['estoque_itens', 'contagens_estoque', 'contagem_itens', 'estrutura_custos_casa',
    'limites_alerta_fichas', 'limites_conferencia_preco', 'vinculos_venda', 'conferencias_preco', 'categorias'] loop
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I
                    for each row execute function calc.tg_auditar()', t);
  end loop;
end $$;

-- só quem entrou no app executa
do $$
declare f text;
begin
  foreach f in array array['pode_comprar(uuid)', 'insumos_em_fichas(uuid)', 'exigir_nova_senha(uuid)', 'senha_trocada()'] loop
    execute format('revoke all on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on function public.%s from anon', f);
    end if;
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;

-- Conferência: deve aparecer "ok"
select case when (select count(*) from pg_policies where tablename in ('versoes_receita', 'componentes_receita', 'custos_adicionais_versao')
                    and qual like '%IN%') = 6
             and exists (select 1 from information_schema.columns where table_name = 'perfis' and column_name = 'trocar_senha')
            then 'ok' else 'CONFERIR' end as migracao_0055;
