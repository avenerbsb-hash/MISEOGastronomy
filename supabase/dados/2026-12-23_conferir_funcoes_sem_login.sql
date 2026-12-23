-- =====================================================================
-- MISEO · Quais funções do banco rodam SEM LOGIN hoje?
-- Só lê, não muda nada. Rode ANTES e DEPOIS da migração 0048.
--
-- Como ler (coluna "situacao")
-- • 0 RESUMO       quantas funções estão abertas sem login, fora as 5 previstas.
--                Antes da 0048: provavelmente mais de 100. Depois: tem que ser 0.
-- • 0 FUNÇÃO NOVA  se uma função criada amanhã nasce aberta ou fechada.
-- • 1 PERIGO     aberta sem login e a checagem interna deixa passar.
-- • 2 ABERTA     aberta sem login; a checagem dela é de outro tipo ou fica em outra função.
-- • 3 PREVISTA   aberta de propósito (vendas do GIBAR e pesquisa de clima).
-- Função que não aparece na lista está fechada para quem não fez login.
-- =====================================================================
with previstas(nome) as (values
  ('casas_integracao_vendas'), ('importar_vendas_integracao'), ('registrar_sincronizacao_vendas'),
  ('clima_jf_casa'), ('receber_clima_jf')
),
abertas as (
  select p.oid::regprocedure::text as funcao, pg_get_userbyid(p.proowner)::text as dono,
         has_function_privilege('authenticated', p.oid, 'execute') as com_login,
         case when p.proname in (select nome from previstas) then '3 PREVISTA'
              when p.prosecdef and p.prosrc ~* 'auth\.uid\(\)\s+is\s+not\s+null|auth\.uid\(\)\s+is\s+null\s+or' then '1 PERIGO'
              else '2 ABERTA' end as situacao
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and has_function_privilege('anon', p.oid, 'execute')
     and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
),
regra as (
  -- fechada = "public" fora da regra geral e "anon" fora de todas as regras
  select exists (select 1 from pg_default_acl a
                  where a.defaclrole = current_user::regrole and a.defaclobjtype = 'f' and a.defaclnamespace = 0
                    and not exists (select 1 from aclexplode(a.defaclacl) x where x.grantee = 0))
     and not exists (select 1 from pg_default_acl a, lateral aclexplode(a.defaclacl) x
                      where a.defaclrole = current_user::regrole and a.defaclobjtype = 'f'
                        and a.defaclnamespace in (0, 'public'::regnamespace)
                        and x.grantee in (0, 'anon'::regrole)) as fechada
)
select '0 RESUMO' as situacao,
       (select count(*) from abertas where situacao <> '3 PREVISTA') || ' funções abertas sem login fora das previstas ('
         || (select count(*) from abertas where situacao = '1 PERIGO') || ' em perigo)' as funcao,
       null::boolean as tambem_com_login, null::text as dono
union all
select '0 FUNÇÃO NOVA', case when fechada then 'nasce fechada' else 'nasce ABERTA sem login' end, null, current_user::text from regra
union all
select situacao, funcao, com_login, dono from abertas
order by 1, 2;
