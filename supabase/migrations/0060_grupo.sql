-- 0060 — Visão do grupo: todas as casas lado a lado
-- Só para o administrador e para quem é proprietário em todas as casas ativas.
-- Só leitura: nenhum dado muda. Pode rodar de novo.
begin;

create or replace function public.pode_ver_grupo() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(eh_admin(), false) or (
    exists (select 1 from estabelecimentos e where e.ativo and e.nome <> 'Casa Demo')
    and not exists (select 1 from estabelecimentos e
                     where e.ativo and e.nome <> 'Casa Demo' and coalesce(papel_em(e.id)::text, '') not in ('admin', 'gestor')))
$$;

-- O que não depende do período; o CMV e as vendas vêm de resumo_vendas, casa a casa (o mesmo número de Vendas)
create or replace function public.painel_grupo() returns table (
  id uuid, nome text, meta_pct numeric, itens_acima int, itens_cardapio int, compras_para_conferir int,
  ultima_venda date, ultima_compra date, ultima_contagem date)
language plpgsql stable security definer set search_path = public, calc as $$
#variable_conflict use_column
begin
  if auth.uid() is not null and not pode_ver_grupo() then
    raise exception 'A visão do grupo é de quem tem acesso a todas as casas' using errcode = 'insufficient_privilege';
  end if;
  return query
  select e.id, e.nome, e.cmv_alvo_padrao, p.acima, p.total,
         (select count(*)::int from conferencias_preco c join historico_precos h on h.id = c.historico_preco_id
           where c.estabelecimento_id = e.id and c.status = 'aberta' and h.status = 'pendente'),
         (select max(v.data_fim) from vendas_produtos v where v.estabelecimento_id = e.id),
         (select max(h.data_compra) from historico_precos h where h.estabelecimento_id = e.id and h.status = 'validado' and h.fonte <> 'referencia'),
         (select max(t.data) from contagens_estoque t where t.estabelecimento_id = e.id)
    from estabelecimentos e
    cross join lateral (select (count(*) filter (where x.situacao = 'acima_da_meta'))::int as acima, count(*)::int as total
                          from public.painel_cmv_casa(e.id) x) p
   where e.ativo and e.nome <> 'Casa Demo'
   order by e.nome;
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.pode_ver_grupo()', 'public.painel_grupo()'] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;

-- Conferência: deve aparecer "ok"
select case when to_regprocedure('public.painel_grupo()') is not null then 'ok' else 'CONFERIR' end as migracao_0060;
