-- =====================================================================
-- 0047 — Painel da pesquisa de clima (só administrador)
-- • clima_jf_painel: casas, situação do link e quantas pessoas responderam.
-- • clima_jf_definir: abre ou encerra a pesquisa de uma casa (ou de todas).
-- • clima_jf_resultado: médias e percentuais. Só responde com a pesquisa
--   ENCERRADA em todas as casas: ver a média mudar a cada resposta revelaria
--   o que a última pessoa respondeu.
-- • Proteções, aplicadas aqui no banco:
--   - menos de 5 pessoas da casa numa pergunta: "poucas", e essas respostas
--     também não entram no grupo;
--   - faixa salarial, ficar e sair: só no grupo, com 10 pessoas de 2 casas;
--     opção marcada por 1 ou 2 pessoas vira "menos_de_3";
--   - comentários escritos não saem por aqui.
-- • A Casa Demo fica fora. As tabelas continuam trancadas para todos.
-- Nenhum dado muda. Pode rodar de novo.
-- =====================================================================

create or replace function public.clima_jf_painel()
returns table (id uuid, casa text, codigo text, aberta boolean, respostas int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not eh_admin() then
    raise exception 'Só o administrador vê a pesquisa de clima' using errcode = 'insufficient_privilege';
  end if;
  return query
  select e.id, e.nome, l.codigo, coalesce(l.ativo, false),
         (select count(*)::int from clima_jf_respostas r where r.unidade = e.id)
    from estabelecimentos e left join clima_jf_links l on l.unidade = e.id
   where e.ativo and e.nome <> 'Casa Demo'
   order by e.nome;
end $$;

-- p_unidade nulo = todas as casas ativas
create or replace function public.clima_jf_definir(p_unidade uuid, p_aberta boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not eh_admin() then
    raise exception 'Só o administrador abre ou encerra a pesquisa de clima' using errcode = 'insufficient_privilege';
  end if;
  if p_aberta is null then raise exception 'Informe se a pesquisa abre ou encerra' using errcode = 'check_violation'; end if;
  if p_unidade is not null and not exists (select 1 from estabelecimentos where id = p_unidade and ativo and nome <> 'Casa Demo') then
    raise exception 'Casa não encontrada' using errcode = 'no_data_found';
  end if;
  if p_aberta then
    insert into clima_jf_links (unidade)
    select e.id from estabelecimentos e
     where e.ativo and e.nome <> 'Casa Demo' and (p_unidade is null or e.id = p_unidade)
    on conflict (unidade) do nothing;
  end if;
  update clima_jf_links l set ativo = p_aberta
    from estabelecimentos e
   where e.id = l.unidade and e.nome <> 'Casa Demo' and (p_unidade is null or e.id = p_unidade)
     and (e.ativo or not p_aberta) and l.ativo is distinct from p_aberta;
end $$;

-- casa_id nulo = grupo. tipo: nota (0 a 10) · escolha (% de quem respondeu)
-- situacao: ok · poucas · so_grupo · menos_de_3 (valor só vem com "ok")
create or replace function public.clima_jf_resultado()
returns table (ordem int, tipo text, tema text, item text, casa_id uuid, valor numeric, situacao text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not eh_admin() then
    raise exception 'Só o administrador vê a pesquisa de clima' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from clima_jf_links l join estabelecimentos e on e.id = l.unidade
              where l.ativo and e.ativo and e.nome <> 'Casa Demo') then
    raise exception 'Encerre a pesquisa em todas as casas para ver as médias' using errcode = 'object_not_in_prerequisite_state';
  end if;
  return query
  with casas as (
    select e.id from estabelecimentos e join clima_jf_links l on l.unidade = e.id
     where e.ativo and e.nome <> 'Casa Demo'
  ),
  resp as (select r.unidade as casa, r.respostas as d from clima_jf_respostas r join casas c on c.id = r.unidade),
  notas(ordem, tema, chave, item) as (values
    (101, 'Dia a dia', 'satisfacao', 'Experiência de trabalhar no grupo'),
    (102, 'Carga de trabalho', 'ritmo', 'Tempo para fazer as tarefas com qualidade'),
    (103, 'Carga de trabalho', 'pico', 'Quantidade de pessoas no horário de pico'),
    (104, 'Carga de trabalho', 'divisao', 'Divisão das tarefas na equipe'),
    (105, 'Comunicação', 'turnos', 'Passagem de informações entre turnos'),
    (106, 'Comunicação', 'setores', 'Comunicação entre setores'),
    (107, 'Comunicação', 'treinamento', 'Treinamento recebido'),
    (108, 'Liderança', 'chefia', 'Apoio da liderança direta'),
    (109, 'Liderança', 'alinhamento', 'Coerência das orientações'),
    (110, 'Liderança', 'escuta', 'Liberdade para apontar problemas'),
    (111, 'Liderança', 'retorno', 'Retorno sobre problemas comunicados'),
    (112, 'Remuneração', 'renda', 'Remuneração em relação ao trabalho'),
    (113, 'Remuneração', 'comissao', 'Clareza do cálculo da comissão'),
    (114, 'Remuneração', 'salario_data', 'Previsibilidade da data do salário'),
    (115, 'Remuneração', 'comissao_data', 'Previsibilidade da data da comissão'),
    (116, 'Escala e estrutura', 'escala', 'Antecedência da escala e alterações'),
    (117, 'Escala e estrutura', 'descanso', 'Descanso entre jornadas'),
    (118, 'Escala e estrutura', 'material', 'Uniformes, equipamentos e utensílios'),
    (119, 'Futuro no grupo', 'reconhecimento', 'Reconhecimento pelo trabalho'),
    (120, 'Futuro no grupo', 'crescer', 'Oportunidades de crescimento')
  ),
  escolhas(base, tema, chave, sensivel, opcoes) as (values
    (200, 'Prioridades', 'prioridades', false, array['Remuneração e comissão','Datas de pagamento','Reforço da equipe','Distribuição de tarefas','Escala e descanso','Liderança','Comunicação interna','Integração entre áreas','Equipamentos e uniformes','Treinamento e crescimento','Reconhecimento','Outro tema']),
    (300, 'Quando um reforço ajudaria mais', 'reforco', false, array['Início do expediente','Horários de maior demanda','Fim do expediente','Finais de semana e feriados','Não vejo necessidade','Não sei avaliar']),
    (400, 'Remuneração mensal considerada justa', 'faixa', true, array['Abaixo de R$ 3.000','R$ 3.000 a R$ 3.499','R$ 3.500 a R$ 3.999','R$ 4.000 a R$ 4.499','R$ 4.500 a R$ 4.999','R$ 5.000 ou mais','Não sei avaliar']),
    (500, 'Se imagina no grupo daqui a 6 meses', 'ficar', true, array['Sim','Provavelmente sim','Ainda não sei','Provavelmente não','Não']),
    (600, 'Pensou em sair nos últimos 3 meses', 'saida', true, array['Não','Uma vez','Algumas vezes','Com frequência','Já decidi sair'])
  ),
  opcao as (
    select e.base + i.pos::int as ordem, e.base, e.tema, e.chave, e.sensivel, i.op
      from escolhas e cross join unnest(e.opcoes) with ordinality i(op, pos)
  ),
  -- notas: soma e quantidade por casa ("Não se aplica" e pergunta pulada ficam fora)
  nota_casa as (
    select n.ordem, r.casa, sum((r.d ->> n.chave)::numeric) as soma, count(*) as n
      from notas n join resp r on jsonb_typeof(r.d -> n.chave) = 'number'
     group by n.ordem, r.casa
  ),
  nota_grupo as (select x.ordem, sum(x.soma) / sum(x.n) as media from nota_casa x where x.n >= 5 group by x.ordem),
  -- escolhas: quantas pessoas responderam cada pergunta, por casa
  resp_casa as (
    select e.base, r.casa, count(*) as n from escolhas e join resp r on r.d ? e.chave group by e.base, r.casa
  ),
  resp_grupo as (
    select x.base, sum(x.n) as n, count(*) as casas from resp_casa x where x.n >= 5 group by x.base
  ),
  marcada as (
    select o.ordem, r.casa, count(*) as q
      from opcao o join resp r
        on case when o.chave = 'prioridades' then r.d -> o.chave ? o.op else r.d ->> o.chave = o.op end
     group by o.ordem, r.casa
  )
  select n.ordem, 'nota'::text, n.tema, n.item, c.id,
         case when x.n >= 5 then round(x.soma / x.n, 2) end,
         case when x.n >= 5 then 'ok' else 'poucas' end
    from notas n cross join casas c left join nota_casa x on x.ordem = n.ordem and x.casa = c.id
  union all
  select n.ordem, 'nota', n.tema, n.item, null, round(g.media, 2), case when g.media is null then 'poucas' else 'ok' end
    from notas n left join nota_grupo g on g.ordem = n.ordem
  union all
  select o.ordem, 'escolha', o.tema, o.op, c.id,
         case when x.n >= 5 and not o.sensivel then round(100.0 * coalesce(m.q, 0) / x.n) end,
         case when o.sensivel then 'so_grupo' when x.n >= 5 then 'ok' else 'poucas' end
    from opcao o cross join casas c
    left join resp_casa x on x.base = o.base and x.casa = c.id
    left join marcada m on m.ordem = o.ordem and m.casa = c.id
  union all
  select o.ordem, 'escolha', o.tema, o.op, null,
         case when s.sit = 'ok' then round(100.0 * t.q / g.n) end, s.sit
    from opcao o
    left join resp_grupo g on g.base = o.base
    cross join lateral (
      select coalesce(sum(m.q), 0) as q from marcada m join resp_casa x on x.base = o.base and x.casa = m.casa and x.n >= 5
       where m.ordem = o.ordem) t
    cross join lateral (
      select case when g.n is null or (o.sensivel and (g.n < 10 or g.casas < 2)) then 'poucas'
                  when o.sensivel and t.q between 1 and 2 then 'menos_de_3' else 'ok' end as sit) s
  order by 1, 5 nulls first;
end $$;

revoke all on function public.clima_jf_painel(), public.clima_jf_definir(uuid, boolean), public.clima_jf_resultado() from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.clima_jf_painel(), public.clima_jf_definir(uuid, boolean), public.clima_jf_resultado() from anon';
  end if;
end $$;
grant execute on function public.clima_jf_painel(), public.clima_jf_definir(uuid, boolean), public.clima_jf_resultado() to authenticated;
