-- =====================================================================
-- 0058 · Compras confiáveis
--
-- • CNPJ da casa, para conferir se a nota é dela.
-- • A mesma linha da mesma nota não entra duas vezes na mesma casa.
-- O custo do insumo NÃO muda: vale a compra real mais recente; preço de referência
-- (planilha ou pesquisa) só vale enquanto a casa não tem compra (regra da 0006).
-- Nada é apagado. Pode rodar de novo.
-- =====================================================================
begin;

-- CNPJ da casa: 14 posições, só letras maiúsculas e números (o formato novo aceita letras)
alter table estabelecimentos add column if not exists cnpj text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'estabelecimentos_cnpj_formato') then
    alter table estabelecimentos add constraint estabelecimentos_cnpj_formato check (cnpj is null or cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$');
  end if;
end $$;

create or replace function public.definir_cnpj_casa(p_estab uuid, p_cnpj text) returns void
language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_gestor_casa(p_estab);
  update estabelecimentos set cnpj = nullif(regexp_replace(upper(coalesce(p_cnpj, '')), '[^0-9A-Z]', '', 'g'), '') where id = p_estab;
end $$;
revoke all on function public.definir_cnpj_casa(uuid, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.definir_cnpj_casa(uuid, text) from anon; end if;
end $$;
grant execute on function public.definir_cnpj_casa(uuid, text) to authenticated;

-- Trava da linha da nota (as linhas antigas ficam sem número e não são afetadas)
alter table itens_importacao add column if not exists item_nota int;
comment on column itens_importacao.item_nota is 'Número do item na nota (nItem do XML)';
create unique index if not exists itens_importacao_linha_unica on itens_importacao (estabelecimento_id, lote_importacao, item_nota) where item_nota is not null;

commit;

-- Conferência: deve aparecer "ok"
select case when to_regclass('public.itens_importacao_linha_unica') is not null
             and to_regprocedure('public.definir_cnpj_casa(uuid, text)') is not null
            then 'ok' else 'CONFERIR' end as migracao_0058;
