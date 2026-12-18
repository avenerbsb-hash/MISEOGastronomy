-- =====================================================================
-- 0037 — Proteínas porcionadas (Módulo 03, fatia 1) e funções por setor
-- • Funções por setor (não hierárquicas, somam-se ao nível da casa):
--     acougue    → registra o beneficiamento (só as próprias produções)
--     nutricao   → confere a produção, vê o estoque de porções e as aparas
--     cozinha    → vê as porções disponíveis para o serviço
--     inventario → contagem cega (fatia 2)
--   Quem tem só funções numa casa entra com o papel 'setor': não passa no
--   tem_acesso() e por isso não vê fichas, estoque nem nada além do seu setor.
-- • Cortes: tudo o que o açougue entrega (carnes, aves, peixes, frutos do mar),
--   controlado por porção (Ancho 200 g), por peso (costela desfiada, aparas
--   do hambúrguer) ou por unidade (camarão 31/40).
-- • Composição dos pratos: quanto de cada corte sai em cada prato
--   (ex.: Ancho 800 g = 4 × Ancho 200 g), para a baixa pelas vendas (fatia 2).
-- • Produção do açougue → conferência da nutrição → estoque de porções.
--   Só o que a nutrição confirma como recebido entra no estoque, em lotes
--   que guardam produção, validade e responsáveis.
--   Quem registrou a produção nunca a confere (segregação).
-- • Movimentos de porções são somente-inserção; o saldo é a soma deles.
-- • Nenhuma tabela deste módulo guarda R$.
-- Pode rodar de novo.
-- =====================================================================

alter type papel_local add value if not exists 'setor';

-- ---------------------------------------------------------------------
-- 1. Funções por setor
-- ---------------------------------------------------------------------
create table if not exists funcoes_usuario (
  user_id            uuid not null references perfis(user_id) on delete cascade,
  estabelecimento_id uuid not null references estabelecimentos(id) on delete cascade,
  funcao             text not null check (funcao in ('acougue', 'nutricao', 'cozinha', 'inventario')),
  criado_por         uuid default auth.uid(),
  criado_em          timestamptz not null default now(),
  primary key (user_id, estabelecimento_id, funcao)
);
alter table funcoes_usuario enable row level security;
drop policy if exists leitura on funcoes_usuario;
create policy leitura on funcoes_usuario for select using (user_id = auth.uid() or eh_admin());
revoke all on funcoes_usuario from public;
grant select on funcoes_usuario to authenticated;

-- O usuário tem a função nesta casa? (administrador do grupo: sim)
create or replace function public.tem_funcao(p_estab uuid, p_funcao text) returns boolean
language sql stable security definer set search_path = public as $$
  select eh_admin() or exists (
    select 1 from funcoes_usuario f join perfis p on p.user_id = f.user_id and p.ativo
     where f.user_id = auth.uid() and f.estabelecimento_id = p_estab and f.funcao = p_funcao)
$$;
grant execute on function public.tem_funcao(uuid, text) to authenticated;

-- Papel 'setor' (só funções) não tem o acesso geral da casa
create or replace function public.tem_acesso(p_estab uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(papel_em(p_estab) <> 'setor', false)
$$;

-- Mas enxerga o nome e a logo da casa onde trabalha
drop policy if exists leitura_setor on estabelecimentos;
create policy leitura_setor on estabelecimentos for select using (papel_em(id) is not null);

-- Define as funções de um usuário numa casa (só administrador). Lista vazia tira todas.
create or replace function public.definir_funcoes(p_user uuid, p_estab uuid, p_funcoes text[])
returns void language plpgsql security definer set search_path = public as $$
declare v_papel text;
begin
  if auth.uid() is not null and not eh_admin() then
    raise exception 'Só o administrador define as funções' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from unnest(coalesce(p_funcoes, '{}')) f
              where f not in ('acougue', 'nutricao', 'cozinha', 'inventario')) then
    raise exception 'Função inválida' using errcode = 'check_violation';
  end if;
  delete from funcoes_usuario where user_id = p_user and estabelecimento_id = p_estab
     and not (funcao = any (coalesce(p_funcoes, '{}')));
  insert into funcoes_usuario (user_id, estabelecimento_id, funcao)
  select p_user, p_estab, f from (select distinct unnest(coalesce(p_funcoes, '{}')) f) x
  on conflict do nothing;

  select papel::text into v_papel from acessos_estabelecimento where user_id = p_user and estabelecimento_id = p_estab;
  if cardinality(coalesce(p_funcoes, '{}')) > 0 and v_papel is null then
    insert into acessos_estabelecimento (user_id, estabelecimento_id, papel) values (p_user, p_estab, 'setor'::papel_local);
  elsif cardinality(coalesce(p_funcoes, '{}')) = 0 and v_papel = 'setor' then
    delete from acessos_estabelecimento where user_id = p_user and estabelecimento_id = p_estab;
  end if;
end $$;
grant execute on function public.definir_funcoes(uuid, uuid, text[]) to authenticated;

-- Nível 0 com funções na casa: continua só com as funções (papel 'setor')
create or replace function public.definir_acesso_nivel(p_user uuid, p_estab uuid, p_nivel int)
returns void language plpgsql security definer set search_path = public as $$
declare v_papel text := case p_nivel when 1 then 'contagem' when 2 then 'estoquista' when 3 then 'gerente' when 4 then 'gestor' end;
begin
  if auth.uid() is not null and not eh_admin() then
    raise exception 'Só o administrador define acessos' using errcode = 'insufficient_privilege';
  end if;
  if p_nivel = 0 then
    if exists (select 1 from funcoes_usuario where user_id = p_user and estabelecimento_id = p_estab) then
      update acessos_estabelecimento set papel = 'setor'::papel_local where user_id = p_user and estabelecimento_id = p_estab;
    else
      delete from acessos_estabelecimento where user_id = p_user and estabelecimento_id = p_estab;
    end if;
    return;
  end if;
  if v_papel is null then raise exception 'Nível inválido (use 1 a 4)' using errcode = 'check_violation'; end if;
  insert into acessos_estabelecimento (user_id, estabelecimento_id, papel)
  values (p_user, p_estab, v_papel::papel_local)
  on conflict (user_id, estabelecimento_id) do update set papel = excluded.papel;
end $$;

-- ---------------------------------------------------------------------
-- 2. Cortes porcionados e tipo de controle
--    porcao  → conta porções de gramatura fixa (ex.: Ancho 200 g)
--    peso    → controla em gramas (ex.: costela desfiada, aparas do hambúrguer)
--    unidade → conta unidades (ex.: camarão 31/40); gramatura = peso médio, opcional
-- ---------------------------------------------------------------------
create table if not exists cortes_porcionados (
  id                 uuid primary key default gen_random_uuid(),
  nome               text not null check (length(btrim(nome)) between 2 and 80),
  controle           text not null default 'porcao' check (controle in ('porcao', 'peso', 'unidade')),
  gramatura_g        numeric check (gramatura_g > 0),
  insumo_id          uuid references insumos(id),          -- proteína de origem (ex.: Filé mignon)
  receita_id         uuid references receitas(id),         -- reservado: preparo correspondente nas fichas
  estabelecimento_id uuid references estabelecimentos(id), -- nulo = todas as casas
  ativo              boolean not null default true,
  criado_por         uuid default auth.uid(),
  criado_em          timestamptz not null default now(),
  check (controle <> 'porcao' or gramatura_g is not null),
  check (controle <> 'peso' or gramatura_g is null)
);
create unique index if not exists cortes_porcionados_unico
  on cortes_porcionados (lower(btrim(nome)), controle, coalesce(gramatura_g, 0),
                         coalesce(estabelecimento_id, '00000000-0000-0000-0000-000000000000'));
alter table cortes_porcionados enable row level security;
drop policy if exists leitura on cortes_porcionados;
create policy leitura on cortes_porcionados for select
  using (eh_admin() or (estabelecimento_id is null and usuario_ativo()) or papel_em(estabelecimento_id) is not null);
revoke all on cortes_porcionados from public;
grant select on cortes_porcionados to authenticated;

-- Cria ou altera um corte. Casa nula (todas as casas) só o administrador; casa própria, o proprietário.
create or replace function public.salvar_corte(p_id uuid, p_nome text, p_gramatura_g numeric, p_insumo uuid,
                                               p_estab uuid, p_ativo boolean default true, p_controle text default 'porcao')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_atual cortes_porcionados; v_gram numeric;
begin
  if auth.uid() is not null and not (eh_admin() or (p_estab is not null and papel_em(p_estab) in ('admin', 'gestor'))) then
    raise exception 'Só o administrador ou o proprietário da casa cadastra cortes' using errcode = 'insufficient_privilege';
  end if;
  if nullif(btrim(coalesce(p_nome, '')), '') is null then raise exception 'Informe o nome do corte' using errcode = 'check_violation'; end if;
  if coalesce(p_controle, '') not in ('porcao', 'peso', 'unidade') then
    raise exception 'Tipo de controle inválido' using errcode = 'check_violation';
  end if;
  v_gram := case when p_controle = 'peso' then null else nullif(p_gramatura_g, 0) end;
  if p_controle = 'porcao' and coalesce(v_gram, 0) <= 0 then
    raise exception 'Informe a gramatura da porção em gramas' using errcode = 'check_violation';
  end if;
  if p_id is null then
    insert into cortes_porcionados (nome, controle, gramatura_g, insumo_id, estabelecimento_id, ativo)
    values (btrim(p_nome), p_controle, v_gram, p_insumo, p_estab, coalesce(p_ativo, true))
    returning id into v_id;
  else
    select * into v_atual from cortes_porcionados where id = p_id;
    if not found then raise exception 'Corte não encontrado' using errcode = 'no_data_found'; end if;
    if auth.uid() is not null and not eh_admin() and v_atual.estabelecimento_id is distinct from p_estab then
      raise exception 'Só o administrador muda a casa de um corte' using errcode = 'insufficient_privilege';
    end if;
    -- gramatura e tipo de controle só mudam enquanto o corte não tem produção (senão, crie outro corte)
    if exists (select 1 from producao_porcionados_itens where corte_id = p_id)
       and (v_atual.gramatura_g is distinct from v_gram or v_atual.controle <> p_controle) then
      raise exception 'Este corte já tem produção: para outra gramatura ou outro controle, cadastre um novo corte' using errcode = 'check_violation';
    end if;
    update cortes_porcionados set nome = btrim(p_nome), controle = p_controle, gramatura_g = v_gram, insumo_id = p_insumo,
           estabelecimento_id = p_estab, ativo = coalesce(p_ativo, true)
     where id = p_id returning id into v_id;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 3. Composição dos pratos: quanto de cada corte sai em cada prato vendido
--    (porções, gramas ou unidades, conforme o controle do corte).
--    A ligação com o produto do Gibar e a baixa pelas vendas vêm na fatia 2.
-- ---------------------------------------------------------------------
create table if not exists pratos_porcionados (
  id                 uuid primary key default gen_random_uuid(),
  estabelecimento_id uuid not null references estabelecimentos(id),
  nome               text not null check (length(btrim(nome)) between 2 and 120),
  executivo          boolean not null default false,          -- prato executivo (almoço)
  ativo              boolean not null default true,
  criado_por         uuid default auth.uid(),
  criado_em          timestamptz not null default now()
);
create unique index if not exists pratos_porcionados_unico on pratos_porcionados (estabelecimento_id, lower(btrim(nome)));

create table if not exists pratos_porcionados_itens (
  prato_id    uuid not null references pratos_porcionados(id) on delete cascade,
  corte_id    uuid not null references cortes_porcionados(id),
  quantidade  numeric not null check (quantidade > 0),
  primary key (prato_id, corte_id)
);

alter table pratos_porcionados       enable row level security;
alter table pratos_porcionados_itens enable row level security;
drop policy if exists leitura on pratos_porcionados;
create policy leitura on pratos_porcionados for select using (tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
drop policy if exists leitura on pratos_porcionados_itens;
create policy leitura on pratos_porcionados_itens for select using (
  exists (select 1 from pratos_porcionados p where p.id = prato_id
           and (tem_funcao(p.estabelecimento_id, 'nutricao') or pode_ver_custos(p.estabelecimento_id))));
revoke all on pratos_porcionados, pratos_porcionados_itens from public;
grant select on pratos_porcionados, pratos_porcionados_itens to authenticated;

-- Cria ou altera um prato e substitui a composição. p_itens: [{corte_id, quantidade}]
create or replace function public.salvar_prato_porcionados(p_id uuid, p_estab uuid, p_nome text, p_executivo boolean,
                                                           p_itens jsonb, p_ativo boolean default true)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; n int;
begin
  if auth.uid() is not null and not (eh_admin() or papel_em(p_estab) in ('admin', 'gestor')) then
    raise exception 'Só o administrador ou o proprietário da casa define os pratos' using errcode = 'insufficient_privilege';
  end if;
  if nullif(btrim(coalesce(p_nome, '')), '') is null then raise exception 'Informe o nome do prato' using errcode = 'check_violation'; end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_itens, '[]')) x
      left join cortes_porcionados c on c.id = (x->>'corte_id')::uuid
     where c.id is null or not (c.estabelecimento_id is null or c.estabelecimento_id = p_estab)
        or coalesce((x->>'quantidade')::numeric, 0) <= 0
        or (c.controle in ('porcao', 'unidade') and (x->>'quantidade')::numeric <> trunc((x->>'quantidade')::numeric))) then
    raise exception 'Composição inválida: corte de outra casa ou quantidade inválida (porções e unidades são inteiras)' using errcode = 'check_violation';
  end if;
  if p_id is null then
    insert into pratos_porcionados (estabelecimento_id, nome, executivo, ativo)
    values (p_estab, btrim(p_nome), coalesce(p_executivo, false), coalesce(p_ativo, true)) returning id into v_id;
  else
    update pratos_porcionados set nome = btrim(p_nome), executivo = coalesce(p_executivo, false), ativo = coalesce(p_ativo, true)
     where id = p_id and estabelecimento_id = p_estab returning id into v_id;
    if v_id is null then raise exception 'Prato não encontrado' using errcode = 'no_data_found'; end if;
    delete from pratos_porcionados_itens where prato_id = v_id;
  end if;
  insert into pratos_porcionados_itens (prato_id, corte_id, quantidade)
  select v_id, (x->>'corte_id')::uuid, sum((x->>'quantidade')::numeric)
    from jsonb_array_elements(coalesce(p_itens, '[]')) x group by 2;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Informe pelo menos um corte no prato' using errcode = 'check_violation'; end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------------
-- 4. Produção do açougue e conferência
--    Quantidades na unidade do corte: porções, gramas (peso) ou unidades.
-- ---------------------------------------------------------------------
create table if not exists producoes_porcionados (
  id                   uuid primary key default gen_random_uuid(),
  numero               bigint generated always as identity,
  estabelecimento_id   uuid not null references estabelecimentos(id),
  insumo_id            uuid references insumos(id),     -- proteína bruta beneficiada
  lote_origem          text,                            -- lote / nota da proteína bruta
  peso_bruto_g         numeric check (peso_bruto_g > 0),
  aparas_g             numeric not null default 0 check (aparas_g >= 0),   -- aparas sem destinação
  validade             date not null,
  observacao           text,
  status               text not null default 'aguardando'
                       check (status in ('aguardando', 'reconferencia', 'recebida', 'recebida_com_divergencia', 'recusada')),
  produzido_por        uuid not null default auth.uid(),
  produzido_em         timestamptz not null default now(),
  motivo_reconferencia text,
  aparas_recebidas_g   numeric check (aparas_recebidas_g >= 0),
  parecer              text,
  conferido_por        uuid,
  conferido_em         timestamptz
);
create index if not exists producoes_porcionados_casa on producoes_porcionados (estabelecimento_id, status, produzido_em desc);

create table if not exists producao_porcionados_itens (
  id                   uuid primary key default gen_random_uuid(),
  producao_id          uuid not null references producoes_porcionados(id) on delete cascade,
  corte_id             uuid not null references cortes_porcionados(id),
  quantidade_produzida numeric not null check (quantidade_produzida > 0),
  peso_total_g         numeric check (peso_total_g > 0),   -- pesagem do lote (porção e unidade), opcional
  quantidade_recebida  numeric check (quantidade_recebida >= 0),
  nao_conformidade     text,
  unique (producao_id, corte_id)
);
create index if not exists producao_itens_corte on producao_porcionados_itens (corte_id);

create table if not exists fotos_porcionados (
  id           uuid primary key default gen_random_uuid(),
  producao_id  uuid not null references producoes_porcionados(id) on delete cascade,
  caminho      text not null unique,                    -- <casa>/<produção>/<arquivo> no bucket "porcionados"
  enviada_por  uuid default auth.uid(),
  enviada_em   timestamptz not null default now()
);

-- Quem vê uma produção: nutrição e gerência da casa; o açougueiro só as próprias
create or replace function public.ve_producao(p_estab uuid, p_produzido_por uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select tem_funcao(p_estab, 'nutricao') or pode_ver_custos(p_estab)
      or (tem_funcao(p_estab, 'acougue') and p_produzido_por = auth.uid())
$$;
grant execute on function public.ve_producao(uuid, uuid) to authenticated;

alter table producoes_porcionados      enable row level security;
alter table producao_porcionados_itens enable row level security;
alter table fotos_porcionados          enable row level security;
drop policy if exists leitura on producoes_porcionados;
create policy leitura on producoes_porcionados for select using (ve_producao(estabelecimento_id, produzido_por));
drop policy if exists leitura on producao_porcionados_itens;
create policy leitura on producao_porcionados_itens for select using (
  exists (select 1 from producoes_porcionados p where p.id = producao_id and ve_producao(p.estabelecimento_id, p.produzido_por)));
drop policy if exists leitura on fotos_porcionados;
create policy leitura on fotos_porcionados for select using (
  exists (select 1 from producoes_porcionados p where p.id = producao_id and ve_producao(p.estabelecimento_id, p.produzido_por)));
revoke all on producoes_porcionados, producao_porcionados_itens, fotos_porcionados from public;
grant select on producoes_porcionados, producao_porcionados_itens, fotos_porcionados to authenticated;

-- ---------------------------------------------------------------------
-- 5. Estoque (lotes + movimentos) e aparas sem destinação
-- ---------------------------------------------------------------------
create table if not exists lotes_porcoes (
  id                  uuid primary key default gen_random_uuid(),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  corte_id            uuid not null references cortes_porcionados(id),
  producao_item_id    uuid unique references producao_porcionados_itens(id),
  codigo              text not null,
  validade            date not null,
  recebido_em         timestamptz not null default now()
);
create index if not exists lotes_porcoes_casa on lotes_porcoes (estabelecimento_id, corte_id, validade);

create table if not exists movimentos_porcoes (
  id                  bigserial primary key,
  estabelecimento_id  uuid not null references estabelecimentos(id),
  lote_id             uuid not null references lotes_porcoes(id),
  corte_id            uuid not null references cortes_porcionados(id),
  tipo                text not null check (tipo in ('entrada_producao')),  -- vendas, perdas, transferências: fatias 2 e 3
  quantidade          numeric not null check (quantidade <> 0),            -- na unidade do corte; positivo entra, negativo sai
  observacao          text,
  criado_por          uuid default auth.uid(),
  criado_em           timestamptz not null default now()
);
create index if not exists movimentos_porcoes_lote on movimentos_porcoes (lote_id);
create index if not exists movimentos_porcoes_casa on movimentos_porcoes (estabelecimento_id, corte_id, criado_em);

create table if not exists aparas_porcionados (
  id                  uuid primary key default gen_random_uuid(),
  estabelecimento_id  uuid not null references estabelecimentos(id),
  producao_id         uuid not null unique references producoes_porcionados(id),
  insumo_id           uuid references insumos(id),
  peso_g              numeric not null check (peso_g > 0),
  validade            date not null,
  destinacao          text,                           -- nula = destinação pendente
  recebido_por        uuid default auth.uid(),
  recebido_em         timestamptz not null default now()
);

drop trigger if exists somente_insercao on movimentos_porcoes;
create trigger somente_insercao before update or delete on movimentos_porcoes
  for each row execute function calc.tg_somente_insercao();
drop trigger if exists somente_insercao on lotes_porcoes;
create trigger somente_insercao before update or delete on lotes_porcoes
  for each row execute function calc.tg_somente_insercao();

alter table lotes_porcoes       enable row level security;
alter table movimentos_porcoes  enable row level security;
alter table aparas_porcionados  enable row level security;
-- lotes: nutrição, cozinha e gerência; movimentos e aparas: nutrição e gerência
drop policy if exists leitura on lotes_porcoes;
create policy leitura on lotes_porcoes for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or tem_funcao(estabelecimento_id, 'cozinha') or pode_ver_custos(estabelecimento_id));
drop policy if exists leitura on movimentos_porcoes;
create policy leitura on movimentos_porcoes for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
drop policy if exists leitura on aparas_porcionados;
create policy leitura on aparas_porcionados for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));
revoke all on lotes_porcoes, movimentos_porcoes, aparas_porcionados from public;
grant select on lotes_porcoes, movimentos_porcoes, aparas_porcionados to authenticated;

-- auditoria (quem fez o quê, antes e depois)
do $$
declare t text;
begin
  foreach t in array array['funcoes_usuario', 'cortes_porcionados', 'pratos_porcionados', 'pratos_porcionados_itens',
                           'producoes_porcionados', 'producao_porcionados_itens', 'aparas_porcionados']
  loop
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I
                    for each row execute function calc.tg_auditar()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 6. Funções do fluxo
-- ---------------------------------------------------------------------

-- Itens [{corte_id, quantidade, peso_total_g}] → valida cortes da casa e grava na produção
create or replace function calc.gravar_itens_producao(p_producao uuid, p_estab uuid, p_itens jsonb)
returns void language plpgsql security definer set search_path = public, calc as $$
declare n int;
begin
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_itens, '[]')) x
     where coalesce((x->>'quantidade')::numeric, 0) > 0
       and not exists (select 1 from cortes_porcionados c where c.id = (x->>'corte_id')::uuid and c.ativo
                          and (c.estabelecimento_id is null or c.estabelecimento_id = p_estab))) then
    raise exception 'Corte inválido ou inativo nesta casa' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_itens, '[]')) x
      join cortes_porcionados c on c.id = (x->>'corte_id')::uuid
     where c.controle in ('porcao', 'unidade') and (x->>'quantidade')::numeric <> trunc((x->>'quantidade')::numeric)) then
    raise exception 'Porções e unidades são números inteiros' using errcode = 'check_violation';
  end if;
  if (select count(*) <> count(distinct x->>'corte_id') from jsonb_array_elements(coalesce(p_itens, '[]')) x
       where coalesce((x->>'quantidade')::numeric, 0) > 0) then
    raise exception 'O mesmo corte aparece duas vezes' using errcode = 'check_violation';
  end if;
  insert into producao_porcionados_itens (producao_id, corte_id, quantidade_produzida, peso_total_g)
  select p_producao, c.id, (x->>'quantidade')::numeric,
         case when c.controle = 'peso' then null else nullif((x->>'peso_total_g')::numeric, 0) end
    from jsonb_array_elements(coalesce(p_itens, '[]')) x
    join cortes_porcionados c on c.id = (x->>'corte_id')::uuid
   where coalesce((x->>'quantidade')::numeric, 0) > 0;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Informe a quantidade de pelo menos um corte' using errcode = 'check_violation'; end if;
end $$;
revoke all on function calc.gravar_itens_producao(uuid, uuid, jsonb) from public;

-- Açougue: registra o beneficiamento finalizado (fica aguardando a conferência da nutrição)
create or replace function public.registrar_producao_porcionados(
  p_estab uuid, p_insumo uuid, p_lote_origem text, p_peso_bruto_g numeric, p_validade date,
  p_aparas_g numeric, p_itens jsonb, p_obs text default null)
returns uuid language plpgsql security definer set search_path = public, calc as $$
declare v_id uuid;
begin
  if auth.uid() is not null and not tem_funcao(p_estab, 'acougue') then
    raise exception 'Só o açougue registra produção' using errcode = 'insufficient_privilege';
  end if;
  if p_validade is null then raise exception 'Informe a validade' using errcode = 'check_violation'; end if;
  if p_validade < (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'A validade já passou' using errcode = 'check_violation';
  end if;
  insert into producoes_porcionados (estabelecimento_id, insumo_id, lote_origem, peso_bruto_g, aparas_g, validade, observacao)
  values (p_estab, p_insumo, nullif(btrim(coalesce(p_lote_origem, '')), ''), nullif(p_peso_bruto_g, 0),
          coalesce(p_aparas_g, 0), p_validade, nullif(btrim(coalesce(p_obs, '')), ''))
  returning id into v_id;
  perform calc.gravar_itens_producao(v_id, p_estab, p_itens);
  return v_id;
end $$;

-- Açougue: corrige a própria produção quando a nutrição pede reconferência
create or replace function public.corrigir_producao_porcionados(
  p_producao uuid, p_itens jsonb, p_aparas_g numeric, p_obs text default null)
returns void language plpgsql security definer set search_path = public, calc as $$
declare p producoes_porcionados;
begin
  select * into p from producoes_porcionados where id = p_producao for update;
  if not found then raise exception 'Produção não encontrada' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and (p.produzido_por <> auth.uid() or not tem_funcao(p.estabelecimento_id, 'acougue')) then
    raise exception 'Só quem registrou a produção a corrige' using errcode = 'insufficient_privilege';
  end if;
  if p.status <> 'reconferencia' then
    raise exception 'Só dá para corrigir quando a nutrição pede reconferência' using errcode = 'check_violation';
  end if;
  delete from producao_porcionados_itens where producao_id = p_producao;
  perform calc.gravar_itens_producao(p_producao, p.estabelecimento_id, p_itens);
  update producoes_porcionados
     set aparas_g = coalesce(p_aparas_g, aparas_g), status = 'aguardando',
         observacao = coalesce(nullif(btrim(coalesce(p_obs, '')), ''), observacao)
   where id = p_producao;
end $$;

-- Confere se quem chama pode decidir sobre a produção (nutrição e não o próprio açougueiro)
create or replace function calc.exigir_conferente(p producoes_porcionados) returns void
language plpgsql stable security definer set search_path = public, calc as $$
begin
  if auth.uid() is not null and not tem_funcao(p.estabelecimento_id, 'nutricao') then
    raise exception 'Só a nutrição confere a produção' using errcode = 'insufficient_privilege';
  end if;
  if p.produzido_por = auth.uid() then
    raise exception 'Quem registrou a produção não pode conferi-la' using errcode = 'insufficient_privilege';
  end if;
  if p.status <> 'aguardando' then
    raise exception 'Esta produção não está aguardando conferência' using errcode = 'check_violation';
  end if;
end $$;
revoke all on function calc.exigir_conferente(producoes_porcionados) from public;

-- Nutrição: confere item a item. p_itens: [{item_id, recebida, nao_conformidade}]
-- Só o que foi recebido entra no estoque, em um lote por corte. Qualquer diferença é divergência.
create or replace function public.conferir_producao_porcionados(
  p_producao uuid, p_itens jsonb, p_aparas_recebidas_g numeric default null, p_parecer text default null)
returns text language plpgsql security definer set search_path = public, calc as $$
declare
  p producoes_porcionados;
  it record;
  v_lote uuid;
  v_divergencia boolean := false;
  v_status text;
  n int := 0;
begin
  select * into p from producoes_porcionados where id = p_producao for update;
  if not found then raise exception 'Produção não encontrada' using errcode = 'no_data_found'; end if;
  perform calc.exigir_conferente(p);

  for it in
    select i.*, c.controle, x.recebida, x.nc
      from producao_porcionados_itens i
      join cortes_porcionados c on c.id = i.corte_id
      left join (select (e->>'item_id')::uuid item_id, (e->>'recebida')::numeric recebida,
                        nullif(btrim(coalesce(e->>'nao_conformidade', '')), '') nc
                   from jsonb_array_elements(coalesce(p_itens, '[]')) e) x on x.item_id = i.id
     where i.producao_id = p_producao
     order by i.id
  loop
    if it.recebida is null then
      raise exception 'Informe a quantidade recebida de todos os cortes' using errcode = 'check_violation';
    end if;
    if it.recebida < 0 then raise exception 'Quantidade recebida não pode ser negativa' using errcode = 'check_violation'; end if;
    if it.controle in ('porcao', 'unidade') and it.recebida <> trunc(it.recebida) then
      raise exception 'Porções e unidades recebidas são números inteiros' using errcode = 'check_violation';
    end if;
    n := n + 1;
    update producao_porcionados_itens set quantidade_recebida = it.recebida, nao_conformidade = it.nc where id = it.id;
    if it.recebida <> it.quantidade_produzida or it.nc is not null then v_divergencia := true; end if;
    if it.recebida > 0 then
      insert into lotes_porcoes (estabelecimento_id, corte_id, producao_item_id, codigo, validade)
      values (p.estabelecimento_id, it.corte_id, it.id, format('P%s-%s', p.numero, n), p.validade)
      returning id into v_lote;
      insert into movimentos_porcoes (estabelecimento_id, lote_id, corte_id, tipo, quantidade, observacao)
      values (p.estabelecimento_id, v_lote, it.corte_id, 'entrada_producao', it.recebida, format('Produção nº %s', p.numero));
    end if;
  end loop;

  if coalesce(p_aparas_recebidas_g, p.aparas_g) <> p.aparas_g then v_divergencia := true; end if;
  if coalesce(p_aparas_recebidas_g, p.aparas_g) > 0 then
    insert into aparas_porcionados (estabelecimento_id, producao_id, insumo_id, peso_g, validade)
    values (p.estabelecimento_id, p.id, p.insumo_id, coalesce(p_aparas_recebidas_g, p.aparas_g), p.validade);
  end if;

  v_status := case when not exists (select 1 from producao_porcionados_itens where producao_id = p_producao and quantidade_recebida > 0)
                   then 'recusada'
                   when v_divergencia then 'recebida_com_divergencia' else 'recebida' end;
  update producoes_porcionados
     set status = v_status, aparas_recebidas_g = coalesce(p_aparas_recebidas_g, p.aparas_g),
         parecer = nullif(btrim(coalesce(p_parecer, '')), ''), conferido_por = auth.uid(), conferido_em = now()
   where id = p_producao;
  return v_status;
end $$;

-- Nutrição: devolve ao açougueiro para reconferir (nada entra no estoque)
create or replace function public.solicitar_reconferencia_porcionados(p_producao uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, calc as $$
declare p producoes_porcionados;
begin
  select * into p from producoes_porcionados where id = p_producao for update;
  if not found then raise exception 'Produção não encontrada' using errcode = 'no_data_found'; end if;
  perform calc.exigir_conferente(p);
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Diga o que precisa ser reconferido' using errcode = 'check_violation';
  end if;
  update producoes_porcionados set status = 'reconferencia', motivo_reconferencia = btrim(p_motivo) where id = p_producao;
end $$;

-- Nutrição: recusa a produção inteira (nada entra no estoque)
create or replace function public.recusar_producao_porcionados(p_producao uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public, calc as $$
declare p producoes_porcionados;
begin
  select * into p from producoes_porcionados where id = p_producao for update;
  if not found then raise exception 'Produção não encontrada' using errcode = 'no_data_found'; end if;
  perform calc.exigir_conferente(p);
  if nullif(btrim(coalesce(p_motivo, '')), '') is null then
    raise exception 'Informe o motivo da recusa' using errcode = 'check_violation';
  end if;
  update producao_porcionados_itens set quantidade_recebida = 0 where producao_id = p_producao;
  update producoes_porcionados set status = 'recusada', parecer = btrim(p_motivo), aparas_recebidas_g = 0,
         conferido_por = auth.uid(), conferido_em = now()
   where id = p_producao;
end $$;

-- Foto anexada (açougue na própria produção; nutrição em qualquer produção da casa)
create or replace function public.registrar_foto_porcionados(p_producao uuid, p_caminho text)
returns void language plpgsql security definer set search_path = public as $$
declare p producoes_porcionados;
begin
  select * into p from producoes_porcionados where id = p_producao;
  if not found then raise exception 'Produção não encontrada' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not (tem_funcao(p.estabelecimento_id, 'nutricao')
       or (tem_funcao(p.estabelecimento_id, 'acougue') and p.produzido_por = auth.uid())) then
    raise exception 'Sem permissão para anexar foto nesta produção' using errcode = 'insufficient_privilege';
  end if;
  if p_caminho is null or split_part(p_caminho, '/', 1) <> p.estabelecimento_id::text
     or split_part(p_caminho, '/', 2) <> p.id::text then
    raise exception 'Caminho de foto inválido' using errcode = 'check_violation';
  end if;
  insert into fotos_porcionados (producao_id, caminho) values (p_producao, p_caminho) on conflict (caminho) do nothing;
end $$;

-- Lista de produções com os nomes de quem produziu e de quem conferiu (respeita quem vê cada produção).
-- porcoes_*: só os cortes controlados por porção.
create or replace function public.producoes_porcionados_resumo(p_estab uuid, p_status text[] default null,
                                                               p_limite int default 50, p_id uuid default null)
returns table (id uuid, numero bigint, status text, produzido_em timestamptz, produzido_por uuid, produtor text,
               conferente text, conferido_em timestamptz, validade date, cortes bigint,
               porcoes_produzidas numeric, porcoes_recebidas numeric, motivo_reconferencia text)
language sql stable security definer set search_path = public as $$
  select p.id, p.numero, p.status, p.produzido_em, p.produzido_por, pp.nome, pc.nome, p.conferido_em, p.validade,
         (select count(*) from producao_porcionados_itens i where i.producao_id = p.id),
         (select coalesce(sum(i.quantidade_produzida), 0) from producao_porcionados_itens i
            join cortes_porcionados c on c.id = i.corte_id where i.producao_id = p.id and c.controle = 'porcao'),
         (select sum(i.quantidade_recebida) from producao_porcionados_itens i
            join cortes_porcionados c on c.id = i.corte_id where i.producao_id = p.id and c.controle = 'porcao'),
         p.motivo_reconferencia
    from producoes_porcionados p
    left join perfis pp on pp.user_id = p.produzido_por
    left join perfis pc on pc.user_id = p.conferido_por
   where p.estabelecimento_id = p_estab
     and ve_producao(p.estabelecimento_id, p.produzido_por)
     and (p_status is null or p.status = any (p_status))
     and (p_id is null or p.id = p_id)
   order by p.produzido_em desc
   limit greatest(coalesce(p_limite, 50), 1)
$$;
grant execute on function public.producoes_porcionados_resumo(uuid, text[], int, uuid) to authenticated;

-- Estoque por corte (nutrição, cozinha e gerência). Sem R$.
-- quantidade: porções, gramas ou unidades; peso_g: equivalente em gramas quando se sabe.
create or replace function public.estoque_porcoes(p_estab uuid)
returns table (corte_id uuid, corte text, controle text, gramatura_g numeric, quantidade numeric, peso_g numeric,
               lotes bigint, proxima_validade date, vencidas numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or tem_funcao(p_estab, 'cozinha') or pode_ver_custos(p_estab)) then
    raise exception 'Sem acesso ao estoque de porções desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  with saldo as (
    select l.id, l.corte_id, l.validade, sum(m.quantidade) qtd
      from lotes_porcoes l join movimentos_porcoes m on m.lote_id = l.id
     where l.estabelecimento_id = p_estab
     group by l.id
    having sum(m.quantidade) > 0
  )
  select c.id, c.nome, c.controle, c.gramatura_g, sum(s.qtd),
         case when c.controle = 'peso' then sum(s.qtd) else sum(s.qtd) * c.gramatura_g end,
         count(*), min(s.validade),
         coalesce(sum(s.qtd) filter (where s.validade < (now() at time zone 'America/Sao_Paulo')::date), 0)
    from saldo s join cortes_porcionados c on c.id = s.corte_id
   group by c.id
   order by c.nome, c.gramatura_g;
end $$;

-- Lotes com saldo (para a tela de estoque)
create or replace function public.lotes_porcoes_saldo(p_estab uuid)
returns table (lote_id uuid, codigo text, corte_id uuid, quantidade numeric, validade date, recebido_em timestamptz, producao_numero bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not (tem_funcao(p_estab, 'nutricao') or tem_funcao(p_estab, 'cozinha') or pode_ver_custos(p_estab)) then
    raise exception 'Sem acesso ao estoque de porções desta casa' using errcode = 'insufficient_privilege';
  end if;
  return query
  select l.id, l.codigo, l.corte_id, sum(m.quantidade), l.validade, l.recebido_em, pr.numero
    from lotes_porcoes l
    join movimentos_porcoes m on m.lote_id = l.id
    left join producao_porcionados_itens i on i.id = l.producao_item_id
    left join producoes_porcionados pr on pr.id = i.producao_id
   where l.estabelecimento_id = p_estab
   group by l.id, pr.numero
  having sum(m.quantidade) > 0
   order by l.validade, l.codigo;
end $$;

grant execute on function public.salvar_corte(uuid, text, numeric, uuid, uuid, boolean, text) to authenticated;
grant execute on function public.salvar_prato_porcionados(uuid, uuid, text, boolean, jsonb, boolean) to authenticated;
grant execute on function public.registrar_producao_porcionados(uuid, uuid, text, numeric, date, numeric, jsonb, text) to authenticated;
grant execute on function public.corrigir_producao_porcionados(uuid, jsonb, numeric, text) to authenticated;
grant execute on function public.conferir_producao_porcionados(uuid, jsonb, numeric, text) to authenticated;
grant execute on function public.solicitar_reconferencia_porcionados(uuid, text) to authenticated;
grant execute on function public.recusar_producao_porcionados(uuid, text) to authenticated;
grant execute on function public.registrar_foto_porcionados(uuid, text) to authenticated;
grant execute on function public.estoque_porcoes(uuid) to authenticated;
grant execute on function public.lotes_porcoes_saldo(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Fotos: bucket privado "porcionados", pasta <casa>/<produção>/
--    (só existe no Supabase; no banco de teste esta parte é pulada)
-- ---------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('porcionados', 'porcionados', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
  on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

  execute 'drop policy if exists "porcionados: leitura" on storage.objects';
  execute $p$create policy "porcionados: leitura" on storage.objects for select to authenticated
    using (bucket_id = 'porcionados' and exists (
      select 1 from public.producoes_porcionados p
       where p.id::text = (storage.foldername(name))[2]
         and p.estabelecimento_id::text = (storage.foldername(name))[1]
         and public.ve_producao(p.estabelecimento_id, p.produzido_por)))$p$;
  execute 'drop policy if exists "porcionados: envia" on storage.objects';
  execute $p$create policy "porcionados: envia" on storage.objects for insert to authenticated
    with check (bucket_id = 'porcionados' and exists (
      select 1 from public.producoes_porcionados p
       where p.id::text = (storage.foldername(name))[2]
         and p.estabelecimento_id::text = (storage.foldername(name))[1]
         and (public.tem_funcao(p.estabelecimento_id, 'nutricao')
              or (public.tem_funcao(p.estabelecimento_id, 'acougue') and p.produzido_por = auth.uid()))))$p$;
end $$;
