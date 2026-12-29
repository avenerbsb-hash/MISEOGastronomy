-- =====================================================================
-- 0063 · Tela Grupo mais rápida
-- • A tela ficava no limite de tempo do banco e às vezes mostrava "falhou" com vendas R$ 0,00.
-- • Custo das vendas: era refeito para cada ficha em cada dia. Agora é feito uma vez
--   por trecho em que nada mudou (sem compra nova dos insumos nem versão nova da ficha).
-- • Itens acima da meta: não calcula mais as sugestões de preço, que a tela não usa.
-- • vendas_da_casa_no_grupo: só os números que o Grupo mostra.
-- Os resultados são os mesmos. Não altera ficha, preço nem venda. Pode rodar de novo.
-- =====================================================================
begin;

create or replace function calc.vendas_custeadas(p_estab uuid, p_inicio date, p_fim date)
returns table (chave text, codigo text, produto text, tipo text, data_ref date, quantidade numeric,
               valor numeric, valor_sem_servico numeric, item_id uuid, receita_id uuid, ignorar boolean,
               automatico boolean, custo_unit numeric, papel text, inclui_sem_alcool boolean,
               inclui_alcool boolean, semana date, custo_comida numeric, custo_sem_alcool numeric,
               custo_alcool numeric)
language sql stable as $$
  with recursive v as materialized (
    select vp.chave, vp.codigo, vp.produto, vp.tipo, vp.quantidade, vp.valor, vp.valor_sem_servico,
           -- custo da semana: fim da semana da venda (domingo), sem passar do fim da linha nem de hoje
           least(vp.data_fim, (date_trunc('week', vp.data_fim) + interval '6 days')::date, calc.hoje_casa()) as data_ref,
           date_trunc('week', vp.data_fim)::date as semana,
           vv.item_id, coalesce(vv.ignorar, false) as ignorar, coalesce(vv.automatico, false) as automatico,
           it.receita_id, rv.papel, coalesce(rv.inclui_sem_alcool, false) as inclui_sem_alcool,
           coalesce(rv.inclui_alcool, false) as inclui_alcool
      from vendas_produtos vp
      left join vinculos_venda vv on vv.estabelecimento_id = vp.estabelecimento_id and vv.chave = vp.chave
      left join itens_cardapio it on it.id = vv.item_id
      left join rodizio_vendas rv on rv.estabelecimento_id = vp.estabelecimento_id and rv.chave = vp.chave
     where vp.estabelecimento_id = p_estab and vp.data_fim between p_inicio and p_fim
  ), d as materialized (
    select distinct v.receita_id, v.data_ref from v where v.receita_id is not null
  ), lim as (
    select d.receita_id, min(d.data_ref) as d1, max(d.data_ref) as d2 from d group by d.receita_id
  ), arvore(raiz, versao_id) as (
    -- a ficha e os preparos dentro dela, em todas as versões que já valeram
    select l.receita_id, x.id from lim l join versoes_receita x on x.receita_id = l.receita_id and x.status in ('aprovada', 'arquivada')
    union
    select a.raiz, x.id
      from arvore a
      join componentes_receita k on k.versao_id = a.versao_id and k.subproduto_id is not null
      join versoes_receita x on x.receita_id = k.subproduto_id and x.status in ('aprovada', 'arquivada')
  ), mudou as (
    -- dias em que o custo da ficha pode ter mudado: versão nova ou compra de algum insumo dela
    select a.raiz as receita_id, (x.vigente_desde + interval '1 second' - interval '1 microsecond')::date as dia
      from arvore a join versoes_receita x on x.id = a.versao_id
    union
    select i.raiz, h.data_compra
      from (select distinct a.raiz, k.insumo_id from arvore a join componentes_receita k on k.versao_id = a.versao_id where k.insumo_id is not null) i
      join lim l on l.receita_id = i.raiz
      join historico_precos h on h.insumo_id = i.insumo_id and h.estabelecimento_id = p_estab and h.status = 'validado'
                             and h.data_compra > l.d1 and h.data_compra <= l.d2
  ), trecho as (
    -- entre uma mudança e outra o custo é o mesmo
    select m.receita_id, m.dia, m.venda, count(*) filter (where not m.venda) over (partition by m.receita_id order by m.dia, m.venda) as n
      from (select d.receita_id, d.data_ref as dia, true as venda from d
            union all select mudou.receita_id, mudou.dia, false from mudou) m
  ), conta as materialized (
    select g.receita_id, g.n, calc.custo_unitario_receita(g.receita_id, p_estab, (g.dia + 1)::timestamptz - interval '1 second') as custo
      from (select trecho.receita_id, trecho.n, min(trecho.dia) as dia from trecho where trecho.venda group by trecho.receita_id, trecho.n) g
  ), c as materialized (
    select t.receita_id, t.dia as data_ref, conta.custo
      from trecho t join conta on conta.receita_id = t.receita_id and conta.n = t.n
     where t.venda
  ), f as materialized (
    -- venda de antes da ficha (ou do preço): usa o primeiro custo da ficha
    select d.receita_id, calc.primeiro_custo_receita(d.receita_id, p_estab) as custo
      from (select distinct c.receita_id from c where c.custo is null) d
  ), b as materialized (
    select v.*, coalesce(c.custo, f.custo) as custo
      from v
      left join c on c.receita_id = v.receita_id and c.data_ref = v.data_ref
      left join f on f.receita_id = v.receita_id
  ), pool as (
    -- por semana: pessoas de cada direito e custo de cada tipo de consumo (só o que tem custo)
    select b.semana,
           sum(b.quantidade) filter (where b.papel = 'ingresso') as p_todos,
           sum(b.quantidade) filter (where b.papel = 'ingresso' and b.inclui_sem_alcool) as p_sa,
           sum(b.quantidade) filter (where b.papel = 'ingresso' and b.inclui_alcool) as p_al,
           sum(b.quantidade * b.custo) filter (where b.papel = 'comida' and not b.ignorar) as c_com,
           sum(b.quantidade * b.custo) filter (where b.papel = 'sem_alcool' and not b.ignorar) as c_sa,
           sum(b.quantidade * b.custo) filter (where b.papel = 'alcool' and not b.ignorar) as c_al
      from b
     where b.papel is not null
     group by b.semana
  ), t as (
    select b.*,
           case when b.papel = 'ingresso' and p.p_todos > 0 then coalesce(p.c_com, 0) / p.p_todos end as pc_com,
           case when b.papel = 'ingresso' and b.inclui_sem_alcool and p.p_sa > 0 then coalesce(p.c_sa, 0) / p.p_sa end as pc_sa,
           case when b.papel = 'ingresso' and b.inclui_alcool and p.p_al > 0 then coalesce(p.c_al, 0) / p.p_al end as pc_al,
           p.c_com
      from b left join pool p on p.semana = b.semana
  )
  select t.chave, t.codigo, t.produto, t.tipo, t.data_ref, t.quantidade, t.valor, t.valor_sem_servico,
         t.item_id, t.receita_id, t.ignorar, t.automatico,
         -- ingresso sem nenhuma comida com custo na semana fica sem custo (não vira CMV zero)
         case when t.papel = 'ingresso' then
                case when t.c_com is not null then t.pc_com + coalesce(t.pc_sa, 0) + coalesce(t.pc_al, 0) end
              else t.custo end,
         t.papel, t.inclui_sem_alcool, t.inclui_alcool, t.semana, t.pc_com, t.pc_sa, t.pc_al
    from t
$$;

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
    -- a mesma conta de painel_cmv_casa, sem as sugestões de preço (que esta tela não usa)
    cross join lateral (
      select (count(*) filter (where round(100 * i.custo / nullif(i.preco, 0), 1) > coalesce(e.cmv_alvo_padrao, 30) + 0.05))::int as acima,
             count(*)::int as total
        from (select calc.custo_unitario_receita(it.receita_id, e.id) as custo, calc.preco_publicado(it.id) as preco
                from itens_cardapio it join cardapios cd on cd.id = it.cardapio_id
               where cd.estabelecimento_id = e.id and it.ativo and cd.status <> 'arquivado' offset 0) i) p
   where e.ativo and e.nome <> 'Casa Demo'
   order by e.nome;
end $$;

-- Vendas e CMV de uma casa no período: os mesmos números de resumo_vendas, sem o resto do resumo
create or replace function public.vendas_da_casa_no_grupo(p_estab uuid, p_inicio date, p_fim date)
returns table (vendas_sem_servico numeric, vendas_com_custo numeric, custo_real numeric, cmv_real_pct numeric, cobertura_pct numeric)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_custos(p_estab);
  return query
  with g as (
    select round(sum(vc.valor_sem_servico), 2) as liquido, round(sum(vc.quantidade * vc.custo_unit), 2) as custo,
           -- "ok" de vendas_por_produto: ligado a uma ficha (ou ingresso do rodízio) e com custo
           not bool_or(vc.ignorar) and coalesce(max(vc.papel), '') not in ('comida', 'sem_alcool', 'alcool')
             and (coalesce(max(vc.papel), '') = 'ingresso' or max(vc.item_id::text) is not null)
             and not bool_or((vc.receita_id is not null or vc.papel is not distinct from 'ingresso') and vc.custo_unit is null) as ok
      from calc.vendas_custeadas(p_estab, p_inicio, p_fim) vc
     group by vc.chave
  ), t as (
    select sum(g.liquido) as liquido, sum(g.liquido) filter (where g.ok) as liquido_ok, sum(g.custo) filter (where g.ok) as custo_ok from g
  )
  select round(coalesce(t.liquido, 0), 2), round(coalesce(t.liquido_ok, 0), 2), round(coalesce(t.custo_ok, 0), 2),
         case when t.liquido_ok > 0 then round(100 * t.custo_ok / t.liquido_ok, 1) end,
         case when t.liquido > 0 then round(100 * coalesce(t.liquido_ok, 0) / t.liquido, 1) end
    from t;
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.painel_grupo()', 'public.vendas_da_casa_no_grupo(uuid, date, date)'] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;

-- Conferência: deve aparecer "ok"
select case when to_regprocedure('public.vendas_da_casa_no_grupo(uuid, date, date)') is not null then 'ok' else 'CONFERIR' end as migracao_0063;
