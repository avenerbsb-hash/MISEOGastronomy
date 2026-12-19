-- =====================================================================
-- 0041 — Recebimento de proteínas pelo estoque
-- O estoquista registra a nota e cada caixa: produto, etiqueta do
-- fabricante (lote e validade), pesagem da mercadoria e do papelão,
-- conservação, temperatura e qualidade. Cada caixa ganha um código
-- (ex.: R12-3) que vai escrito nela. No beneficiamento, o açougue digita
-- esse código: a proteína e o lote vêm da caixa, e cada caixa só pode ser
-- beneficiada uma vez. Sem R$: o estoquista não vê custos. Pode rodar de novo.
-- =====================================================================

-- Quem recebe: estoque (nível 2), gerência e proprietário
create or replace function public.pode_receber(p_estab uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(papel_em(p_estab) in ('admin', 'gestor', 'gerente', 'estoquista'), false)
$$;
-- Quem vê os recebimentos: quem recebe e a nutrição (auditoria da entrada)
create or replace function public.ve_recebimento(p_estab uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select pode_receber(p_estab) or tem_funcao(p_estab, 'nutricao')
$$;

create table if not exists recebimentos_proteina (
  id                  uuid primary key default gen_random_uuid(),
  numero              bigint generated always as identity,
  estabelecimento_id  uuid not null references estabelecimentos(id),
  nota                text not null check (length(btrim(nota)) between 1 and 60),
  fornecedor          text check (length(fornecedor) <= 120),
  observacao          text check (length(observacao) <= 500),
  recebido_por        uuid not null default auth.uid(),
  recebido_em         timestamptz not null default now()
);
create index if not exists recebimentos_proteina_casa on recebimentos_proteina (estabelecimento_id, recebido_em desc);

create table if not exists caixas_recebidas (
  id                   uuid primary key default gen_random_uuid(),
  recebimento_id       uuid not null references recebimentos_proteina(id) on delete cascade,
  estabelecimento_id   uuid not null references estabelecimentos(id),
  numero               int not null check (numero between 1 and 60),
  codigo               text not null,
  insumo_id            uuid not null references insumos(id),
  lote_fabricante      text check (length(lote_fabricante) <= 60),
  validade_fabricante  date,
  peso_bruto_g         numeric not null check (peso_bruto_g > 0),
  papelao_g            numeric not null default 0 check (papelao_g >= 0),
  peso_liquido_g       numeric generated always as (peso_bruto_g - papelao_g) stored,
  conservacao          text not null check (conservacao in ('congelado', 'resfriado')),
  temperatura_c        numeric not null check (temperatura_c between -40 and 40),
  decisao              text not null check (decisao in ('aceita', 'ressalva', 'recusada')),
  observacao           text check (length(observacao) <= 300),
  check (papelao_g < peso_bruto_g),
  unique (recebimento_id, numero),
  unique (estabelecimento_id, codigo)
);

create table if not exists fotos_recebimento (
  id              uuid primary key default gen_random_uuid(),
  recebimento_id  uuid not null references recebimentos_proteina(id) on delete cascade,
  caixa_numero    int,
  tipo            text not null check (tipo in ('nf', 'etiqueta', 'balanca')),
  caminho         text not null unique,      -- <casa>/<recebimento>/<arquivo> no bucket "porcionados"
  enviada_por     uuid default auth.uid(),
  enviada_em      timestamptz not null default now()
);

-- o beneficiamento aponta para a caixa recebida; uma caixa, um beneficiamento
alter table producoes_porcionados add column if not exists caixa_id uuid references caixas_recebidas(id);
create unique index if not exists producoes_porcionados_caixa on producoes_porcionados (caixa_id) where caixa_id is not null;

alter table recebimentos_proteina enable row level security;
alter table caixas_recebidas      enable row level security;
alter table fotos_recebimento     enable row level security;
drop policy if exists leitura on recebimentos_proteina;
create policy leitura on recebimentos_proteina for select using (ve_recebimento(estabelecimento_id));
drop policy if exists leitura on caixas_recebidas;
create policy leitura on caixas_recebidas for select using (ve_recebimento(estabelecimento_id));
drop policy if exists leitura on fotos_recebimento;
create policy leitura on fotos_recebimento for select using (
  exists (select 1 from recebimentos_proteina r where r.id = recebimento_id and ve_recebimento(r.estabelecimento_id)));
revoke all on recebimentos_proteina, caixas_recebidas, fotos_recebimento from public;
grant select on recebimentos_proteina, caixas_recebidas, fotos_recebimento to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on recebimentos_proteina, caixas_recebidas, fotos_recebimento from anon';
  end if;
end $$;

-- recebimento é registro de auditoria: não se altera nem se apaga
drop trigger if exists somente_insercao on recebimentos_proteina;
create trigger somente_insercao before update or delete on recebimentos_proteina
  for each row execute function calc.tg_somente_insercao();
drop trigger if exists somente_insercao on caixas_recebidas;
create trigger somente_insercao before update or delete on caixas_recebidas
  for each row execute function calc.tg_somente_insercao();
do $$
declare t text;
begin
  foreach t in array array['recebimentos_proteina', 'caixas_recebidas'] loop
    execute format('drop trigger if exists auditoria on %I', t);
    execute format('create trigger auditoria after insert or update or delete on %I
                    for each row execute function calc.tg_auditar()', t);
  end loop;
end $$;

-- Temperatura fora do limite: congelado acima de -12 °C, resfriado acima de 7 °C
create or replace function calc.temperatura_fora(p_conservacao text, p_temp numeric) returns boolean
language sql immutable as $$
  select case p_conservacao when 'congelado' then p_temp > -12 when 'resfriado' then p_temp > 7 else false end
$$;

-- Estoque: registra a nota e as caixas. Devolve {id, numero, codigos[]} (os códigos vão escritos nas caixas).
-- p_dados: {nota, fornecedor, observacao,
--           caixas: [{insumo_id, lote_fabricante, validade_fabricante, peso_bruto_g, papelao_g,
--                     conservacao, temperatura_c, decisao, observacao}]}
create or replace function public.registrar_recebimento_proteina(p_estab uuid, p_dados jsonb)
returns jsonb language plpgsql security definer set search_path = public, calc as $$
declare
  v_id uuid; v_numero bigint; v_cx jsonb; v_n int := 0; v_codigos text[] := '{}';
  v_temp numeric; v_cons text; v_dec text; v_obs text; v_val date; v_bruto numeric; v_papelao numeric;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if auth.uid() is not null and not pode_receber(p_estab) then
    raise exception 'Só o estoque, a gerência ou o proprietário registram recebimento' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_dados) <> 'object' or jsonb_typeof(p_dados->'caixas') <> 'array' then
    raise exception 'Dados do recebimento inválidos' using errcode = 'check_violation';
  end if;
  if nullif(btrim(coalesce(p_dados->>'nota', '')), '') is null then
    raise exception 'Informe o número da nota fiscal' using errcode = 'check_violation';
  end if;
  if jsonb_array_length(p_dados->'caixas') = 0 then
    raise exception 'Informe pelo menos uma caixa' using errcode = 'check_violation';
  end if;
  if jsonb_array_length(p_dados->'caixas') > 60 then
    raise exception 'No máximo 60 caixas por recebimento' using errcode = 'check_violation';
  end if;

  insert into recebimentos_proteina (estabelecimento_id, nota, fornecedor, observacao)
  values (p_estab, btrim(p_dados->>'nota'), nullif(btrim(coalesce(p_dados->>'fornecedor', '')), ''),
          nullif(btrim(coalesce(p_dados->>'observacao', '')), ''))
  returning id, numero into v_id, v_numero;

  for v_cx in select x from jsonb_array_elements(p_dados->'caixas') x loop
    v_n := v_n + 1;
    v_cons := v_cx->>'conservacao';
    v_temp := (v_cx->>'temperatura_c')::numeric;
    v_dec := v_cx->>'decisao';
    v_obs := nullif(btrim(coalesce(v_cx->>'observacao', '')), '');
    v_val := (v_cx->>'validade_fabricante')::date;
    v_bruto := (v_cx->>'peso_bruto_g')::numeric;
    v_papelao := coalesce((v_cx->>'papelao_g')::numeric, 0);
    if v_cx->>'insumo_id' is null or not exists (select 1 from insumos where id = (v_cx->>'insumo_id')::uuid) then
      raise exception 'Caixa %: informe o produto', v_n using errcode = 'check_violation';
    end if;
    if v_bruto is null or v_bruto <= 0 then
      raise exception 'Caixa %: informe o peso da mercadoria', v_n using errcode = 'check_violation';
    end if;
    if v_papelao >= v_bruto then
      raise exception 'Caixa %: o papelão não pode pesar mais que a mercadoria', v_n using errcode = 'check_violation';
    end if;
    if v_cons is null or v_temp is null then
      raise exception 'Caixa %: informe a conservação e a temperatura', v_n using errcode = 'check_violation';
    end if;
    if v_dec is null then
      raise exception 'Caixa %: informe se a caixa foi aceita', v_n using errcode = 'check_violation';
    end if;
    if v_val is not null and v_val < v_hoje and v_dec <> 'recusada' then
      raise exception 'Caixa %: produto vencido deve ser recusado', v_n using errcode = 'check_violation';
    end if;
    if calc.temperatura_fora(v_cons, v_temp) and v_dec = 'aceita' then
      raise exception 'Caixa %: temperatura fora do limite; aceite com ressalva ou recuse', v_n using errcode = 'check_violation';
    end if;
    if v_dec in ('ressalva', 'recusada') and v_obs is null then
      raise exception 'Caixa %: explique a ressalva ou a recusa', v_n using errcode = 'check_violation';
    end if;
    insert into caixas_recebidas (recebimento_id, estabelecimento_id, numero, codigo, insumo_id, lote_fabricante,
                                  validade_fabricante, peso_bruto_g, papelao_g, conservacao, temperatura_c, decisao, observacao)
    values (v_id, p_estab, v_n, 'R' || v_numero || '-' || v_n, (v_cx->>'insumo_id')::uuid,
            nullif(btrim(coalesce(v_cx->>'lote_fabricante', '')), ''), v_val, v_bruto, v_papelao,
            v_cons, v_temp, v_dec, v_obs);
    v_codigos := v_codigos || ('R' || v_numero || '-' || v_n);
  end loop;
  return jsonb_build_object('id', v_id, 'numero', v_numero, 'codigos', to_jsonb(v_codigos));
end $$;

-- Foto da nota, da etiqueta ou da balança (caminho <casa>/<recebimento>/<arquivo>)
create or replace function public.registrar_foto_recebimento(p_recebimento uuid, p_caminho text, p_tipo text, p_caixa int default null)
returns void language plpgsql security definer set search_path = public as $$
declare r recebimentos_proteina;
begin
  select * into r from recebimentos_proteina where id = p_recebimento;
  if not found then raise exception 'Recebimento não encontrado' using errcode = 'no_data_found'; end if;
  if auth.uid() is not null and not pode_receber(r.estabelecimento_id) then
    raise exception 'Sem permissão para anexar foto neste recebimento' using errcode = 'insufficient_privilege';
  end if;
  if p_caminho is null or split_part(p_caminho, '/', 1) <> r.estabelecimento_id::text
     or split_part(p_caminho, '/', 2) <> r.id::text then
    raise exception 'Caminho de foto inválido' using errcode = 'check_violation';
  end if;
  if p_caixa is not null and not exists (select 1 from caixas_recebidas where recebimento_id = r.id and numero = p_caixa) then
    raise exception 'Caixa inexistente neste recebimento' using errcode = 'check_violation';
  end if;
  insert into fotos_recebimento (recebimento_id, caixa_numero, tipo, caminho)
  values (r.id, p_caixa, p_tipo, p_caminho) on conflict (caminho) do nothing;
end $$;

-- Lista dos recebimentos da casa
create or replace function public.recebimentos_proteina_lista(p_estab uuid, p_limite int default 30)
returns table (id uuid, numero bigint, nota text, fornecedor text, recebido_em timestamptz, recebedor text,
               caixas bigint, aceitas bigint, ressalvas bigint, recusadas bigint, peso_liquido_g numeric)
language sql stable security definer set search_path = public as $$
  select r.id, r.numero, r.nota, r.fornecedor, r.recebido_em, pf.nome,
         count(c.id), count(c.id) filter (where c.decisao = 'aceita'), count(c.id) filter (where c.decisao = 'ressalva'),
         count(c.id) filter (where c.decisao = 'recusada'), sum(c.peso_liquido_g) filter (where c.decisao <> 'recusada')
    from recebimentos_proteina r
    left join perfis pf on pf.user_id = r.recebido_por
    left join caixas_recebidas c on c.recebimento_id = r.id
   where r.estabelecimento_id = p_estab and ve_recebimento(p_estab)
   group by r.id, pf.nome
   order by r.recebido_em desc
   limit least(greatest(coalesce(p_limite, 30), 1), 200)
$$;

-- Relatório de um recebimento (com o nome dos produtos e o beneficiamento de cada caixa)
create or replace function public.recebimento_proteina(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r recebimentos_proteina; j jsonb;
begin
  select * into r from recebimentos_proteina where id = p_id;
  if not found or not ve_recebimento(r.estabelecimento_id) then return null; end if;
  select jsonb_build_object(
    'id', r.id, 'numero', r.numero, 'nota', r.nota, 'fornecedor', r.fornecedor, 'observacao', r.observacao,
    'recebido_em', r.recebido_em, 'recebedor', (select nome from perfis where user_id = r.recebido_por),
    'casa', (select nome from estabelecimentos where id = r.estabelecimento_id),
    'caixas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'numero', c.numero, 'codigo', c.codigo, 'insumo', i.nome, 'lote_fabricante', c.lote_fabricante,
               'validade_fabricante', c.validade_fabricante, 'peso_bruto_g', c.peso_bruto_g, 'papelao_g', c.papelao_g,
               'peso_liquido_g', c.peso_liquido_g, 'conservacao', c.conservacao, 'temperatura_c', c.temperatura_c,
               'temperatura_fora', calc.temperatura_fora(c.conservacao, c.temperatura_c),
               'decisao', c.decisao, 'observacao', c.observacao,
               'beneficiamento', (select p.numero from producoes_porcionados p where p.caixa_id = c.id))
             order by c.numero)
        from caixas_recebidas c join insumos i on i.id = c.insumo_id where c.recebimento_id = r.id), '[]'))
    into j;
  return j;
end $$;

-- Açougue: encontra a caixa pelo código escrito nela (sem custos)
create or replace function public.caixa_recebida(p_estab uuid, p_codigo text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'id', c.id, 'codigo', c.codigo, 'insumo_id', c.insumo_id, 'insumo', i.nome,
           'lote_fabricante', c.lote_fabricante, 'validade_fabricante', c.validade_fabricante,
           'peso_liquido_g', c.peso_liquido_g, 'recebido_em', r.recebido_em, 'nota', r.nota, 'decisao', c.decisao,
           'beneficiamento', (select p.numero from producoes_porcionados p where p.caixa_id = c.id))
    from caixas_recebidas c
    join recebimentos_proteina r on r.id = c.recebimento_id
    join insumos i on i.id = c.insumo_id
   where c.estabelecimento_id = p_estab
     and upper(c.codigo) = upper(btrim(coalesce(p_codigo, '')))
     and (tem_funcao(p_estab, 'acougue') or ve_recebimento(p_estab))
$$;

-- Beneficiamento: o código digitado liga a produção à caixa recebida
create or replace function calc.tg_ligar_caixa() returns trigger
language plpgsql security definer set search_path = public, calc as $$
declare c caixas_recebidas; v_prod bigint;
begin
  if not new.beneficiamento or new.codigo_caixa is null then return new; end if;
  select * into c from caixas_recebidas
   where estabelecimento_id = new.estabelecimento_id and upper(codigo) = upper(btrim(new.codigo_caixa));
  if not found then return new; end if;   -- caixa sem recebimento registrado (antes do estoque usar o app)
  if c.decisao = 'recusada' then
    raise exception 'A caixa % foi recusada no recebimento e não pode ser beneficiada', c.codigo using errcode = 'check_violation';
  end if;
  select numero into v_prod from producoes_porcionados where caixa_id = c.id;
  if found then
    raise exception 'A caixa % já foi beneficiada (produção nº %)', c.codigo, v_prod using errcode = 'check_violation';
  end if;
  new.caixa_id := c.id;
  new.codigo_caixa := c.codigo;
  new.insumo_id := c.insumo_id;
  new.lote_origem := coalesce(new.lote_origem, c.lote_fabricante);
  return new;
end $$;
drop trigger if exists ligar_caixa on producoes_porcionados;
create trigger ligar_caixa before insert on producoes_porcionados
  for each row execute function calc.tg_ligar_caixa();

-- o relatório do beneficiamento passa a mostrar a caixa recebida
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
    'caixa', (select jsonb_build_object('peso_liquido_g', c.peso_liquido_g, 'recebido_em', rc.recebido_em, 'nota', rc.nota,
                                        'validade_fabricante', c.validade_fabricante)
                from caixas_recebidas c join recebimentos_proteina rc on rc.id = c.recebimento_id where c.id = p.caixa_id),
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

revoke all on function calc.temperatura_fora(text, numeric), calc.tg_ligar_caixa() from public;
revoke all on function public.pode_receber(uuid), public.ve_recebimento(uuid),
  public.registrar_recebimento_proteina(uuid, jsonb), public.registrar_foto_recebimento(uuid, text, text, int),
  public.recebimentos_proteina_lista(uuid, int), public.recebimento_proteina(uuid), public.caixa_recebida(uuid, text) from public;
grant execute on function public.pode_receber(uuid), public.ve_recebimento(uuid),
  public.registrar_recebimento_proteina(uuid, jsonb), public.registrar_foto_recebimento(uuid, text, text, int),
  public.recebimentos_proteina_lista(uuid, int), public.recebimento_proteina(uuid), public.caixa_recebida(uuid, text) to authenticated;

-- Fotos do recebimento no mesmo bucket privado "porcionados", pasta <casa>/<recebimento>/
do $$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  execute 'drop policy if exists "recebimentos: leitura" on storage.objects';
  execute $p$create policy "recebimentos: leitura" on storage.objects for select to authenticated
    using (bucket_id = 'porcionados' and exists (
      select 1 from public.recebimentos_proteina r
       where r.id::text = (storage.foldername(name))[2]
         and r.estabelecimento_id::text = (storage.foldername(name))[1]
         and public.ve_recebimento(r.estabelecimento_id)))$p$;
  execute 'drop policy if exists "recebimentos: envia" on storage.objects';
  execute $p$create policy "recebimentos: envia" on storage.objects for insert to authenticated
    with check (bucket_id = 'porcionados' and exists (
      select 1 from public.recebimentos_proteina r
       where r.id::text = (storage.foldername(name))[2]
         and r.estabelecimento_id::text = (storage.foldername(name))[1]
         and public.pode_receber(r.estabelecimento_id)))$p$;
end $$;
