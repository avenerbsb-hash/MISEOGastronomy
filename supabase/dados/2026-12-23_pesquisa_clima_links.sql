-- =====================================================================
-- MISEO · Pesquisa de clima JF+ — CRIAR OS LINKS DAS CASAS
-- Rodar depois da migração 0046.
-- Cria um link para cada casa ativa, todos FECHADOS: ninguém responde ainda.
-- Pode rodar de novo: quem já tem link continua com o mesmo.
-- =====================================================================
insert into clima_jf_links (unidade)
select id from estabelecimentos where ativo
on conflict (unidade) do nothing;

select e.nome as casa,
       case when l.ativo then 'ABERTA' else 'fechada' end as pesquisa,
       'https://miseo-gastronomy.vercel.app/pesquisa-jf.html?c=' || l.codigo as link,
       (select count(*) from clima_jf_respostas r where r.unidade = l.unidade) as respostas
  from clima_jf_links l
  join estabelecimentos e on e.id = l.unidade
 order by e.nome;
