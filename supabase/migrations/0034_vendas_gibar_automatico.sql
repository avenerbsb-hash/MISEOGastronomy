-- =====================================================================
-- 0034 — Vendas: puxada automática do GIBAR (1 vez por dia, às 11h)
-- • A rota agendada do app (Vercel Cron) entra no GIBAR, pega as vendas por
--   produto dos últimos dias de cada casa e grava aqui, com o mesmo efeito de
--   "Importar planilha" (o período substitui o que já havia; não duplica).
-- • O app não usa a chave secreta do Supabase: as funções abaixo só aceitam
--   a chamada com a senha da integração (a mesma CRON_SECRET da Vercel).
--   O banco guarda só o código (SHA-256) dessa senha, em calc.integracoes.
-- • Cada puxada fica registrada em sincronizacoes_vendas (deu certo ou o erro),
--   e a tela Vendas mostra a última.
-- Pode rodar de novo.
-- =====================================================================

create table if not exists calc.integracoes (
  nome          text primary key,               -- 'gibar'
  chave_hash    text not null,                  -- sha256 (hex) da senha da integração
  atualizado_em timestamptz not null default now()
);
revoke all on calc.integracoes from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on calc.integracoes from anon, authenticated';
  end if;
end $$;

create table if not exists sincronizacoes_vendas (
  id                  bigserial primary key,
  origem              text not null default 'gibar',
  estabelecimento_id  uuid references estabelecimentos(id),   -- vazio = erro geral (ex.: login)
  executado_em        timestamptz not null default now(),
  ok                  boolean not null,
  mensagem            text not null,
  data_inicio         date,
  data_fim            date,
  linhas              int,
  valor_total         numeric(14,2)
);
create index if not exists sincronizacoes_vendas_casa on sincronizacoes_vendas (estabelecimento_id, executado_em desc);

alter table sincronizacoes_vendas enable row level security;
drop policy if exists leitura on sincronizacoes_vendas;
create policy leitura on sincronizacoes_vendas for select
  using (case when estabelecimento_id is null then cardinality((select public.casas_com_custos())::uuid[]) > 0
              else estabelecimento_id = any ((select public.casas_com_custos())::uuid[]) end);
revoke all on sincronizacoes_vendas from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on sincronizacoes_vendas from anon';
  end if;
end $$;
revoke insert, update, delete, truncate on sincronizacoes_vendas from authenticated;
grant select on sincronizacoes_vendas to authenticated;

-- Senha da integração confere?
create or replace function calc.integracao_ok(p_nome text, p_chave text) returns boolean
language sql stable security definer set search_path = public, calc as $$
  select coalesce(length(p_chave), 0) >= 32
     and exists (select 1 from calc.integracoes i
                  where i.nome = p_nome and i.chave_hash = encode(sha256(convert_to(p_chave, 'UTF8')), 'hex'))
$$;

create or replace function calc.exigir_integracao(p_chave text) returns void
language plpgsql stable as $$
begin
  if not calc.integracao_ok('gibar', p_chave) then
    raise exception 'Integração não autorizada' using errcode = 'insufficient_privilege';
  end if;
end $$;

-- Miolo da importação (sem conferir quem chama): usado pela tela e pela integração
create or replace function calc.importar_vendas_linhas(p_estab uuid, p_arquivo text, p_linhas jsonb)
returns jsonb language plpgsql as $$
declare v_id uuid; v_ini date; v_fim date; v_n int; v_total numeric; v_auto int; v_apagadas int;
begin
  if exists (select 1 from estabelecimentos where id = p_estab and nome = 'Casa Demo') then
    raise exception 'A Casa Demo não recebe vendas reais' using errcode = 'check_violation';
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'A planilha não tem linhas de venda' using errcode = 'check_violation';
  end if;

  drop table if exists _lv;
  create temporary table _lv on commit drop as
  select (x->>'data_inicio')::date as data_inicio,
         coalesce((x->>'data_fim')::date, (x->>'data_inicio')::date) as data_fim,
         nullif(btrim(x->>'codigo'), '') as codigo,
         btrim(x->>'produto') as produto,
         nullif(btrim(x->>'tipo'), '') as tipo,
         nullif(btrim(x->>'modo'), '') as modo,
         coalesce((x->>'quantidade')::numeric, 0) as quantidade,
         coalesce((x->>'valor')::numeric, 0) as valor,
         coalesce((x->>'valor_sem_servico')::numeric, (x->>'valor')::numeric, 0) as valor_sem_servico
    from jsonb_array_elements(p_linhas) x;

  if exists (select 1 from _lv where data_inicio is null or nullif(produto, '') is null) then
    raise exception 'Há linhas sem data ou sem produto' using errcode = 'check_violation';
  end if;
  if exists (select 1 from _lv where data_fim < data_inicio) then
    raise exception 'Há linhas com data final antes da inicial' using errcode = 'check_violation';
  end if;
  if exists (select 1 from _lv where data_inicio > calc.hoje_casa()) then
    raise exception 'Há vendas com data no futuro' using errcode = 'check_violation';
  end if;

  select min(data_inicio), max(data_fim), count(*), round(coalesce(sum(valor), 0), 2)
    into v_ini, v_fim, v_n, v_total from _lv;

  -- o período substitui o que já havia
  delete from vendas_produtos
   where estabelecimento_id = p_estab and data_inicio <= v_fim and data_fim >= v_ini;
  get diagnostics v_apagadas = row_count;
  delete from importacoes_vendas iv
   where iv.estabelecimento_id = p_estab
     and not exists (select 1 from vendas_produtos vp where vp.importacao_id = iv.id);

  insert into importacoes_vendas (estabelecimento_id, arquivo, data_inicio, data_fim, linhas, valor_total)
  values (p_estab, left(p_arquivo, 200), v_ini, v_fim, v_n, v_total)
  returning id into v_id;

  insert into vendas_produtos (importacao_id, estabelecimento_id, data_inicio, data_fim, chave, codigo,
                               produto, tipo, modo, quantidade, valor, valor_sem_servico)
  select v_id, p_estab, l.data_inicio, l.data_fim, calc.chave_venda(l.codigo, l.produto), l.codigo,
         l.produto, l.tipo, l.modo, l.quantidade, l.valor, l.valor_sem_servico
    from _lv l;

  -- liga sozinho o produto cujo nome é igual ao de um (único) item do cardápio
  with novos as (
    select distinct vp.chave, calc.nome_venda(vp.produto) as nome_cmp
      from vendas_produtos vp
     where vp.importacao_id = v_id
       and not exists (select 1 from vinculos_venda vv where vv.estabelecimento_id = p_estab and vv.chave = vp.chave)
  ), itens as (
    select nome_cmp, min(item_id::text)::uuid as item_id from calc.itens_venda_casa(p_estab)
     group by nome_cmp having count(*) = 1
  ), par as (
    select distinct on (n.chave) n.chave, i.item_id from novos n join itens i on i.nome_cmp = n.nome_cmp
     order by n.chave
  )
  insert into vinculos_venda (estabelecimento_id, chave, item_id, automatico)
  select p_estab, chave, item_id, true from par
  on conflict do nothing;
  get diagnostics v_auto = row_count;

  return jsonb_build_object('importacao_id', v_id, 'linhas', v_n, 'inicio', v_ini, 'fim', v_fim,
                            'valor_total', v_total, 'ligados_automaticamente', v_auto,
                            'linhas_substituidas', v_apagadas);
end $$;

-- Tela Vendas: confere quem importa e usa o miolo
create or replace function public.importar_vendas(p_estab uuid, p_arquivo text, p_linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_vendas(p_estab);
  return calc.importar_vendas_linhas(p_estab, p_arquivo, p_linhas);
end $$;

-- Integração: casas que podem receber vendas (para casar com as lojas do GIBAR)
create or replace function public.casas_integracao_vendas(p_chave text)
returns table (id uuid, nome text)
language plpgsql stable security definer set search_path = public, calc as $$
begin
  perform calc.exigir_integracao(p_chave);
  return query select e.id, e.nome from estabelecimentos e where e.ativo and e.nome <> 'Casa Demo' order by e.nome;
end $$;

-- Integração: grava as vendas de uma casa e registra a puxada
create or replace function public.importar_vendas_integracao(p_chave text, p_estab uuid, p_arquivo text, p_linhas jsonb)
returns jsonb language plpgsql security definer set search_path = public, calc as $$
declare r jsonb;
begin
  perform calc.exigir_integracao(p_chave);
  r := calc.importar_vendas_linhas(p_estab, p_arquivo, p_linhas);
  insert into sincronizacoes_vendas (estabelecimento_id, ok, mensagem, data_inicio, data_fim, linhas, valor_total)
  values (p_estab, true, 'Vendas puxadas do GIBAR', (r->>'inicio')::date, (r->>'fim')::date,
          (r->>'linhas')::int, (r->>'valor_total')::numeric);
  return r;
end $$;

-- Integração: registra aviso ou erro (casa vazia = erro geral)
create or replace function public.registrar_sincronizacao_vendas(p_chave text, p_estab uuid, p_ok boolean, p_mensagem text)
returns void language plpgsql security definer set search_path = public, calc as $$
begin
  perform calc.exigir_integracao(p_chave);
  insert into sincronizacoes_vendas (estabelecimento_id, ok, mensagem)
  values (p_estab, coalesce(p_ok, false), left(coalesce(p_mensagem, ''), 500));
end $$;

revoke all on function calc.importar_vendas_linhas(uuid, text, jsonb) from public;
revoke all on function public.casas_integracao_vendas(text), public.importar_vendas_integracao(text, uuid, text, jsonb),
                       public.registrar_sincronizacao_vendas(text, uuid, boolean, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    -- a rota agendada chama sem usuário logado (chave publishable); a senha da integração é conferida dentro
    execute 'grant execute on function public.casas_integracao_vendas(text), public.importar_vendas_integracao(text, uuid, text, jsonb),
                                       public.registrar_sincronizacao_vendas(text, uuid, boolean, text) to anon, authenticated';
    execute 'grant execute on function public.importar_vendas(uuid, text, jsonb) to authenticated';
  end if;
end $$;
