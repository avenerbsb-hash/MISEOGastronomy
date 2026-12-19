-- =====================================================================
-- 0044 — A cozinha não registra saída de porções
-- O consumo das porções entra pelo sistema: as vendas do Gibar baixam o
-- estoque sozinhas. A cozinha só consulta as porções disponíveis.
-- Perda, vencimento e refeição da equipe continuam com a nutrição.
-- Pode rodar de novo.
-- =====================================================================

create or replace function public.registrar_saida_porcionados(p_estab uuid, p_corte uuid, p_quantidade numeric,
                                                              p_motivo text, p_observacao text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_controle text; v_id uuid;
begin
  if auth.uid() is not null and not tem_funcao(p_estab, 'nutricao') then
    raise exception 'Só a nutrição registra saídas de porções (as vendas baixam sozinhas)' using errcode = 'insufficient_privilege';
  end if;
  select controle into v_controle from cortes_porcionados
   where id = p_corte and (estabelecimento_id is null or estabelecimento_id = p_estab);
  if v_controle is null then raise exception 'O corte não é desta casa' using errcode = 'check_violation'; end if;
  if coalesce(p_quantidade, 0) <= 0 then raise exception 'Informe a quantidade' using errcode = 'check_violation'; end if;
  if v_controle <> 'peso' and p_quantidade <> trunc(p_quantidade) then
    raise exception 'Porções e unidades são números inteiros' using errcode = 'check_violation';
  end if;
  if coalesce(p_motivo, '') not in ('vencimento', 'perda', 'refeicao_equipe', 'cortesia', 'outro') then
    raise exception 'Motivo inválido' using errcode = 'check_violation';
  end if;
  if length(btrim(coalesce(p_observacao, ''))) < 3 then
    raise exception 'Explique a saída (quem, por quê)' using errcode = 'check_violation';
  end if;
  insert into saidas_porcoes (estabelecimento_id, corte_id, quantidade, motivo, observacao)
  values (p_estab, p_corte, p_quantidade, p_motivo, left(btrim(p_observacao), 500))
  returning id into v_id;
  return v_id;
end $$;

-- Saídas: só nutrição e gerência veem
drop policy if exists leitura on saidas_porcoes;
create policy leitura on saidas_porcoes for select using (
  tem_funcao(estabelecimento_id, 'nutricao') or pode_ver_custos(estabelecimento_id));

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
     and x.registrado_em >= now() - make_interval(days => greatest(coalesce(p_dias, 30), 1))
   order by x.registrado_em desc;
end $$;
