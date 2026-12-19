-- =====================================================================
-- 0043 — Só proteínas no recebimento e no beneficiamento
-- Proteína é o insumo cuja categoria (ou a categoria acima dela) é de
-- carne: Bovino, Suíno, Aves/Frango, Pescados/Peixes/Frutos do mar,
-- Cordeiro/Caprino, Carnes ou Proteínas. "Proteínas vegetais" e
-- "Laticínios" não contam. Para uma proteína aparecer nas listas, basta
-- colocá-la numa dessas categorias no cadastro de insumos.
-- Vale para registros novos. Pode rodar de novo.
-- =====================================================================

-- Nome sem acento e em minúsculas, para comparar categorias
create or replace function calc.sem_acento(p text) returns text
language sql immutable as $$
  select translate(lower(coalesce(p, '')), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn')
$$;

-- A categoria (ou alguma acima dela) é de proteína animal?
create or replace function calc.categoria_proteina(p_categoria uuid) returns boolean
language sql stable set search_path = public, calc as $$
  with recursive acima(id, nome, pai_id, nivel) as (
    select id, nome, pai_id, 1 from categorias where id = p_categoria and escopo = 'insumo'
    union all
    select c.id, c.nome, c.pai_id, a.nivel + 1 from categorias c join acima a on c.id = a.pai_id where a.nivel < 10
  )
  select coalesce(bool_or(calc.sem_acento(nome) ~ '(bovin|suin|\maves?\M|frango|pescad|peixe|frutos do mar|cordeiro|caprin|carne|prote)'
                          and calc.sem_acento(nome) !~ '(vegeta|laticin)'), false)
    from acima
$$;

-- Lista de proteínas para o recebimento e o beneficiamento (ativas, medidas em peso)
create or replace function public.proteinas()
returns table (id uuid, nome text)
language sql stable security definer set search_path = public, calc as $$
  select i.id, i.nome from insumos i
   where i.ativo and i.dimensao = 'massa' and calc.categoria_proteina(i.categoria_id)
     and auth.uid() is not null
   order by i.nome
$$;

-- No recebimento, cada caixa tem de ser de uma proteína
create or replace function calc.tg_caixa_proteina() returns trigger
language plpgsql security definer set search_path = public, calc as $$
begin
  if not exists (select 1 from insumos where id = new.insumo_id and calc.categoria_proteina(categoria_id)) then
    raise exception 'Caixa %: o produto não está cadastrado como proteína (confira a categoria do insumo)', new.numero
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists proteina on caixas_recebidas;
create trigger proteina before insert on caixas_recebidas
  for each row execute function calc.tg_caixa_proteina();

revoke all on function calc.sem_acento(text), calc.categoria_proteina(uuid), calc.tg_caixa_proteina() from public;
revoke all on function public.proteinas() from public;
grant execute on function public.proteinas() to authenticated;
