-- 0059 — Vendas protegidas, loja do GIBAR por código e altas do mês
-- • Dia reenviado com menos da metade da venda já gravada não substitui sozinho: pede confirmação.
-- • Cada casa guarda o código da sua loja no GIBAR (a puxada automática deixa de depender do nome).
-- • Uma regra só para "insumo em alta": média do mês contra a média do mês anterior.
-- Pode rodar de novo sem problema.
begin;

-- ---------------------------------------------------------------- venda reenviada muito menor
create or replace function calc.reais_txt(v numeric) returns text language sql immutable as $$
  select 'R$ ' || translate(to_char(coalesce(v, 0), 'FM999,999,990.00'), ',.', '.,')
$$;

create or replace function calc.queda_na_reimportacao(p_estab uuid, p_linhas jsonb) returns text
language sql stable set search_path = public, calc as $$
  with l as (
    select (x->>'data_inicio')::date as ini, coalesce((x->>'data_fim')::date, (x->>'data_inicio')::date) as fim,
           coalesce((x->>'valor')::numeric, 0) as valor
      from jsonb_array_elements(case when jsonb_typeof(p_linhas) = 'array' then p_linhas else '[]'::jsonb end) x
  ), per as (
    select min(ini) as ini, max(fim) as fim, sum(valor) as total from l
  ), antes as (
    select vp.data_inicio as ini, vp.data_fim as fim, sum(vp.valor) as valor
      from vendas_produtos vp, per
     where vp.estabelecimento_id = p_estab and vp.data_inicio <= per.fim and vp.data_fim >= per.ini
     group by 1, 2
  ), dias as (  -- dia a dia, quando os dois lados têm a venda por dia
    select to_char(a.ini, 'DD/MM/YYYY') as quando, a.ini, a.valor as antes, coalesce((select sum(l.valor) from l where l.ini = a.ini and l.fim = a.ini), 0) as agora
      from antes a
     where a.ini = a.fim and not exists (select 1 from l where l.fim > l.ini)
    union all   -- venda gravada por período: compara o total
    select 'todo o período', null, sum(a.valor), max(per.total)
      from antes a, per
    having bool_or(a.fim > a.ini) or exists (select 1 from l where l.fim > l.ini)
  )
  select string_agg(quando || ': de ' || calc.reais_txt(antes) || ' para ' || calc.reais_txt(agora), '; ' order by ini)
    from dias where antes > 0 and agora < antes * 0.5
$$;

drop function if exists public.importar_vendas(uuid, text, jsonb);
create or replace function public.importar_vendas(p_estab uuid, p_arquivo text, p_linhas jsonb, p_confirmar boolean default false)
returns jsonb language plpgsql security definer set search_path = public, calc as $$
declare v_queda text;
begin
  perform calc.exigir_vendas(p_estab);
  if not coalesce(p_confirmar, false) then
    v_queda := calc.queda_na_reimportacao(p_estab, p_linhas);
    if v_queda is not null then
      raise exception 'A venda nova é menos da metade da que já estava gravada (%). Nada foi trocado.', v_queda
        using errcode = 'check_violation', hint = 'queda_vendas';
    end if;
  end if;
  return calc.importar_vendas_linhas(p_estab, p_arquivo, p_linhas);
end $$;

create or replace function public.importar_vendas_integracao(p_chave text, p_estab uuid, p_arquivo text, p_linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public, calc as $$
declare r jsonb; v_queda text;
begin
  perform calc.exigir_integracao(p_chave);
  v_queda := calc.queda_na_reimportacao(p_estab, p_linhas);
  if v_queda is not null then
    raise exception 'O GIBAR mandou menos da metade da venda já gravada (%). Mantive a que estava.', v_queda
      using errcode = 'check_violation', hint = 'queda_vendas';
  end if;
  r := calc.importar_vendas_linhas(p_estab, p_arquivo, p_linhas);
  insert into sincronizacoes_vendas (estabelecimento_id, ok, mensagem, data_inicio, data_fim, linhas, valor_total)
  values (p_estab, true, 'Vendas puxadas do GIBAR', (r->>'inicio')::date, (r->>'fim')::date,
          (r->>'linhas')::int, (r->>'valor_total')::numeric);
  return r;
end $$;

-- ---------------------------------------------------------------- loja do GIBAR por código
alter table estabelecimentos add column if not exists loja_gibar text;
alter table estabelecimentos add column if not exists loja_gibar_nome text;
comment on column estabelecimentos.loja_gibar is 'Código da loja no GIBAR; a puxada automática usa este código, não o nome';
create unique index if not exists estabelecimentos_loja_gibar on estabelecimentos (loja_gibar) where loja_gibar is not null;

drop function if exists public.casas_integracao_vendas(text);
create function public.casas_integracao_vendas(p_chave text) returns table (id uuid, nome text, loja_gibar text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_integracao(p_chave);
  return query select e.id, e.nome, e.loja_gibar from estabelecimentos e where e.ativo and e.nome <> 'Casa Demo' order by e.nome;
end $$;

-- A puxada grava o código na primeira vez que reconhece a loja pelo nome; não troca um código já gravado
create or replace function public.ligar_loja_gibar(p_chave text, p_estab uuid, p_codigo text, p_nome text) returns void
language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_integracao(p_chave);
  update estabelecimentos e set loja_gibar = left(btrim(p_codigo), 80), loja_gibar_nome = left(btrim(p_nome), 120)
   where e.id = p_estab and e.loja_gibar is null and nullif(btrim(coalesce(p_codigo, '')), '') is not null
     and not exists (select 1 from estabelecimentos o where o.loja_gibar = left(btrim(p_codigo), 80));
end $$;

-- Proprietário ou administrador corrige (ou apaga, para reconhecer de novo) em Dados da casa
create or replace function public.definir_loja_gibar(p_estab uuid, p_codigo text) returns void
language plpgsql security definer set search_path = public, calc as $$
declare v text := left(nullif(btrim(coalesce(p_codigo, '')), ''), 80);
begin
  perform calc.exigir_gestor_casa(p_estab);
  if exists (select 1 from estabelecimentos o where o.loja_gibar = v and o.id <> p_estab) then
    raise exception 'Este código já está em outra casa' using errcode = 'check_violation';
  end if;
  update estabelecimentos set loja_gibar = v, loja_gibar_nome = case when loja_gibar = v then loja_gibar_nome end where id = p_estab;
end $$;

-- ---------------------------------------------------------------- altas do mês (Início e Alertas usam a mesma)
create or replace function public.altas_do_mes(p_estab uuid)
returns table (insumo_id uuid, insumo text, dimensao text, mes date, media_mes numeric, media_mes_anterior numeric, variacao_mensal_pct numeric,
               compras_mes int, variacao_ultima_pct numeric, status_ultima text, data_ultima_compra date,
               qtd_fichas int, qtd_subprodutos int, receitas jsonb)
language plpgsql stable security definer set search_path = public, calc as $$
#variable_conflict use_column
begin
  perform calc.exigir_custos(p_estab);
  return query
  select i.id, i.nome, i.dimensao::text, x.mes, x.media_mes, x.media_mes_anterior, x.variacao_mensal_pct,
         x.compras_mes, x.variacao_ultima_pct, x.status_ultima, x.data_ultima_compra,
         count(r.id) filter (where r.tipo = 'final')::int, count(r.id) filter (where r.tipo = 'subproduto')::int,
         coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'nome', r.nome, 'tipo', r.tipo) order by r.tipo desc, r.nome)
                  filter (where r.id is not null), '[]'::jsonb)
    from public.indicadores_insumos(p_estab) x
    join insumos i on i.id = x.insumo_id and calc.visivel(i.estabelecimento_id, p_estab)
    left join lateral (select q.id, q.nome, q.tipo
                         from calc.receitas_dependentes_de_insumo(i.id) d join receitas q on q.id = d.receita_id
                        where q.ativo and calc.visivel(q.estabelecimento_id, p_estab) and not calc.ficha_oculta(q.id, p_estab)) r on true
   where x.status_mensal = 'subiu'
   group by i.id, i.nome, i.dimensao, x.mes, x.media_mes, x.media_mes_anterior, x.variacao_mensal_pct,
            x.compras_mes, x.variacao_ultima_pct, x.status_ultima, x.data_ultima_compra
   order by x.variacao_mensal_pct desc, i.nome;
end $$;

-- ---------------------------------------------------------------- permissões
do $$
declare f text;
begin
  foreach f in array array[
    'calc.queda_na_reimportacao(uuid, jsonb)', 'calc.reais_txt(numeric)',
    'public.importar_vendas(uuid, text, jsonb, boolean)', 'public.altas_do_mes(uuid)', 'public.definir_loja_gibar(uuid, text)',
    'public.casas_integracao_vendas(text)', 'public.ligar_loja_gibar(text, uuid, text, text)'] loop
    execute format('revoke all on function %s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f); end if;
  end loop;
  -- só as duas da integração abrem sem login (conferem a senha da integração)
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant execute on function public.casas_integracao_vendas(text), public.ligar_loja_gibar(text, uuid, text, text) to anon;
  end if;
  grant execute on function public.importar_vendas(uuid, text, jsonb, boolean), public.altas_do_mes(uuid), public.definir_loja_gibar(uuid, text) to authenticated;
end $$;

commit;

-- Conferência: deve aparecer "ok"
select case when to_regprocedure('public.importar_vendas(uuid, text, jsonb, boolean)') is not null
             and to_regprocedure('public.altas_do_mes(uuid)') is not null
             and to_regclass('public.estabelecimentos_loja_gibar') is not null then 'ok' else 'CONFERIR' end as migracao_0059;
