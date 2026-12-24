-- =====================================================================
-- 0048 — Funções do banco só para quem entrou no sistema
-- • Tira de quem NÃO fez login (papéis "public" e "anon") a permissão de
--   executar as funções do esquema public. Antes, uma função nova nascia
--   liberada para todos.
-- • Quem entra com e-mail e senha ("authenticated") continua com exatamente
--   as mesmas funções de hoje, inclusive as usadas nas regras de leitura
--   das tabelas (eh_admin, tem_acesso, usuario_ativo...).
-- • Seguem abertas sem login só as 5 que conferem uma senha ou um código:
--   a puxada de vendas do GIBAR (0034) e a pesquisa de clima (0046).
-- • O SQL Editor (dono do banco) continua rodando todas.
-- • Funções criadas daqui para a frente nascem fechadas. Toda migração nova
--   precisa do seu "grant execute ... to authenticated".
-- Nenhum dado muda. Pode rodar de novo.
-- =====================================================================

do $$
declare
  -- únicas funções que atendem quem não tem login
  c_abertas constant text[] := array[
    'public.casas_integracao_vendas(text)',
    'public.importar_vendas_integracao(text, uuid, text, jsonb)',
    'public.registrar_sincronizacao_vendas(text, uuid, boolean, text)',
    'public.ligar_loja_gibar(text, uuid, text, text)',
    'public.clima_jf_casa(text)',
    'public.receber_clima_jf(text, uuid, jsonb)'];
  v_abertas oid[];
  v_anon boolean := exists (select 1 from pg_roles where rolname = 'anon');  -- só existe no Supabase
  v_papel text;
  v_sobrou text;
  f record;
begin
  -- função que ainda não existe (migração não aplicada) fica de fora sem dar erro
  select coalesce(array_agg(to_regprocedure(a)::oid) filter (where to_regprocedure(a) is not null), '{}')
    into v_abertas from unnest(c_abertas) a;

  for f in
    select p.oid, p.oid::regprocedure as assinatura
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and pg_has_role(current_user, p.proowner, 'USAGE')
       -- funções de extensões (ex.: pgcrypto) não são do MISEO
       and not exists (select 1 from pg_depend d
                        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    -- guarda em nome próprio o que hoje pode vir só por "public"
    foreach v_papel in array array['authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = v_papel) and has_function_privilege(v_papel, f.oid, 'execute') then
        execute format('grant execute on routine %s to %I', f.assinatura, v_papel);
      end if;
    end loop;

    execute format('revoke execute on routine %s from public', f.assinatura);
    if v_anon then
      if f.oid = any (v_abertas) then
        execute format('grant execute on routine %s to anon', f.assinatura);
      else
        execute format('revoke execute on routine %s from anon', f.assinatura);
      end if;
    end if;
  end loop;

  -- Funções futuras. O "public" só sai pela regra geral, sem "in schema":
  -- a regra por esquema apenas acrescenta permissões.
  alter default privileges revoke execute on functions from public;
  if v_anon then
    execute 'alter default privileges revoke execute on functions from anon';
    execute 'alter default privileges in schema public revoke execute on functions from anon';

    -- confere; se sobrar alguma aberta, desfaz tudo
    select string_agg(p.oid::regprocedure::text, ', ') into v_sobrou
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and has_function_privilege('anon', p.oid, 'execute')
       and pg_has_role(current_user, p.proowner, 'USAGE')
       and p.oid <> all (v_abertas)
       and not exists (select 1 from pg_depend d
                        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');
    if v_sobrou is not null then
      raise exception 'Ainda abertas sem login, nada foi mudado: %', v_sobrou;
    end if;
  end if;
end $$;
