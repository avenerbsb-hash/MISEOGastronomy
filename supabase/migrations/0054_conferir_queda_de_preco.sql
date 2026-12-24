-- =====================================================================
-- 0054 · Queda grande de preço também vai para conferência
--
-- • Antes, só a ALTA acima do limite da casa esperava conferência. Uma compra
--   com unidade errada (12 L em vez de 12 garrafas) derrubava o custo na hora.
-- • Agora, compra mais de 12% abaixo do custo em vigor entra PENDENTE: o custo
--   anterior continua valendo até alguém aprovar, corrigir ou rejeitar.
-- • O limite de alta da casa e das categorias não muda.
-- • Vale para as próximas compras. Nada que já foi gravado é alterado.
-- Pode rodar de novo.
-- =====================================================================

begin;

-- Queda (%) que uma compra pode ter sem conferência. Para mudar, troque só este número.
create or replace function calc.limite_queda() returns numeric
language sql immutable as $$ select 12::numeric $$;

-- Limite que a compra passou (o de alta da casa ou o de queda); null = está dentro
create or replace function calc.limite_passado(p_variacao numeric, p_insumo uuid, p_estab uuid) returns numeric
language sql stable security definer set search_path = public, calc as $$
  select case
    when p_variacao < -calc.limite_queda() then calc.limite_queda()
    when p_variacao > calc.limite_conferencia(p_insumo, p_estab) then calc.limite_conferencia(p_insumo, p_estab)
  end
$$;
revoke all on function calc.limite_queda() from public;
revoke all on function calc.limite_passado(numeric, uuid, uuid) from public;

-- Antes de gravar: compra real fora do limite fica pendente (o custo anterior segue valendo)
create or replace function calc.tg_conferencia_preco() returns trigger
language plpgsql security definer set search_path = public, calc as $$
declare v_ref numeric;
begin
  if new.fonte = 'referencia' or new.valor_total <= 0 or new.status = 'rejeitado'
     or coalesce(current_setting('app.conferido', true), '') = 'sim' then
    return new;
  end if;
  v_ref := calc.custo_insumo(new.insumo_id, new.estabelecimento_id, new.data_compra::timestamptz);
  if v_ref is null or v_ref <= 0 then return new; end if;
  if calc.limite_passado((new.custo_unitario_base / v_ref - 1) * 100, new.insumo_id, new.estabelecimento_id) is not null then
    new.status := 'pendente';
    new.validado_por := null;
    new.validado_em := null;
  end if;
  return new;
end $$;

-- Depois de gravar: abre a conferência da compra pendente fora do limite
create or replace function calc.tg_conferencia_abrir() returns trigger
language plpgsql security definer set search_path = public, calc as $$
declare v_ref numeric; v_var numeric; v_lim numeric;
begin
  if new.status <> 'pendente' or new.fonte = 'referencia' or new.valor_total <= 0 then return null; end if;
  v_ref := calc.custo_insumo(new.insumo_id, new.estabelecimento_id, new.data_compra::timestamptz);
  if v_ref is null or v_ref <= 0 then return null; end if;
  v_var := (new.custo_unitario_base / v_ref - 1) * 100;
  v_lim := calc.limite_passado(v_var, new.insumo_id, new.estabelecimento_id);
  if v_lim is not null then
    insert into conferencias_preco (historico_preco_id, insumo_id, estabelecimento_id, custo_novo, custo_referencia, variacao_pct, limite_pct)
    values (new.id, new.insumo_id, new.estabelecimento_id, new.custo_unitario_base, v_ref, v_var, v_lim)
    on conflict (historico_preco_id) do nothing;
  end if;
  return null;
end $$;

-- Prévia mostrada antes de salvar: avisa também na queda
create or replace function public.previa_compra(p_insumo uuid, p_estab uuid, p_quantidade numeric, p_unidade text, p_valor numeric)
returns table (custo_base numeric, custo_atual numeric, variacao_pct numeric, limite_pct numeric, vai_conferir boolean)
language plpgsql stable security definer set search_path = public, calc as $$
declare v_dim dimensao_medida; v_qtd numeric; v_novo numeric; v_atual numeric; v_var numeric; v_lim numeric;
begin
  perform calc.exigir_custos(p_estab);
  select dimensao into v_dim from insumos where id = p_insumo;
  if v_dim is null or p_quantidade is null or p_quantidade <= 0 or p_valor is null or p_valor < 0 then return; end if;
  v_qtd := calc.converter_ou_nulo(p_quantidade, p_unidade, v_dim);
  if v_qtd is null or v_qtd <= 0 then return; end if;
  v_novo := p_valor / v_qtd;
  v_atual := calc.custo_insumo(p_insumo, p_estab);
  if v_atual > 0 then v_var := (v_novo / v_atual - 1) * 100; end if;
  -- valor zero (bonificação) não vira custo e não vai para conferência
  if p_valor > 0 then v_lim := calc.limite_passado(v_var, p_insumo, p_estab); end if;
  return query select v_novo, v_atual, v_var,
    coalesce(v_lim, calc.limite_conferencia(p_insumo, p_estab)), v_lim is not null;
end $$;

commit;

-- Conferência: deve aparecer uma linha com "12" e "sim"
select calc.limite_queda() as queda_que_vai_para_conferencia_pct,
       case when pg_get_functiondef('calc.tg_conferencia_preco()'::regprocedure) like '%limite_passado%' then 'sim' else 'não' end as regra_ativa;
