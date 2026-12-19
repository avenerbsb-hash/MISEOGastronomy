-- =====================================================================
-- 0040 — Beneficiamento do açougue peça a peça
-- Registra a caixa retirada (código, pesagem, descongelamento, plástico
-- e líquido) e cada peça: peso, perda de limpeza, aparas e os cortes que
-- saíram dela. A produção que vai para a conferência da nutrição é a
-- soma das peças, então conferência, lotes e estoque não mudam.
-- O rendimento de cada peça (cortes ÷ peso da peça) e a perda que ninguém
-- explicou ficam guardados para auditoria. Pode rodar de novo.
-- =====================================================================

alter table producoes_porcionados
  add column if not exists beneficiamento        boolean not null default false,
  add column if not exists codigo_caixa          text check (length(codigo_caixa) <= 60),
  add column if not exists peso_retirada_g       numeric check (peso_retirada_g > 0),
  add column if not exists descongelamento       text check (descongelamento in ('nao_precisou', 'geladeira', 'agua_corrente', 'outro')),
  add column if not exists descongelamento_horas numeric check (descongelamento_horas between 0 and 240),
  add column if not exists plastico_g            numeric check (plastico_g >= 0),
  add column if not exists liquido_g             numeric check (liquido_g >= 0);

create table if not exists producao_porcionados_pecas (
  id           uuid primary key default gen_random_uuid(),
  producao_id  uuid not null references producoes_porcionados(id) on delete cascade,
  numero       int not null check (numero between 1 and 30),
  peso_g       numeric not null check (peso_g > 0),
  limpeza_g    numeric not null default 0 check (limpeza_g >= 0),   -- descarte: gordura, nervo, osso
  aparas_g     numeric not null default 0 check (aparas_g >= 0),    -- aparas sem destinação
  observacao   text check (length(observacao) <= 300),
  unique (producao_id, numero)
);

create table if not exists producao_pecas_cortes (
  peca_id       uuid not null references producao_porcionados_pecas(id) on delete cascade,
  corte_id      uuid not null references cortes_porcionados(id),
  quantidade    numeric not null check (quantidade > 0),
  peso_total_g  numeric check (peso_total_g > 0),
  primary key (peca_id, corte_id)
);

alter table producao_porcionados_pecas enable row level security;
alter table producao_pecas_cortes      enable row level security;
drop policy if exists leitura on producao_porcionados_pecas;
create policy leitura on producao_porcionados_pecas for select using (
  exists (select 1 from producoes_porcionados p where p.id = producao_id and ve_producao(p.estabelecimento_id, p.produzido_por)));
drop policy if exists leitura on producao_pecas_cortes;
create policy leitura on producao_pecas_cortes for select using (
  exists (select 1 from producao_porcionados_pecas x join producoes_porcionados p on p.id = x.producao_id
           where x.id = peca_id and ve_producao(p.estabelecimento_id, p.produzido_por)));
revoke all on producao_porcionados_pecas, producao_pecas_cortes from public;
grant select on producao_porcionados_pecas, producao_pecas_cortes to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on producao_porcionados_pecas, producao_pecas_cortes from anon';
  end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['producao_porcionados_pecas', 'producao_pecas_cortes'] loop
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I
                    for each row execute function calc.tg_auditar()', t);
  end loop;
end $$;

-- Peso de um corte numa peça: a pesagem, se houver; senão quantidade × gramatura; a peso, a própria quantidade
create or replace function calc.peso_corte_g(p_controle text, p_gramatura numeric, p_quantidade numeric, p_peso_total numeric)
returns numeric language sql immutable as $$
  select coalesce(p_peso_total, case p_controle when 'peso' then p_quantidade
                                                else p_quantidade * p_gramatura end)
$$;

-- Açougue: registra o beneficiamento completo.
-- p_dados: {codigo_caixa, insumo_id, lote_origem, peso_retirada_g, descongelamento, descongelamento_horas,
--           plastico_g, liquido_g, validade, observacao,
--           pecas: [{peso_g, limpeza_g, aparas_g, observacao, cortes: [{corte_id, quantidade, peso_total_g}]}]}
create or replace function public.registrar_beneficiamento_porcionados(p_estab uuid, p_dados jsonb)
returns uuid language plpgsql security definer set search_path = public, calc as $$
declare
  v_id uuid; v_validade date; v_retirada numeric; v_plastico numeric; v_liquido numeric; v_soma numeric;
  v_peca jsonb; v_n int := 0; v_peca_id uuid; v_peso numeric; v_limpeza numeric; v_aparas numeric;
  v_cortes numeric; v_dif numeric; v_obs text; v_itens jsonb;
begin
  if auth.uid() is not null and not tem_funcao(p_estab, 'acougue') then
    raise exception 'Só o açougue registra produção' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_dados) <> 'object' or jsonb_typeof(p_dados->'pecas') <> 'array' then
    raise exception 'Dados do beneficiamento inválidos' using errcode = 'check_violation';
  end if;
  if nullif(btrim(coalesce(p_dados->>'codigo_caixa', '')), '') is null then
    raise exception 'Informe o código da caixa' using errcode = 'check_violation';
  end if;
  if p_dados->>'insumo_id' is null or not exists (select 1 from insumos where id = (p_dados->>'insumo_id')::uuid) then
    raise exception 'Informe a proteína' using errcode = 'check_violation';
  end if;
  v_validade := (p_dados->>'validade')::date;
  if v_validade is null then raise exception 'Informe a validade' using errcode = 'check_violation'; end if;
  if v_validade < (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'A validade já passou' using errcode = 'check_violation';
  end if;
  v_retirada := (p_dados->>'peso_retirada_g')::numeric;
  if v_retirada is null or v_retirada <= 0 then
    raise exception 'Informe o peso retirado' using errcode = 'check_violation';
  end if;
  v_plastico := coalesce((p_dados->>'plastico_g')::numeric, 0);
  v_liquido := coalesce((p_dados->>'liquido_g')::numeric, 0);
  if v_plastico + v_liquido >= v_retirada then
    raise exception 'Plástico e líquido não podem pesar mais que a retirada' using errcode = 'check_violation';
  end if;
  if jsonb_array_length(p_dados->'pecas') = 0 then
    raise exception 'Informe pelo menos uma peça' using errcode = 'check_violation';
  end if;
  if jsonb_array_length(p_dados->'pecas') > 30 then
    raise exception 'No máximo 30 peças por beneficiamento' using errcode = 'check_violation';
  end if;
  select sum((x->>'peso_g')::numeric) into v_soma from jsonb_array_elements(p_dados->'pecas') x;
  -- as peças vêm da carne já sem plástico e líquido: diferença acima de 5% precisa de explicação
  if abs(v_soma - (v_retirada - v_plastico - v_liquido)) > 0.05 * (v_retirada - v_plastico - v_liquido)
     and nullif(btrim(coalesce(p_dados->>'observacao', '')), '') is null then
    raise exception 'O peso das peças difere mais de 5%% do peso retirado sem plástico e líquido: explique na observação'
      using errcode = 'check_violation';
  end if;

  insert into producoes_porcionados (estabelecimento_id, insumo_id, lote_origem, peso_bruto_g, aparas_g, validade, observacao,
                                     beneficiamento, codigo_caixa, peso_retirada_g, descongelamento, descongelamento_horas,
                                     plastico_g, liquido_g)
  values (p_estab, (p_dados->>'insumo_id')::uuid, nullif(btrim(coalesce(p_dados->>'lote_origem', '')), ''), v_soma,
          (select coalesce(sum((x->>'aparas_g')::numeric), 0) from jsonb_array_elements(p_dados->'pecas') x),
          v_validade, nullif(btrim(coalesce(p_dados->>'observacao', '')), ''),
          true, btrim(p_dados->>'codigo_caixa'), v_retirada, nullif(p_dados->>'descongelamento', ''),
          (p_dados->>'descongelamento_horas')::numeric, v_plastico, v_liquido)
  returning id into v_id;

  for v_peca in select x from jsonb_array_elements(p_dados->'pecas') x loop
    v_n := v_n + 1;
    v_peso := (v_peca->>'peso_g')::numeric;
    v_limpeza := coalesce((v_peca->>'limpeza_g')::numeric, 0);
    v_aparas := coalesce((v_peca->>'aparas_g')::numeric, 0);
    v_obs := nullif(btrim(coalesce(v_peca->>'observacao', '')), '');
    if v_peso is null or v_peso <= 0 then
      raise exception 'Peça %: informe o peso', v_n using errcode = 'check_violation';
    end if;
    if jsonb_typeof(v_peca->'cortes') <> 'array' or not exists (
         select 1 from jsonb_array_elements(v_peca->'cortes') c where coalesce((c->>'quantidade')::numeric, 0) > 0) then
      raise exception 'Peça %: informe os cortes que saíram dela', v_n using errcode = 'check_violation';
    end if;
    if exists (select 1 from jsonb_array_elements(v_peca->'cortes') c
                 join cortes_porcionados k on k.id = (c->>'corte_id')::uuid
                where coalesce((c->>'quantidade')::numeric, 0) > 0 and k.controle = 'unidade' and k.gramatura_g is null
                  and coalesce((c->>'peso_total_g')::numeric, 0) <= 0) then
      raise exception 'Peça %: pese os cortes contados por unidade (sem peso por unidade no cadastro)', v_n using errcode = 'check_violation';
    end if;
    insert into producao_porcionados_pecas (producao_id, numero, peso_g, limpeza_g, aparas_g, observacao)
    values (v_id, v_n, v_peso, v_limpeza, v_aparas, v_obs) returning id into v_peca_id;
    -- cortes válidos da casa; inteiros e duplicados são conferidos no total, logo abaixo
    if exists (select 1 from jsonb_array_elements(v_peca->'cortes') c
                where coalesce((c->>'quantidade')::numeric, 0) > 0
                  and not exists (select 1 from cortes_porcionados k where k.id = (c->>'corte_id')::uuid and k.ativo
                                     and (k.estabelecimento_id is null or k.estabelecimento_id = p_estab))) then
      raise exception 'Corte inválido ou inativo nesta casa' using errcode = 'check_violation';
    end if;
    begin
      insert into producao_pecas_cortes (peca_id, corte_id, quantidade, peso_total_g)
      select v_peca_id, k.id, (c->>'quantidade')::numeric,
             case when k.controle = 'peso' then null else nullif((c->>'peso_total_g')::numeric, 0) end
        from jsonb_array_elements(v_peca->'cortes') c
        join cortes_porcionados k on k.id = (c->>'corte_id')::uuid
       where coalesce((c->>'quantidade')::numeric, 0) > 0;
    exception when unique_violation then
      raise exception 'Peça %: o mesmo corte aparece duas vezes', v_n using errcode = 'check_violation';
    end;
    select coalesce(sum(calc.peso_corte_g(k.controle, k.gramatura_g, pc.quantidade, pc.peso_total_g)), 0) into v_cortes
      from producao_pecas_cortes pc join cortes_porcionados k on k.id = pc.corte_id where pc.peca_id = v_peca_id;
    v_dif := v_peso - v_cortes - v_limpeza - v_aparas;
    if v_dif < -0.10 * v_peso then
      raise exception 'Peça %: cortes, limpeza e aparas pesam mais que a peça', v_n using errcode = 'check_violation';
    end if;
    if abs(v_dif) > 0.05 * v_peso and v_obs is null then
      raise exception 'Peça %: diferença de peso acima de 5%% precisa de explicação', v_n using errcode = 'check_violation';
    end if;
  end loop;

  -- a produção conferida pela nutrição é a soma das peças, corte a corte
  select jsonb_agg(jsonb_build_object('corte_id', corte_id, 'quantidade', q, 'peso_total_g', pt)) into v_itens
    from (select pc.corte_id, sum(pc.quantidade) q,
                 case when bool_and(pc.peso_total_g is not null) then sum(pc.peso_total_g) end pt
            from producao_pecas_cortes pc join producao_porcionados_pecas x on x.id = pc.peca_id
           where x.producao_id = v_id group by pc.corte_id) t;
  perform calc.gravar_itens_producao(v_id, p_estab, v_itens);
  return v_id;
end $$;

-- Relatório de rendimento: a caixa e cada peça, com o que saiu dela e a perda não explicada
create or replace function public.beneficiamento_porcionados(p_producao uuid)
returns jsonb language plpgsql stable security definer set search_path = public, calc as $$
declare p producoes_porcionados; r jsonb;
begin
  select * into p from producoes_porcionados where id = p_producao;
  if not found or not ve_producao(p.estabelecimento_id, p.produzido_por) then return null; end if;
  if not p.beneficiamento then return null; end if;
  select jsonb_build_object(
    'codigo_caixa', p.codigo_caixa, 'peso_retirada_g', p.peso_retirada_g, 'descongelamento', p.descongelamento,
    'descongelamento_horas', p.descongelamento_horas, 'plastico_g', p.plastico_g, 'liquido_g', p.liquido_g,
    'pecas', coalesce(jsonb_agg(jsonb_build_object(
       'numero', x.numero, 'peso_g', x.peso_g, 'limpeza_g', x.limpeza_g, 'aparas_g', x.aparas_g,
       'observacao', x.observacao, 'cortes_g', s.cortes_g,
       'diferenca_g', x.peso_g - s.cortes_g - x.limpeza_g - x.aparas_g,
       'rendimento', round(s.cortes_g / x.peso_g, 4),
       'cortes', s.cortes) order by x.numero), '[]'))
    into r
    from producao_porcionados_pecas x
    cross join lateral (
      select coalesce(sum(calc.peso_corte_g(k.controle, k.gramatura_g, pc.quantidade, pc.peso_total_g)), 0) cortes_g,
             coalesce(jsonb_agg(jsonb_build_object('corte_id', k.id, 'nome', k.nome, 'controle', k.controle,
                        'gramatura_g', k.gramatura_g, 'quantidade', pc.quantidade, 'peso_total_g', pc.peso_total_g,
                        'peso_g', calc.peso_corte_g(k.controle, k.gramatura_g, pc.quantidade, pc.peso_total_g))
                        order by k.nome, k.gramatura_g), '[]') cortes
        from producao_pecas_cortes pc join cortes_porcionados k on k.id = pc.corte_id where pc.peca_id = x.id) s
   where x.producao_id = p_producao;
  return r;
end $$;

revoke all on function calc.peso_corte_g(text, numeric, numeric, numeric) from public;
revoke all on function public.registrar_beneficiamento_porcionados(uuid, jsonb), public.beneficiamento_porcionados(uuid) from public;
grant execute on function public.registrar_beneficiamento_porcionados(uuid, jsonb), public.beneficiamento_porcionados(uuid) to authenticated;
