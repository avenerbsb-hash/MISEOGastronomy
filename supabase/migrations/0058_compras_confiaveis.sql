-- =====================================================================
-- 0058 · Compras confiáveis
--
-- • O custo do insumo passa a ser sempre o do registro validado de data mais
--   recente, seja compra ou preço de referência. No mesmo dia, a compra vence.
--   Antes, qualquer compra, mesmo antiga, vencia uma referência mais nova.
--   ANTES DE RODAR: veja o que muda com supabase/dados/0058_previa_custo_mais_recente.sql
-- • CNPJ da casa, para conferir se a nota é dela.
-- • A mesma linha da mesma nota não entra duas vezes na mesma casa.
-- Nada é apagado. Pode rodar de novo.
-- =====================================================================
begin;

create or replace function calc.custo_insumo(p_insumo uuid, p_estab uuid, p_data timestamptz default now())
returns numeric language sql stable as $$
  select custo_unitario_base
  from historico_precos
  where insumo_id = p_insumo and estabelecimento_id = p_estab
    and status = 'validado' and valor_total > 0 and data_compra <= p_data::date
  order by data_compra desc, (fonte = 'referencia'), validado_em desc nulls last, criado_em desc
  limit 1
$$;

create or replace function calc.custo_insumo_anterior(p_insumo uuid, p_estab uuid, p_data timestamptz default now())
returns numeric language sql stable as $$
  select custo_unitario_base
  from historico_precos
  where insumo_id = p_insumo and estabelecimento_id = p_estab
    and status = 'validado' and valor_total > 0 and data_compra <= p_data::date
  order by data_compra desc, (fonte = 'referencia'), validado_em desc nulls last, criado_em desc
  offset 1 limit 1
$$;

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
             and pg_get_functiondef('calc.custo_insumo(uuid, uuid, timestamptz)'::regprocedure) like '%order by data_compra desc, (fonte%'
            then 'ok' else 'CONFERIR' end as migracao_0058;
