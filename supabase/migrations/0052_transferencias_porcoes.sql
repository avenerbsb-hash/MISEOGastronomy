-- =====================================================================
-- 0052 · Módulo 03, fatia 3: transferência de porções entre casas
--
-- 1. A nutrição da casa de origem envia: o estoque dela baixa na hora, com
--    a validade do lote que vence primeiro. Em trânsito, não está em
--    nenhuma das duas casas.
-- 2. A nutrição da casa de destino confere e recebe: entra no estoque o que
--    chegou, com a mesma validade. Se faltar, explica; a diferença aparece
--    no painel de aproveitamento da origem como perda no transporte.
-- 3. Recusada ou cancelada antes do recebimento, volta tudo para a origem.
-- 4. A baixa usa saidas_porcoes (motivo "transferencia"), então saldo,
--    lotes e inventário cego já consideram. Não conta como perda.
-- Depende da 0051. Pode rodar de novo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------
create table if not exists transferencias_porcoes (
  id                      uuid primary key default gen_random_uuid(),
  numero                  bigint generated always as identity,
  origem_id               uuid not null references estabelecimentos(id),
  destino_id              uuid not null references estabelecimentos(id),
  status                  text not null default 'enviada'
                            check (status in ('enviada', 'recebida', 'recebida_com_divergencia', 'recusada', 'cancelada')),
  observacao              text check (length(observacao) <= 500),
  enviado_por             uuid not null default auth.uid(),
  enviado_em              timestamptz not null default now(),
  encerrado_por           uuid,          -- quem recebeu, recusou ou cancelou
  encerrado_em            timestamptz,
  observacao_encerramento text check (length(observacao_encerramento) <= 500),
  check (origem_id <> destino_id),
  check ((status = 'enviada') = (encerrado_em is null))
);
create index if not exists transferencias_porcoes_origem on transferencias_porcoes (origem_id, enviado_em);
create index if not exists transferencias_porcoes_destino on transferencias_porcoes (destino_id, status, enviado_em);

-- Uma linha por corte e validade
create table if not exists transferencias_porcoes_itens (
  id                uuid primary key default gen_random_uuid(),
  transferencia_id  uuid not null references transferencias_porcoes(id),
  corte_id          uuid not null references cortes_porcionados(id),      -- corte da origem
  validade          date not null,
  quantidade        numeric not null check (quantidade > 0),
  recebida          numeric check (recebida >= 0 and recebida <= quantidade),
  corte_destino_id  uuid references cortes_porcionados(id),
  unique (transferencia_id, corte_id, validade)
);

alter table saidas_porcoes add column if not exists transferencia_item_id uuid unique references transferencias_porcoes_itens(id);
alter table saidas_porcoes drop constraint if exists saidas_porcoes_motivo_check;
alter table saidas_porcoes add constraint saidas_porcoes_motivo_check
  check (motivo in ('vencimento', 'perda', 'refeicao_equipe', 'cortesia', 'outro', 'preparo', 'transferencia'));
alter table saidas_porcoes drop constraint if exists saidas_porcoes_transferencia_check;
alter table saidas_porcoes add constraint saidas_porcoes_transferencia_check
  check ((motivo = 'transferencia') = (transferencia_item_id is not null));
alter table movimentos_porcoes drop constraint if exists movimentos_porcoes_tipo_check;
alter table movimentos_porcoes add constraint movimentos_porcoes_tipo_check
  check (tipo in ('entrada_producao', 'entrada_aparas', 'entrada_transferencia'));

do $$
declare t text;
begin
  foreach t in array array['transferencias_porcoes', 'transferencias_porcoes_itens'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists leitura on %I', t);
    execute format('revoke all on %I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on %I from anon', t); end if;
    execute format('grant select on %I to authenticated', t);
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I
                    for each row execute function calc.tg_auditar()', t);
  end loop;
end $$;
-- as duas casas veem (nutrição e gerência)
create policy leitura on transferencias_porcoes for select using (
  tem_funcao(origem_id, 'nutricao') or pode_ver_custos(origem_id) or tem_funcao(destino_id, 'nutricao') or pode_ver_custos(destino_id));
create policy leitura on transferencias_porcoes_itens for select using (
  exists (select 1 from transferencias_porcoes t where t.id = transferencia_id));

-- ---------------------------------------------------------------------
-- 2. Envio
-- ---------------------------------------------------------------------
-- Para onde se pode enviar (quem é do setor só enxerga a própria casa: aqui, só o nome das outras)
create or replace function public.casas_para_transferencia(p_estab uuid)
returns table (id uuid, nome text)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not tem_funcao(p_estab, 'nutricao') then
    raise exception 'Só a nutrição envia transferências' using errcode = 'insufficient_privilege';
  end if;
  return query select e.id, e.nome from estabelecimentos e where e.ativo and e.id <> p_estab and e.nome <> 'Casa Demo' order by e.nome;
end $$;

-- p_itens: [{corte_id, quantidade}]; a validade vem dos lotes que vencem primeiro
create or replace function public.enviar_transferencia_porcoes(p_origem uuid, p_destino uuid, p_itens jsonb, p_observacao text default null)
returns uuid language plpgsql security definer set search_path = public, calc as $$
declare v_id uuid; v_numero bigint; v_destino text; v_item uuid; v_falta numeric; v_usa numeric; r record; l record;
begin
  if auth.uid() is not null and not tem_funcao(p_origem, 'nutricao') then
    raise exception 'Só a nutrição envia transferências' using errcode = 'insufficient_privilege';
  end if;
  select nome into v_destino from estabelecimentos where id = p_destino and ativo and id <> p_origem and nome <> 'Casa Demo';
  if v_destino is null then raise exception 'Escolha a casa de destino' using errcode = 'check_violation'; end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Informe pelo menos um corte' using errcode = 'check_violation';
  end if;
  if exists (select 1 from jsonb_array_elements(p_itens) x group by x->>'corte_id' having count(*) > 1) then
    raise exception 'Corte repetido na transferência' using errcode = 'check_violation';
  end if;
  -- dois envios ao mesmo tempo não podem usar o mesmo saldo
  perform pg_advisory_xact_lock(hashtextextended('transferencia:' || p_origem, 0));

  insert into transferencias_porcoes (origem_id, destino_id, observacao)
  values (p_origem, p_destino, nullif(left(btrim(coalesce(p_observacao, '')), 500), ''))
  returning id, numero into v_id, v_numero;

  for r in select (x->>'corte_id')::uuid as pedido, (x->>'quantidade')::numeric as quantidade, k.id, k.nome, k.controle
             from jsonb_array_elements(p_itens) x
             left join cortes_porcionados k on k.id = (x->>'corte_id')::uuid and (k.estabelecimento_id is null or k.estabelecimento_id = p_origem)
  loop
    if r.id is null then raise exception 'O corte não é desta casa' using errcode = 'check_violation'; end if;
    if coalesce(r.quantidade, 0) <= 0 or (r.controle <> 'peso' and r.quantidade <> trunc(r.quantidade)) then
      raise exception 'Quantidade inválida em %: porções e unidades são números inteiros', r.nome using errcode = 'check_violation';
    end if;
    v_falta := r.quantidade;
    for l in select f.validade, sum(f.quantidade) as q from calc.lotes_porcoes_fifo(p_origem) f
              where f.corte_id = r.id and f.quantidade > 0 group by f.validade order by f.validade
    loop
      exit when v_falta <= 0;
      if l.validade < calc.hoje_casa() then
        raise exception '% tem porções vencidas em estoque: registre o descarte antes de transferir', r.nome using errcode = 'check_violation';
      end if;
      v_usa := least(v_falta, l.q);
      insert into transferencias_porcoes_itens (transferencia_id, corte_id, validade, quantidade)
      values (v_id, r.id, l.validade, v_usa) returning id into v_item;
      insert into saidas_porcoes (estabelecimento_id, corte_id, quantidade, motivo, observacao, transferencia_item_id)
      values (p_origem, r.id, v_usa, 'transferencia', format('Transferência nº %s para %s', v_numero, v_destino), v_item);
      v_falta := v_falta - v_usa;
    end loop;
    if v_falta > 0 then
      raise exception 'Não há estoque suficiente de % para transferir', r.nome using errcode = 'check_violation';
    end if;
  end loop;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 3. Recebimento, recusa e cancelamento
-- ---------------------------------------------------------------------
-- O corte da casa serve para receber um corte da origem? (mesmo controle e, na porção, mesma gramatura)
create or replace function calc.corte_compativel(p_origem uuid, p_destino uuid, p_estab uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (
    select 1 from cortes_porcionados o join cortes_porcionados d on d.id = p_destino
     where o.id = p_origem and d.controle = o.controle and (o.controle <> 'porcao' or d.gramatura_g = o.gramatura_g)
       and (d.estabelecimento_id is null or d.estabelecimento_id = p_estab) and (d.ativo or d.id = o.id))
$$;

-- Corte correspondente no destino: o mesmo (geral) ou o de mesmo nome
create or replace function calc.corte_correspondente(p_corte uuid, p_estab uuid) returns uuid
language sql stable set search_path = public, calc as $$
  select d.id from cortes_porcionados o join cortes_porcionados d on calc.corte_compativel(o.id, d.id, p_estab)
   where o.id = p_corte and (d.id = o.id or calc.sem_acento(btrim(d.nome)) = calc.sem_acento(btrim(o.nome)))
   order by d.id <> o.id, d.estabelecimento_id is null limit 1
$$;

-- p_itens: [{item_id, recebida, corte_id}], todos os itens; corte_id só quando não há correspondente
create or replace function public.receber_transferencia_porcoes(p_transferencia uuid, p_itens jsonb, p_observacao text default null)
returns text language plpgsql security definer set search_path = public, calc as $$
declare
  t transferencias_porcoes; r record; v_corte uuid; v_lote uuid; n int := 0; v_divergencia boolean := false; v_origem text;
  v_obs text := nullif(left(btrim(coalesce(p_observacao, '')), 500), '');
begin
  select * into t from transferencias_porcoes where id = p_transferencia for update;
  if t.id is null then raise exception 'Transferência não encontrada' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not tem_funcao(t.destino_id, 'nutricao') then
    raise exception 'Só a nutrição da casa de destino recebe a transferência' using errcode = 'insufficient_privilege';
  end if;
  if t.status <> 'enviada' then raise exception 'Esta transferência já foi encerrada' using errcode = 'check_violation'; end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' then raise exception 'Informe o que chegou' using errcode = 'check_violation'; end if;
  if exists (select 1 from jsonb_array_elements(p_itens) x group by x->>'item_id' having count(*) > 1)
     or exists (select 1 from jsonb_array_elements(p_itens) x where not exists (
          select 1 from transferencias_porcoes_itens i where i.transferencia_id = t.id and i.id = (x->>'item_id')::uuid)) then
    raise exception 'Há item que não é desta transferência' using errcode = 'check_violation';
  end if;
  select nome into v_origem from estabelecimentos where id = t.origem_id;

  for r in select i.*, k.nome, k.controle, (x->>'recebida')::numeric as chegou, nullif(x->>'corte_id', '')::uuid as escolhido
             from transferencias_porcoes_itens i join cortes_porcionados k on k.id = i.corte_id
             left join jsonb_array_elements(p_itens) x on (x->>'item_id')::uuid = i.id
            where i.transferencia_id = t.id order by k.nome, k.gramatura_g, i.validade
  loop
    if r.chegou is null then raise exception 'Informe quanto chegou de % (0 se não veio)', r.nome using errcode = 'check_violation'; end if;
    if r.chegou < 0 or r.chegou > r.quantidade or (r.controle <> 'peso' and r.chegou <> trunc(r.chegou)) then
      raise exception 'Quantidade inválida em %: no máximo o que foi enviado', r.nome using errcode = 'check_violation';
    end if;
    v_corte := null;
    if r.chegou > 0 then
      v_corte := coalesce(r.escolhido, calc.corte_correspondente(r.corte_id, t.destino_id));
      if v_corte is null then
        raise exception 'Escolha em que corte desta casa entra: %', r.nome using errcode = 'check_violation';
      end if;
      if not calc.corte_compativel(r.corte_id, v_corte, t.destino_id) then
        raise exception 'O corte escolhido para % precisa ter o mesmo controle e a mesma gramatura', r.nome using errcode = 'check_violation';
      end if;
      n := n + 1;
      insert into lotes_porcoes (estabelecimento_id, corte_id, codigo, validade)
      values (t.destino_id, v_corte, format('T%s-%s', t.numero, n), r.validade) returning id into v_lote;
      insert into movimentos_porcoes (estabelecimento_id, lote_id, corte_id, tipo, quantidade, observacao)
      values (t.destino_id, v_lote, v_corte, 'entrada_transferencia', r.chegou, format('Transferência nº %s de %s', t.numero, v_origem));
    end if;
    update transferencias_porcoes_itens set recebida = r.chegou, corte_destino_id = v_corte where id = r.id;
    if r.chegou <> r.quantidade then v_divergencia := true; end if;
  end loop;
  if n = 0 then raise exception 'Se nada chegou, recuse a transferência' using errcode = 'check_violation'; end if;
  if v_divergencia and length(coalesce(v_obs, '')) < 3 then
    raise exception 'Explique a diferença entre o enviado e o recebido' using errcode = 'check_violation';
  end if;

  update transferencias_porcoes
     set status = case when v_divergencia then 'recebida_com_divergencia' else 'recebida' end,
         encerrado_por = auth.uid(), encerrado_em = now(), observacao_encerramento = v_obs
   where id = t.id returning status into t.status;
  return t.status;
end $$;

-- Recusa (destino) ou cancelamento (origem), antes do recebimento: tudo volta para a origem
create or replace function public.devolver_transferencia_porcoes(p_transferencia uuid, p_acao text, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare t transferencias_porcoes; v_motivo text := left(btrim(coalesce(p_motivo, '')), 500);
begin
  select * into t from transferencias_porcoes where id = p_transferencia for update;
  if t.id is null then raise exception 'Transferência não encontrada' using errcode = 'no_data_found'; end if;
  if p_acao is null or p_acao not in ('recusar', 'cancelar') then raise exception 'Ação inválida' using errcode = 'check_violation'; end if;
  if auth.uid() is not null then
    if p_acao = 'recusar' and not tem_funcao(t.destino_id, 'nutricao') then
      raise exception 'Só a nutrição da casa de destino recusa' using errcode = 'insufficient_privilege';
    end if;
    if p_acao = 'cancelar' and not (tem_funcao(t.origem_id, 'nutricao')
                                    or coalesce(papel_em(t.origem_id) in ('admin', 'gestor'), false)) then
      raise exception 'Só a casa que enviou cancela' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if t.status <> 'enviada' then raise exception 'Esta transferência já foi encerrada' using errcode = 'check_violation'; end if;
  if length(v_motivo) < 3 then raise exception 'Informe o motivo' using errcode = 'check_violation'; end if;
  update transferencias_porcoes
     set status = case p_acao when 'recusar' then 'recusada' else 'cancelada' end,
         encerrado_por = auth.uid(), encerrado_em = now(), observacao_encerramento = v_motivo
   where id = t.id;
  update saidas_porcoes set cancelada_em = now(), cancelada_por = auth.uid(), motivo_cancelamento = v_motivo
   where transferencia_item_id in (select i.id from transferencias_porcoes_itens i where i.transferencia_id = t.id) and cancelada_em is null;
end $$;

-- Enviadas e recebidas pela casa; as que estão a caminho aparecem sempre
create or replace function public.transferencias_porcoes_lista(p_estab uuid, p_dias int default 30)
returns table (id uuid, numero bigint, sentido text, outra_casa text, status text, observacao text, enviado_em timestamptz, enviado_por text,
               encerrado_em timestamptz, encerrado_por text, observacao_encerramento text, itens jsonb)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)) then
    raise exception 'As transferências são da nutrição e da gerência' using errcode = 'insufficient_privilege';
  end if;
  return query
  select t.id, t.numero, case when t.origem_id = p_estab then 'enviada' else 'recebida' end, e.nome, t.status, t.observacao,
         t.enviado_em, pe.nome, t.encerrado_em, pr.nome, t.observacao_encerramento,
         (select jsonb_agg(jsonb_build_object('id', i.id, 'nome', k.nome, 'controle', k.controle, 'gramatura_g', k.gramatura_g,
                                              'quantidade', i.quantidade, 'recebida', i.recebida, 'validade', i.validade,
                                              'corte_destino', case when t.status = 'enviada' and t.destino_id = p_estab
                                                                    then calc.corte_correspondente(i.corte_id, p_estab) else i.corte_destino_id end)
                           order by k.nome, k.gramatura_g, i.validade)
            from transferencias_porcoes_itens i join cortes_porcionados k on k.id = i.corte_id where i.transferencia_id = t.id)
    from transferencias_porcoes t
    join estabelecimentos e on e.id = case when t.origem_id = p_estab then t.destino_id else t.origem_id end
    left join perfis pe on pe.user_id = t.enviado_por
    left join perfis pr on pr.user_id = t.encerrado_por
   where p_estab in (t.origem_id, t.destino_id)
     and (t.status = 'enviada' or t.enviado_em >= now() - make_interval(days => greatest(coalesce(p_dias, 30), 1)))
   order by t.status <> 'enviada', t.enviado_em desc;
end $$;

-- ---------------------------------------------------------------------
-- 4. Funções que já existiam: a transferência não é saída avulsa nem perda;
--    o que se perdeu no caminho entra nas perdas da origem
-- ---------------------------------------------------------------------
create or replace function public.cancelar_saida_porcionados(p_saida uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, calc as $$
declare s saidas_porcoes;
begin
  select * into s from saidas_porcoes where id = p_saida for update;
  if s.id is null then raise exception 'Saída não encontrada' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not (tem_funcao(s.estabelecimento_id, 'nutricao') or eh_admin()
                                     or coalesce(papel_em(s.estabelecimento_id) in ('admin', 'gestor'), false)) then
    raise exception 'Só a nutrição ou o proprietário cancelam saídas' using errcode = 'insufficient_privilege';
  end if;
  if s.lote_preparo_id is not null then
    raise exception 'Esta saída é de um lote de preparo: cancele o lote inteiro' using errcode = 'check_violation';
  end if;
  if s.transferencia_item_id is not null then
    raise exception 'Esta saída é de uma transferência: cancele a transferência inteira' using errcode = 'check_violation';
  end if;
  if s.cancelada_em is not null then raise exception 'Saída já cancelada' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo do cancelamento' using errcode = 'check_violation';
  end if;
  update saidas_porcoes set cancelada_em = now(), cancelada_por = auth.uid(), motivo_cancelamento = left(btrim(p_motivo), 500)
   where id = p_saida;
end $$;

create or replace function public.saidas_porcionados_lista(p_estab uuid, p_dias int default 30)
returns table (id uuid, numero bigint, registrado_em timestamptz, corte_id uuid, corte text, controle text, gramatura_g numeric,
               quantidade numeric, motivo text, observacao text, registrado_por text,
               cancelada_em timestamptz, cancelada_por text, motivo_cancelamento text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)) then
    raise exception 'Sem acesso às saídas desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select x.id, x.numero, x.registrado_em, c.id, c.nome, c.controle, c.gramatura_g, x.quantidade, x.motivo, x.observacao,
         pr.nome, x.cancelada_em, pc.nome, x.motivo_cancelamento
    from saidas_porcoes x
    join cortes_porcionados c on c.id = x.corte_id
    left join perfis pr on pr.user_id = x.registrado_por
    left join perfis pc on pc.user_id = x.cancelada_por
   where x.estabelecimento_id = p_estab
     and x.lote_preparo_id is null and x.transferencia_item_id is null
     and x.registrado_em >= now() - make_interval(days => greatest(coalesce(p_dias, 30), 1))
   order by x.registrado_em desc;
end $$;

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
   where s.estabelecimento_id = p_estab and s.cancelada_em is null and s.lote_preparo_id is null and s.transferencia_item_id is null
     and (s.registrado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by s.motivo, k.id, k.nome, k.controle;

  -- transferência: o que saiu daqui e não chegou na outra casa
  return query
  select 'saida'::text, 'transporte'::text, k.id, k.nome, k.controle, sum(i.quantidade - i.recebida),
         sum(calc.peso_corte_g(k.controle, k.gramatura_g, i.quantidade - i.recebida, null)),
         sum(calc.peso_corte_g(k.controle, k.gramatura_g, i.quantidade - i.recebida, null) * calc.custo_g_corte(k.id, p_estab, t.enviado_em)),
         null::text
    from transferencias_porcoes t join transferencias_porcoes_itens i on i.transferencia_id = t.id
    join cortes_porcionados k on k.id = i.corte_id
   where t.origem_id = p_estab and t.status = 'recebida_com_divergencia' and i.recebida < i.quantidade
     and (t.encerrado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by k.id, k.nome, k.controle;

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
revoke all on function calc.corte_compativel(uuid, uuid, uuid), calc.corte_correspondente(uuid, uuid) from public;
do $$
declare f text;
begin
  foreach f in array array[
    'casas_para_transferencia(uuid)', 'enviar_transferencia_porcoes(uuid, uuid, jsonb, text)',
    'receber_transferencia_porcoes(uuid, jsonb, text)', 'devolver_transferencia_porcoes(uuid, text, text)',
    'transferencias_porcoes_lista(uuid, int)'] loop
    execute format('revoke all on function public.%s from public', f);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function public.%s from anon', f); end if;
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
