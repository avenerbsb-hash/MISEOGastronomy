-- =====================================================================
-- 0062 — Carnes por produto e por quilo (sem código de caixa)
-- Seis caixas de filé mignon são UM lançamento: "filé mignon, 120 kg".
-- O açougue escolhe o produto e o peso retirado, sem digitar código.
-- O saldo em quilos de cada produto = última contagem + entradas
-- − retiradas do açougue − saídas (transferência, funcionários, perda).
-- Nada do que já foi registrado muda. Pode rodar de novo.
-- =====================================================================

-- 1. Lote da etiqueta deixa de ser obrigatório (a foto da etiqueta continua, e a validade também)
create or replace function calc.tg_recebimento_obrigatorios() returns trigger
language plpgsql set search_path = public, calc as $$
begin
  if tg_table_name = 'recebimentos_proteina' then
    if nullif(btrim(coalesce(new.fornecedor, '')), '') is null then
      raise exception 'Informe o fornecedor' using errcode = 'check_violation';
    end if;
  elsif new.validade_fabricante is null then
    raise exception 'Produto %: informe a validade da etiqueta', new.numero using errcode = 'check_violation';
  end if;
  return new;
end $$;

-- 2. Saídas e contagens da carne inteira, em gramas (só inserção: um erro se corrige com nova contagem)
create table if not exists movimentos_proteina (
  id                  uuid primary key default gen_random_uuid(),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  insumo_id           uuid not null references insumos(id),
  tipo                text not null check (tipo in ('transferencia', 'funcionarios', 'perda', 'contagem')),
  peso_g              numeric not null check (peso_g >= 0),   -- saída: quanto saiu; contagem: quanto há
  observacao          text check (length(observacao) <= 300),
  registrado_por      uuid default auth.uid(),
  registrado_em       timestamptz not null default clock_timestamp(),
  check (tipo = 'contagem' or peso_g > 0)
);
create index if not exists movimentos_proteina_casa on movimentos_proteina (estabelecimento_id, insumo_id, registrado_em desc);
alter table movimentos_proteina enable row level security;
drop policy if exists leitura on movimentos_proteina;
create policy leitura on movimentos_proteina for select using (ve_recebimento(estabelecimento_id));
revoke all on movimentos_proteina from public;
grant select on movimentos_proteina to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on movimentos_proteina from anon';
  end if;
end $$;
revoke insert, update, delete, truncate on movimentos_proteina from authenticated;
drop trigger if exists somente_insercao on movimentos_proteina;
create trigger somente_insercao before update or delete on movimentos_proteina
  for each row execute function calc.tg_somente_insercao();
drop trigger if exists auditoria on movimentos_proteina;
create trigger auditoria after insert or update or delete on movimentos_proteina
  for each row execute function calc.tg_auditar();

-- 3. Saldo por produto. Conta a partir da última contagem; sem contagem, a partir do primeiro recebimento.
create or replace function public.saldo_proteinas(p_estab uuid)
returns table (insumo_id uuid, insumo text, contado_em timestamptz, contagem_g numeric, entrou_g numeric,
               acougue_g numeric, saidas_g numeric, saldo_g numeric)
language sql stable security definer set search_path = public, calc as $$
  with contagem as (
    select distinct on (m.insumo_id) m.insumo_id, m.registrado_em, m.peso_g
      from movimentos_proteina m
     where m.estabelecimento_id = p_estab and m.tipo = 'contagem'
     order by m.insumo_id, m.registrado_em desc
  ), entradas as (
    select c.insumo_id, r.recebido_em, c.peso_liquido_g
      from caixas_recebidas c join recebimentos_proteina r on r.id = c.recebimento_id
     where c.estabelecimento_id = p_estab and c.decisao <> 'recusada'
  ), inicio as (
    select x.insumo_id, k.registrado_em contado_em, coalesce(k.peso_g, 0) contagem_g,
           coalesce(k.registrado_em, (select min(e.recebido_em) from entradas e where e.insumo_id = x.insumo_id)) desde
      from (select insumo_id from contagem union select insumo_id from entradas) x
      left join contagem k on k.insumo_id = x.insumo_id
  ), somas as (
    select b.*,
           (select coalesce(sum(e.peso_liquido_g), 0) from entradas e
             where e.insumo_id = b.insumo_id and e.recebido_em >= b.desde) entrou_g,
           -- a carne saiu do estoque mesmo que a nutrição recuse a produção depois
           (select coalesce(sum(coalesce(p.peso_retirada_g, p.peso_bruto_g, 0)), 0) from producoes_porcionados p
             where p.estabelecimento_id = p_estab and p.insumo_id = b.insumo_id and p.produzido_em >= b.desde) acougue_g,
           (select coalesce(sum(m.peso_g), 0) from movimentos_proteina m
             where m.estabelecimento_id = p_estab and m.insumo_id = b.insumo_id and m.tipo <> 'contagem'
               and m.registrado_em >= b.desde) saidas_g
      from inicio b
  )
  select s.insumo_id, i.nome, s.contado_em, s.contagem_g, s.entrou_g, s.acougue_g, s.saidas_g,
         s.contagem_g + s.entrou_g - s.acougue_g - s.saidas_g
    from somas s join insumos i on i.id = s.insumo_id
   where tem_funcao(p_estab, 'acougue') or ve_recebimento(p_estab)
   order by i.nome
$$;

-- 4. Estoque: registra uma saída ou a contagem de um produto
create or replace function public.registrar_movimento_proteina(p_estab uuid, p_insumo uuid, p_tipo text, p_peso_g numeric, p_obs text default null)
returns uuid language plpgsql security definer set search_path = public, calc as $$
declare v_id uuid; v_obs text := nullif(btrim(coalesce(p_obs, '')), '');
begin
  if auth.uid() is not null and not pode_receber(p_estab) then
    raise exception 'Só o estoque, a gerência ou o proprietário registram saída de carne' using errcode = 'insufficient_privilege';
  end if;
  if p_tipo is null or p_tipo not in ('transferencia', 'funcionarios', 'perda', 'contagem') then
    raise exception 'Escolha o motivo da saída' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from insumos where id = p_insumo and calc.categoria_proteina(categoria_id)) then
    raise exception 'Escolha o produto' using errcode = 'check_violation';
  end if;
  if p_peso_g is null or p_peso_g < 0 or (p_tipo <> 'contagem' and p_peso_g = 0) then
    raise exception 'Informe o peso em kg' using errcode = 'check_violation';
  end if;
  if p_tipo in ('transferencia', 'perda') and v_obs is null then
    raise exception '%', case p_tipo when 'perda' then 'Explique a perda' else 'Informe para onde foi' end using errcode = 'check_violation';
  end if;
  insert into movimentos_proteina (estabelecimento_id, insumo_id, tipo, peso_g, observacao)
  values (p_estab, p_insumo, p_tipo, p_peso_g, v_obs) returning id into v_id;
  return v_id;
end $$;

revoke all on function public.saldo_proteinas(uuid), public.registrar_movimento_proteina(uuid, uuid, text, numeric, text) from public;
grant execute on function public.saldo_proteinas(uuid), public.registrar_movimento_proteina(uuid, uuid, text, numeric, text) to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.saldo_proteinas(uuid), public.registrar_movimento_proteina(uuid, uuid, text, numeric, text) from anon';
  end if;
end $$;

-- 5. Beneficiamento sem código de caixa (igual à 0040, sem essa exigência)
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
          true, nullif(btrim(coalesce(p_dados->>'codigo_caixa', '')), ''), v_retirada, nullif(p_dados->>'descongelamento', ''),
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
