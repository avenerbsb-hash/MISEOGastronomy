-- =====================================================================
-- 0050 · Módulo 03, fatia 3 (parte 1): aproveitamento em R$ e destino das aparas
--
-- 1. Painel de aproveitamento (só gerência e proprietário: mostra custos)
--    · beneficiamentos do período, peça a peça somada por caixa:
--      peso, cortes, limpeza, aparas, não explicado, proteína, fornecedor,
--      açougueiro e o custo do quilo da proteína na data;
--    · perdas do período em R$: saídas por motivo e a diferença do último
--      inventário cego (o valor da porção considera o rendimento da proteína).
-- 2. Destino das aparas: a nutrição diz para onde foi cada apara recebida
--    (blend do hambúrguer, preparo da cozinha, refeição da equipe, descarte).
--    Hambúrguer: só carne bovina, e o peso entra no estoque do corte de
--    aparas (a peso), que os pratos de hambúrguer baixam pelas vendas.
--    O destino é definitivo: um engano se corrige com uma saída registrada.
-- (0045 a 0048 estão reservadas para o módulo de compras.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Destino das aparas
-- ---------------------------------------------------------------------
alter table aparas_porcionados
  add column if not exists destinado_por uuid,
  add column if not exists destinado_em  timestamptz,
  add column if not exists observacao_destino text check (length(observacao_destino) <= 300);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'aparas_destinacao_valida') then
    alter table aparas_porcionados add constraint aparas_destinacao_valida
      check (destinacao is null or destinacao in ('hamburguer', 'preparo', 'refeicao_equipe', 'descarte'));
  end if;
end $$;

-- As aparas do hambúrguer entram no estoque com um tipo próprio de movimento
alter table movimentos_porcoes drop constraint if exists movimentos_porcoes_tipo_check;
alter table movimentos_porcoes add constraint movimentos_porcoes_tipo_check check (tipo in ('entrada_producao', 'entrada_aparas'));

-- O insumo é carne bovina? (pela categoria, subindo até a raiz)
create or replace function calc.insumo_bovino(p_insumo uuid) returns boolean
language sql stable set search_path = public, calc as $$
  with recursive acima(id, nome, pai_id, nivel) as (
    select c.id, c.nome, c.pai_id, 1 from insumos i join categorias c on c.id = i.categoria_id where i.id = p_insumo
    union all
    select c.id, c.nome, c.pai_id, a.nivel + 1 from categorias c join acima a on c.id = a.pai_id where a.nivel < 10
  )
  select coalesce(bool_or(calc.sem_acento(nome) ~ 'bovin'), false) from acima
$$;

-- Nutrição (ou proprietário) define o destino, uma vez só
create or replace function public.destinar_aparas_porcionados(p_aparas uuid, p_destino text, p_observacao text default null)
returns void language plpgsql security definer set search_path = public, calc as $$
declare
  a aparas_porcionados;
  v_corte uuid;
  v_lote uuid;
  v_numero bigint;
begin
  select * into a from aparas_porcionados where id = p_aparas for update;
  if a.id is null then raise exception 'Aparas não encontradas' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not (tem_funcao(a.estabelecimento_id, 'nutricao')
                                     or coalesce(papel_em(a.estabelecimento_id) in ('admin', 'gestor'), false)) then
    raise exception 'Só a nutrição define o destino das aparas' using errcode = 'insufficient_privilege';
  end if;
  if p_destino is null or p_destino not in ('hamburguer', 'preparo', 'refeicao_equipe', 'descarte') then
    raise exception 'Destino inválido' using errcode = 'check_violation';
  end if;
  if a.destinacao is not null then
    raise exception 'O destino destas aparas já foi registrado' using errcode = 'check_violation';
  end if;
  if p_destino = 'descarte' and length(btrim(coalesce(p_observacao, ''))) < 3 then
    raise exception 'Diga por que as aparas foram descartadas' using errcode = 'check_violation';
  end if;

  if p_destino = 'hamburguer' then
    if not calc.insumo_bovino(a.insumo_id) then
      raise exception 'Hambúrguer usa só aparas bovinas (confira a categoria do insumo)' using errcode = 'check_violation';
    end if;
    if a.validade < calc.hoje_casa() then
      raise exception 'Estas aparas venceram: não podem ir para o hambúrguer' using errcode = 'check_violation';
    end if;
    -- corte a peso chamado "Aparas…"; o da casa vem antes do geral
    select k.id into v_corte from cortes_porcionados k
     where k.ativo and k.controle = 'peso' and calc.sem_acento(k.nome) like 'aparas%'
       and calc.sem_acento(k.nome) !~ '(frango|aves|suin|porco|peixe|pescad|cordeiro)'
       and (k.estabelecimento_id = a.estabelecimento_id or k.estabelecimento_id is null)
     order by k.estabelecimento_id is null, calc.sem_acento(k.nome) <> 'aparas bovinas', k.nome limit 1;
    if v_corte is null then
      raise exception 'Cadastre primeiro o corte "Aparas bovinas", controlado a peso' using errcode = 'check_violation';
    end if;
    select numero into v_numero from producoes_porcionados where id = a.producao_id;
    insert into lotes_porcoes (estabelecimento_id, corte_id, codigo, validade)
    values (a.estabelecimento_id, v_corte, format('A%s', v_numero), a.validade) returning id into v_lote;
    insert into movimentos_porcoes (estabelecimento_id, lote_id, corte_id, tipo, quantidade, observacao)
    values (a.estabelecimento_id, v_lote, v_corte, 'entrada_aparas', a.peso_g, format('Aparas da produção nº %s', v_numero));
  end if;

  update aparas_porcionados
     set destinacao = p_destino, observacao_destino = nullif(btrim(coalesce(p_observacao, '')), ''),
         destinado_por = auth.uid(), destinado_em = now()
   where id = p_aparas;
end $$;

-- Lista das aparas (pendentes primeiro)
create or replace function public.aparas_porcionados_lista(p_estab uuid, p_dias int default 30)
returns table (id uuid, producao_numero bigint, proteina text, peso_g numeric, validade date, recebido_em timestamptz,
               bovina boolean, destinacao text, observacao_destino text, destinado_em timestamptz, destinado_por text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)) then
    raise exception 'As aparas são da nutrição e da gerência' using errcode = 'insufficient_privilege';
  end if;
  return query
  select a.id, p.numero, i.nome, a.peso_g, a.validade, a.recebido_em, calc.insumo_bovino(a.insumo_id), a.destinacao, a.observacao_destino,
         a.destinado_em, pf.nome
    from aparas_porcionados a
    join producoes_porcionados p on p.id = a.producao_id
    left join insumos i on i.id = a.insumo_id
    left join perfis pf on pf.user_id = a.destinado_por
   where a.estabelecimento_id = p_estab
     and (a.destinacao is null or a.recebido_em >= now() - make_interval(days => greatest(coalesce(p_dias, 30), 1)))
   order by a.destinacao is not null, a.recebido_em desc;
end $$;

-- ---------------------------------------------------------------------
-- 2. Custo
-- ---------------------------------------------------------------------
-- Rendimento médio da proteína (cortes ÷ peso das peças) nos 90 dias antes da data
create or replace function calc.rendimento_proteina(p_insumo uuid, p_estab uuid, p_data timestamptz default now())
returns numeric language sql stable as $$
  select case when sum(x.peso_g) > 0 then sum(s.cortes_g) / sum(x.peso_g) end
    from producoes_porcionados p
    join producao_porcionados_pecas x on x.producao_id = p.id
    cross join lateral (
      select coalesce(sum(calc.peso_corte_g(k.controle, k.gramatura_g, pc.quantidade, pc.peso_total_g)), 0) cortes_g
        from producao_pecas_cortes pc join cortes_porcionados k on k.id = pc.corte_id where pc.peca_id = x.id) s
   where p.estabelecimento_id = p_estab and p.insumo_id = p_insumo and p.beneficiamento
     and p.status <> 'recusada'
     and p.produzido_em <= p_data and p.produzido_em > p_data - interval '90 days'
$$;

-- R$ por grama da proteína bruta na data (só insumo medido em massa)
create or replace function calc.custo_g_proteina(p_insumo uuid, p_estab uuid, p_data timestamptz default now())
returns numeric language sql stable as $$
  select calc.custo_insumo(i.id, p_estab, p_data) from insumos i where i.id = p_insumo and i.dimensao = 'massa'
$$;

-- R$ por grama de um corte pronto: custo do quilo bruto ÷ rendimento (sem rendimento, o custo bruto)
create or replace function calc.custo_g_corte(p_corte uuid, p_estab uuid, p_data timestamptz default now())
returns numeric language sql stable as $$
  select calc.custo_g_proteina(k.insumo_id, p_estab, p_data)
         / coalesce(nullif(calc.rendimento_proteina(k.insumo_id, p_estab, p_data), 0), 1)
    from cortes_porcionados k where k.id = p_corte
$$;

-- ---------------------------------------------------------------------
-- 3. Beneficiamentos do período (uma linha por caixa beneficiada)
-- ---------------------------------------------------------------------
create or replace function public.aproveitamento_beneficiamentos(p_estab uuid, p_de date, p_ate date)
returns table (producao_id uuid, numero bigint, produzido_em timestamptz, status text, insumo_id uuid, proteina text,
               fornecedor text, acougueiro text, pecas int, peso_g numeric, cortes_g numeric, limpeza_g numeric,
               aparas_g numeric, nao_explicado_g numeric, custo_g numeric)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not pode_ver_custos(p_estab) then
    raise exception 'O aproveitamento em R$ é da gerência' using errcode = 'insufficient_privilege';
  end if;
  return query
  select p.id, p.numero, p.produzido_em, p.status, p.insumo_id, i.nome,
         nullif(btrim(coalesce(r.fornecedor, '')), ''), pf.nome,
         count(x.id)::int, sum(x.peso_g), sum(s.cortes_g), sum(x.limpeza_g), sum(x.aparas_g),
         sum(x.peso_g - s.cortes_g - x.limpeza_g - x.aparas_g),
         calc.custo_g_proteina(p.insumo_id, p_estab, p.produzido_em)
    from producoes_porcionados p
    join producao_porcionados_pecas x on x.producao_id = p.id
    cross join lateral (
      select coalesce(sum(calc.peso_corte_g(k.controle, k.gramatura_g, pc.quantidade, pc.peso_total_g)), 0) cortes_g
        from producao_pecas_cortes pc join cortes_porcionados k on k.id = pc.corte_id where pc.peca_id = x.id) s
    left join insumos i on i.id = p.insumo_id
    left join caixas_recebidas c on c.id = p.caixa_id
    left join recebimentos_proteina r on r.id = c.recebimento_id
    left join perfis pf on pf.user_id = p.produzido_por
   where p.estabelecimento_id = p_estab and p.beneficiamento and p.status <> 'recusada'
     and (p.produzido_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by p.id, i.nome, r.fornecedor, pf.nome
   order by p.produzido_em desc;
end $$;

-- ---------------------------------------------------------------------
-- 4. Perdas do período em R$: saídas por motivo e diferença do último inventário
-- ---------------------------------------------------------------------
create or replace function public.perdas_porcoes_periodo(p_estab uuid, p_de date, p_ate date)
returns table (origem text, motivo text, corte_id uuid, corte text, controle text, quantidade numeric,
               peso_g numeric, valor numeric, referencia text)
language plpgsql stable security definer set search_path = public, calc as $$
declare inv inventarios_porcoes;
begin
  if auth.uid() is not null and not pode_ver_custos(p_estab) then
    raise exception 'As perdas em R$ são da gerência' using errcode = 'insufficient_privilege';
  end if;

  return query
  select 'saida'::text, s.motivo, k.id, k.nome, k.controle, sum(s.quantidade),
         sum(calc.peso_corte_g(k.controle, k.gramatura_g, s.quantidade, null)),
         sum(calc.peso_corte_g(k.controle, k.gramatura_g, s.quantidade, null) * calc.custo_g_corte(k.id, p_estab, s.registrado_em)),
         null::text
    from saidas_porcoes s join cortes_porcionados k on k.id = s.corte_id
   where s.estabelecimento_id = p_estab and s.cancelada_em is null
     and (s.registrado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by s.motivo, k.id, k.nome, k.controle;

  -- o último inventário do período cujas vendas já chegaram
  select * into inv from inventarios_porcoes i
   where i.estabelecimento_id = p_estab
     and (i.contado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
     and exists (select 1 from vendas_produtos vp where vp.estabelecimento_id = p_estab and vp.data_fim >= i.vendas_ate)
   order by i.contado_em desc limit 1;
  if inv.id is null then return; end if;

  return query
  select 'inventario'::text, case when r.diferenca < 0 then 'falta' else 'sobra' end, r.corte_id, r.corte, r.controle,
         r.diferenca, calc.peso_corte_g(r.controle, r.gramatura_g, r.diferenca, null),
         calc.peso_corte_g(r.controle, r.gramatura_g, r.diferenca, null) * calc.custo_g_corte(r.corte_id, p_estab, inv.contado_em),
         'Inventário nº ' || inv.numero || ' de ' || to_char(inv.contado_em at time zone 'America/Sao_Paulo', 'DD/MM')
    from public.inventario_porcionados_resultado(inv.id) r
   where r.diferenca <> 0;
end $$;

-- ---------------------------------------------------------------------
-- 5. Permissões
-- ---------------------------------------------------------------------
revoke all on function calc.insumo_bovino(uuid), calc.custo_g_proteina(uuid, uuid, timestamptz) from public;
revoke all on function calc.rendimento_proteina(uuid, uuid, timestamptz), calc.custo_g_corte(uuid, uuid, timestamptz) from public;
revoke all on function public.destinar_aparas_porcionados(uuid, text, text), public.aparas_porcionados_lista(uuid, int),
                       public.aproveitamento_beneficiamentos(uuid, date, date), public.perdas_porcoes_periodo(uuid, date, date) from public;
grant execute on function public.destinar_aparas_porcionados(uuid, text, text), public.aparas_porcionados_lista(uuid, int),
                          public.aproveitamento_beneficiamentos(uuid, date, date), public.perdas_porcoes_periodo(uuid, date, date)
  to authenticated;
