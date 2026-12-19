import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirGerencia } from "@/lib/sessao"
import { CASA_DEMO } from "@/lib/importacao"
import { dataCurta, dataHora, hojeSP, numero, percentual, reais } from "@/lib/formato"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Entrada, Selecao } from "@/components/campos"
import { cn } from "@/lib/utils"
import { importarVendas, vincularProduto } from "./actions"

export const metadata: Metadata = { title: "Vendas" }

type Resumo = {
  vendas: number; vendas_sem_servico: number; servico: number; quantidade: number; produtos: number; dias: number
  primeiro_dia: string | null; ultimo_dia: string | null; vendas_com_custo: number; custo_real: number
  cmv_real_pct: number | null; cmv_teorico_mix_pct: number | null; cmv_teorico_cardapio_pct: number | null; meta_pct: number | null
  cobertura_pct: number | null; vendas_sem_ligacao: number; vendas_ignoradas: number; vendas_sem_custo: number; produtos_sem_ligacao: number
}
type Produto = {
  chave: string; codigo: string | null; produto: string; tipo: string | null; quantidade: number; vendas: number
  vendas_sem_servico: number; preco_medio: number | null; item_id: string | null; item_nome: string | null; automatico: boolean
  custo_total: number | null; custo_porcao_atual: number | null; preco_publicado: number | null
  cmv_real_pct: number | null; cmv_teorico_pct: number | null; situacao: "ok" | "sem_ligacao" | "sem_custo" | "ignorado" | "rodizio"
}
type ModeloRodizio = {
  chave: string; produto: string; inclui_sem_alcool: boolean; inclui_alcool: boolean; pessoas: number; vendas_sem_servico: number
  preco_medio: number | null; custo_comida_pessoa: number | null; custo_sem_alcool_pessoa: number | null; custo_alcool_pessoa: number | null
  custo_pessoa: number | null; custo_total: number | null; cmv_pct: number | null
}
type ConsumoRodizio = {
  papel: "comida" | "sem_alcool" | "alcool"; lancamentos: number; lancamentos_sem_custo: number; produtos: number; produtos_sem_custo: number
  custo: number; pessoas_com_direito: number | null; lancamentos_por_pessoa: number | null; custo_por_pessoa: number | null
}
const ROTULO_PAPEL: Record<ConsumoRodizio["papel"], string> = { comida: "Comida", sem_alcool: "Bebidas sem álcool", alcool: "Drinks com álcool" }
type Dia = { dia: string; vendas: number; vendas_sem_servico: number; vendas_com_custo: number | null; custo: number | null; cmv_real_pct: number | null }
type Importacao = { id: string; arquivo: string | null; data_inicio: string; data_fim: string; linhas: number; valor_total: number; criado_em: string }

const SITUACOES = [
  { valor: "", rotulo: "Todos" },
  { valor: "sem_ligacao", rotulo: "Sem ligação" },
  { valor: "sem_custo", rotulo: "Sem custo" },
  { valor: "ignorado", rotulo: "Sem ficha" },
  { valor: "ok", rotulo: "Com CMV" },
  { valor: "rodizio", rotulo: "Consumo do rodízio" },
] as const
const ROTULO_SITUACAO: Record<Produto["situacao"], string> = {
  ok: "com CMV", sem_ligacao: "sem ligação", sem_custo: "ficha sem custo", ignorado: "sem ficha", rodizio: "no rodízio",
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const somaDias = (s: string, n: number) => iso(new Date(Date.parse(s) + n * 86400000))
const diasEntre = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1
const dataValida = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)

function periodoDe(atalho: string, hoje: string, ultima: Importacao | undefined): { de: string; ate: string; nome: string } {
  const [a, m] = hoje.split("-").map(Number)
  const inicioMes = `${a}-${String(m).padStart(2, "0")}-01`
  if (atalho === "mes-anterior") {
    const fim = somaDias(inicioMes, -1)
    return { de: fim.slice(0, 8) + "01", ate: fim, nome: "Mês anterior" }
  }
  if (atalho === "30-dias") return { de: somaDias(hoje, -29), ate: hoje, nome: "Últimos 30 dias" }
  if (atalho === "7-dias") return { de: somaDias(hoje, -6), ate: hoje, nome: "Últimos 7 dias" }
  if (atalho === "este-mes" || !ultima) return { de: inicioMes, ate: hoje, nome: "Este mês" }
  return { de: ultima.data_inicio, ate: ultima.data_fim, nome: "Última importação" }
}

export default async function Vendas({ searchParams }: { searchParams: Promise<{ atalho?: string; de?: string; ate?: string; ver?: string }> }) {
  const s = await exigirGerencia()
  const q = await searchParams
  const supabase = await createClient()
  const hoje = hojeSP()

  const { data: imps, error: errImp } = await supabase.from("importacoes_vendas")
    .select("id, arquivo, data_inicio, data_fim, linhas, valor_total, criado_em")
    .eq("estabelecimento_id", s.casa.id).order("criado_em", { ascending: false }).limit(8)
  if (errImp) {
    return <p className="text-sm text-muted-foreground">A tela de vendas precisa da migração 0033 no banco. Peça para rodar <code>supabase/migrations/0033_vendas_cmv_real.sql</code> no SQL Editor do Supabase.</p>
  }
  const importacoes = (imps ?? []) as Importacao[]
  // última puxada automática do GIBAR (migração 0034); sem a tabela, a tela segue sem o aviso
  const { data: sinc } = await supabase.from("sincronizacoes_vendas")
    .select("executado_em, ok, mensagem, data_inicio, data_fim, linhas, valor_total")
    .or(`estabelecimento_id.eq.${s.casa.id},estabelecimento_id.is.null`)
    .order("executado_em", { ascending: false }).limit(1)
  const puxada = (sinc ?? [])[0] as
    | { executado_em: string; ok: boolean; mensagem: string; data_inicio: string | null; data_fim: string | null; linhas: number | null; valor_total: number | null }
    | undefined
  const ultima = [...importacoes].sort((x, y) => y.data_fim.localeCompare(x.data_fim))[0]

  const custom = dataValida(q.de) && dataValida(q.ate) && q.de! <= q.ate!
  const per = custom ? { de: q.de!, ate: q.ate!, nome: "Período escolhido" } : periodoDe(q.atalho ?? "", hoje, ultima)
  const n = diasEntre(per.de, per.ate)
  const ant = { de: somaDias(per.de, -n), ate: somaDias(per.de, -1) }
  const ver = SITUACOES.some((x) => x.valor === q.ver) ? q.ver! : ""

  const [resumoR, anteriorR, produtosR, diasR, itensR] = await Promise.all([
    supabase.rpc("resumo_vendas", { p_estab: s.casa.id, p_inicio: per.de, p_fim: per.ate }),
    supabase.rpc("resumo_vendas", { p_estab: s.casa.id, p_inicio: ant.de, p_fim: ant.ate }),
    supabase.rpc("vendas_por_produto", { p_estab: s.casa.id, p_inicio: per.de, p_fim: per.ate }),
    supabase.rpc("vendas_por_dia", { p_estab: s.casa.id, p_inicio: per.de, p_fim: per.ate }),
    supabase.rpc("itens_para_vincular", { p_estab: s.casa.id }),
  ])
  // rodízio (migração 0035); sem as funções, a tela segue sem o quadro
  const [modelosR, consumoR] = await Promise.all([
    supabase.rpc("rodizio_por_modelo", { p_estab: s.casa.id, p_inicio: per.de, p_fim: per.ate }),
    supabase.rpc("rodizio_consumo", { p_estab: s.casa.id, p_inicio: per.de, p_fim: per.ate }),
  ])
  const modelos = (modelosR.error ? [] : modelosR.data ?? []) as ModeloRodizio[]
  const consumo = (consumoR.error ? [] : consumoR.data ?? []) as ConsumoRodizio[]
  if (resumoR.error || produtosR.error) return <p className="text-sm text-destructive">Não foi possível carregar as vendas.</p>
  const r = ((resumoR.data ?? []) as Resumo[])[0]
  const a = ((anteriorR.data ?? []) as Resumo[])[0]
  const produtos = (produtosR.data ?? []) as Produto[]
  const dias = (diasR.data ?? []) as Dia[]
  const itens = (itensR.data ?? []) as { item_id: string; nome: string }[]
  const meta = r?.meta_pct != null ? Number(r.meta_pct) : null
  const temVendas = !!r && Number(r.vendas) > 0
  const lista = (ver ? produtos.filter((p) => p.situacao === ver) : produtos).slice(0, 400)
  const contagem = (sit: string) => sit ? produtos.filter((p) => p.situacao === sit).length : produtos.length
  const diff = r?.cmv_real_pct != null && r?.cmv_teorico_mix_pct != null ? Number(r.cmv_real_pct) - Number(r.cmv_teorico_mix_pct) : null

  const link = (extra: Record<string, string>) => {
    const p = new URLSearchParams()
    if (custom) { p.set("de", per.de); p.set("ate", per.ate) } else if (q.atalho) p.set("atalho", q.atalho)
    if (ver) p.set("ver", ver)
    for (const [k, v] of Object.entries(extra)) { if (v) p.set(k, v); else p.delete(k) }
    const t = p.toString()
    return `/vendas${t ? `?${t}` : ""}`
  }
  const atalhos = [
    ...(ultima ? [{ v: "ultima", r: "Última importação" }] : []),
    { v: "este-mes", r: "Este mês" }, { v: "mes-anterior", r: "Mês anterior" }, { v: "7-dias", r: "Últimos 7 dias" }, { v: "30-dias", r: "Últimos 30 dias" },
  ]
  const atalhoAtual = custom ? "" : q.atalho || (ultima ? "ultima" : "este-mes")
  const maxDia = Math.max(1, ...dias.map((d) => Number(d.vendas_sem_servico)))

  return (
    <div className="-mx-3 -my-4 min-h-[calc(100dvh-3.5rem)] bg-area md:min-h-dvh px-3 py-4 sm:-mx-6 sm:px-6">
    <div className="mx-auto grid max-w-[1600px] gap-5 [&>*]:min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Vendas e CMV real</h1>
          <p className="text-sm text-muted-foreground">
            {s.casa.nome} · {per.nome}: {dataCurta(per.de)} a {dataCurta(per.ate)}
            {r?.ultimo_dia ? ` · vendas até ${dataCurta(r.ultimo_dia)}` : ""}
          </p>
        </div>
        <div className="text-right text-xs text-muted-foreground">
          <p>Fonte: GIBAR, puxado sozinho todo dia às 11h (ou a planilha do GMR)</p>
          {puxada ? (
            <p className={cn(!puxada.ok && "font-medium text-destructive")}>
              Última puxada: {dataHora(puxada.executado_em)} ·{" "}
              {puxada.ok && puxada.linhas != null && puxada.data_inicio && puxada.data_fim
                ? `${dataCurta(puxada.data_inicio)} a ${dataCurta(puxada.data_fim)}, ${numero(puxada.linhas)} linhas, ${reais(Number(puxada.valor_total))}`
                : puxada.mensagem}
            </p>
          ) : null}
        </div>
      </div>

      {/* período */}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {atalhos.map((x) => (
          <Link key={x.v} href={`/vendas?atalho=${x.v}${ver ? `&ver=${ver}` : ""}`}
            className={cn("rounded-full border px-3 py-1.5", atalhoAtual === x.v ? "border-painel bg-painel text-white" : "bg-card hover:bg-muted")}>
            {x.r}
          </Link>
        ))}
        <form action="/vendas" className="flex flex-wrap items-center gap-1.5">
          <Entrada type="date" name="de" defaultValue={per.de} aria-label="De" className="h-9 w-40" />
          <span className="text-muted-foreground">a</span>
          <Entrada type="date" name="ate" defaultValue={per.ate} aria-label="Até" className="h-9 w-40" />
          {ver ? <input type="hidden" name="ver" value={ver} /> : null}
          <button className="h-9 rounded-md border bg-card px-3 hover:bg-muted">Ver</button>
        </form>
      </div>

      {!temVendas ? (
        <div className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          Nenhuma venda importada neste período. Importe a planilha do GMR logo abaixo.
        </div>
      ) : (
        <>
          <section aria-label="Resumo" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Cartao titulo="Vendas (sem serviço)" valor={reais(r.vendas_sem_servico)}
              detalhe={`com serviço ${reais(r.vendas)} · serviço ${reais(r.servico)}`}
              comparacao={comparar(r.vendas_sem_servico, a?.vendas_sem_servico, true)} />
            <Cartao titulo="Itens vendidos" valor={numero(Math.round(Number(r.quantidade)))}
              detalhe={`${numero(r.produtos)} produtos · ${numero(r.dias)} ${r.dias === 1 ? "dia" : "dias"} com venda`}
              comparacao={comparar(r.quantidade, a?.quantidade, true)} />
            <Cartao titulo="CMV real" valor={percentual(r.cmv_real_pct)}
              tom={r.cmv_real_pct == null || meta == null ? "neutro" : Number(r.cmv_real_pct) > meta ? "alta" : "queda"}
              detalhe={`custo ${reais(r.custo_real)} ÷ vendas ${reais(r.vendas_com_custo)}${meta != null ? ` · meta ${percentual(meta)}` : ""}`}
              comparacao={a?.cmv_real_pct != null && r.cmv_real_pct != null
                ? { texto: `${Number(r.cmv_real_pct) - Number(a.cmv_real_pct) > 0 ? "▲" : "▼"} ${percentual(Math.abs(Number(r.cmv_real_pct) - Number(a.cmv_real_pct)))} p.p. vs período anterior`,
                    tom: Number(r.cmv_real_pct) > Number(a.cmv_real_pct) ? "alta" : "queda" } : null}
              ajuda="Soma de (quantidade vendida × custo da porção na semana da venda) ÷ vendas sem a taxa de serviço. Só entram os produtos ligados a uma ficha com custo." />
            <Cartao titulo="CMV teórico (mesmo mix)" valor={percentual(r.cmv_teorico_mix_pct)}
              detalhe={diff != null ? `real ${diff > 0 ? "acima" : "abaixo"} do teórico em ${percentual(Math.abs(diff))} p.p.` : "—"}
              tom={diff == null ? "neutro" : diff > 0.5 ? "alta" : "queda"}
              comparacao={r.cmv_teorico_cardapio_pct != null ? { texto: `média simples do cardápio ${percentual(r.cmv_teorico_cardapio_pct)}`, tom: "neutro" } : null}
              ajuda="O que o CMV seria com o custo de hoje e o preço publicado no cardápio, nas mesmas quantidades vendidas. Real acima do teórico = descontos, cortesias, preço praticado menor ou custo que subiu no período." />
          </section>

          {/* cobertura */}
          <section className="rounded-xl border bg-card p-4 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-semibold">Quanto das vendas tem ficha com custo</h2>
              <span className="text-lg font-semibold tabular-nums">{percentual(r.cobertura_pct)}</span>
            </div>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-muted" aria-hidden>
              {[
                { v: r.vendas_com_custo, c: "bg-queda" },
                { v: r.vendas_sem_custo, c: "bg-amber-500" },
                { v: r.vendas_sem_ligacao, c: "bg-alta" },
                { v: r.vendas_ignoradas, c: "bg-slate-400" },
              ].map((x, i) => <div key={i} className={x.c} style={{ width: `${(100 * Number(x.v)) / Math.max(1, Number(r.vendas_sem_servico))}%` }} />)}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground">
              <li><span className="mr-1 inline-block size-2 rounded-full bg-queda" />com CMV {reais(r.vendas_com_custo)}</li>
              <li><Link href={link({ ver: "sem_custo" })} className="hover:underline"><span className="mr-1 inline-block size-2 rounded-full bg-amber-500" />ficha sem custo {reais(r.vendas_sem_custo)}</Link></li>
              <li><Link href={link({ ver: "sem_ligacao" })} className="hover:underline"><span className="mr-1 inline-block size-2 rounded-full bg-alta" />sem ligação {reais(r.vendas_sem_ligacao)} ({r.produtos_sem_ligacao} produtos)</Link></li>
              <li><Link href={link({ ver: "ignorado" })} className="hover:underline"><span className="mr-1 inline-block size-2 rounded-full bg-slate-400" />sem ficha {reais(r.vendas_ignoradas)}</Link></li>
            </ul>
          </section>

          {/* rodízio */}
          {modelos.length ? (
            <section className="rounded-xl border bg-card" aria-label="Rodízio">
              <div className="border-b p-4">
                <h2 className="text-sm font-semibold">Rodízio: custo pelo consumo médio</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Semana a semana: comida da semana ÷ todas as pessoas; bebidas sem álcool ÷ quem tem direito; drinks com álcool ÷ quem tem direito.
                  O custo fica no ingresso; os lançamentos de consumo saem do CMV para não contar duas vezes.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2">Ingresso</th>
                      <th className="px-3 py-2 text-right">Pessoas</th>
                      <th className="hidden px-3 py-2 text-right md:table-cell">Preço médio</th>
                      <th className="hidden px-3 py-2 text-right lg:table-cell">Comida</th>
                      <th className="hidden px-3 py-2 text-right lg:table-cell">Sem álcool</th>
                      <th className="hidden px-3 py-2 text-right lg:table-cell">Com álcool</th>
                      <th className="px-3 py-2 text-right">Custo por pessoa</th>
                      <th className="px-3 py-2 text-right">CMV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {modelos.map((m) => (
                      <tr key={m.chave}>
                        <td className="px-3 py-2">
                          <span className="font-medium">{m.produto}</span>
                          <span className="block text-xs text-muted-foreground">
                            comida{m.inclui_sem_alcool ? " + sem álcool" : ""}{m.inclui_alcool ? " + com álcool" : ""}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{numero(m.pessoas)}</td>
                        <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{reais(m.preco_medio)}</td>
                        <td className="hidden px-3 py-2 text-right tabular-nums lg:table-cell">{reais(m.custo_comida_pessoa)}</td>
                        <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground lg:table-cell">{m.inclui_sem_alcool ? reais(m.custo_sem_alcool_pessoa) : "—"}</td>
                        <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground lg:table-cell">{m.inclui_alcool ? reais(m.custo_alcool_pessoa) : "—"}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{reais(m.custo_pessoa)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {m.cmv_pct == null ? <span className="text-muted-foreground">sem custo</span>
                            : <span className={cn("rounded px-1.5 py-0.5", meta != null && Number(m.cmv_pct) > meta ? "bg-alta-fundo text-alta" : "bg-queda-fundo text-queda")}>{percentual(m.cmv_pct)}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {consumo.length ? (
                <ul className="grid gap-3 border-t p-4 text-sm sm:grid-cols-3">
                  {consumo.map((c) => {
                    const falta = Number(c.lancamentos) > 0 ? (100 * Number(c.lancamentos_sem_custo)) / Number(c.lancamentos) : 0
                    return (
                      <li key={c.papel}>
                        <p className="font-medium">{ROTULO_PAPEL[c.papel]}</p>
                        <p className="text-muted-foreground">
                          {numero(c.lancamentos_por_pessoa)} lançamentos por pessoa · {reais(c.custo_por_pessoa)} por pessoa
                        </p>
                        {Number(c.lancamentos_sem_custo) > 0 ? (
                          <Link href={link({ ver: "rodizio" })} className="text-xs text-amber-700 hover:underline">
                            {percentual(falta)} dos lançamentos sem ficha com custo ({numero(c.produtos_sem_custo)} de {numero(c.produtos)} produtos): o custo por pessoa está incompleto
                          </Link>
                        ) : <p className="text-xs text-muted-foreground">todos os {numero(c.produtos)} produtos com ficha e custo</p>}
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </section>
          ) : null}

          {/* vendas por dia */}
          {dias.length > 1 ? (
            <section className="rounded-xl border bg-card p-4">
              <h2 className="text-sm font-semibold">Vendas por dia <span className="font-normal text-muted-foreground">(sem serviço · cor = CMV real do dia contra a meta)</span></h2>
              <div className="mt-3 flex h-40 items-end gap-1 overflow-x-auto">
                {dias.map((d) => {
                  const acima = meta != null && d.cmv_real_pct != null && Number(d.cmv_real_pct) > meta
                  const sem = d.cmv_real_pct == null
                  const semana = new Date(d.dia + "T12:00:00Z").toLocaleDateString("pt-BR", { weekday: "short", timeZone: "UTC" })
                  return (
                    <div key={d.dia} className="flex min-w-6 flex-1 flex-col items-center gap-1"
                      title={`${dataCurta(d.dia)} (${semana}): ${reais(d.vendas_sem_servico)} · CMV real ${percentual(d.cmv_real_pct)}`}>
                      <div className={cn("w-full rounded-t", sem ? "bg-slate-300" : acima ? "bg-alta" : "bg-queda")}
                        style={{ height: `${Math.max(2, (120 * Number(d.vendas_sem_servico)) / maxDia)}px` }} />
                      <span className="text-[10px] tabular-nums text-muted-foreground">{d.dia.slice(8, 10)}</span>
                    </div>
                  )
                })}
              </div>
            </section>
          ) : null}

          {/* produtos */}
          <section className="rounded-xl border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
              <h2 className="text-sm font-semibold">Vendas por produto</h2>
              <div className="flex flex-wrap gap-1.5 text-sm">
                {SITUACOES.map((x) => (
                  <Link key={x.valor} href={link({ ver: x.valor })}
                    className={cn("rounded-full border px-3 py-1", ver === x.valor ? "border-painel bg-painel text-white" : "hover:bg-muted")}>
                    {x.rotulo} <span className="tabular-nums opacity-70">{contagem(x.valor)}</span>
                  </Link>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Produto vendido</th>
                    <th className="px-3 py-2 text-right">Qtd.</th>
                    <th className="px-3 py-2 text-right">Vendas</th>
                    <th className="hidden px-3 py-2 text-right md:table-cell">Preço médio</th>
                    <th className="hidden px-3 py-2 text-right md:table-cell">Custo</th>
                    <th className="px-3 py-2 text-right">CMV real</th>
                    <th className="hidden px-3 py-2 text-right lg:table-cell">CMV teórico</th>
                    <th className="px-3 py-2">Ficha no MISEO</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {lista.map((p) => (
                    <tr key={p.chave} className="align-top hover:bg-muted/30">
                      <td className="px-3 py-2">
                        <span className="font-medium">{p.produto}</span>
                        <span className="block text-xs text-muted-foreground">{[p.codigo ? `cód. ${p.codigo}` : null, p.tipo].filter(Boolean).join(" · ")}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{numero(p.quantidade)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{reais(p.vendas_sem_servico)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{reais(p.preco_medio)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{reais(p.custo_total)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {p.cmv_real_pct == null ? <span className="text-muted-foreground">{ROTULO_SITUACAO[p.situacao]}</span>
                          : <span className={cn("rounded px-1.5 py-0.5", meta != null && Number(p.cmv_real_pct) > meta ? "bg-alta-fundo text-alta" : "bg-queda-fundo text-queda")}>{percentual(p.cmv_real_pct)}</span>}
                      </td>
                      <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground lg:table-cell">{percentual(p.cmv_teorico_pct)}</td>
                      <td className="min-w-56 px-3 py-2">
                        {p.item_nome ? (
                          <span className="block">{p.item_nome}{p.automatico ? <span className="ml-1 text-xs text-muted-foreground">(pelo nome)</span> : null}</span>
                        ) : p.situacao === "ignorado" ? <span className="block text-muted-foreground">sem ficha</span> : null}
                        <details className="text-xs" open={p.situacao === "sem_ligacao" && ver === "sem_ligacao"}>
                          <summary className="cursor-pointer text-muted-foreground hover:underline">{p.item_id || p.situacao === "ignorado" ? "Trocar" : "Ligar à ficha"}</summary>
                          <FormAcao acao={vincularProduto.bind(null, p.chave)} limparAoSalvar={false} className="mt-1 gap-1.5">
                            <Selecao name="item" defaultValue={p.item_id ?? (p.situacao === "ignorado" ? "ignorar" : "")} aria-label={`Ficha de ${p.produto}`} className="h-8 text-xs">
                              <option value="">— sem ligação —</option>
                              <option value="ignorar">Não tem ficha (ex.: evento, taxa)</option>
                              {itens.map((i) => <option key={i.item_id} value={i.item_id}>{i.nome}</option>)}
                            </Selecao>
                            <BotaoEnviar variant="outline" className="h-8 w-fit px-3 text-xs">Salvar</BotaoEnviar>
                          </FormAcao>
                        </details>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {lista.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Nenhum produto nesta situação.</p> : null}
            </div>
          </section>
        </>
      )}

      {/* importação */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border bg-card p-4">
          <h2 className="text-sm font-semibold">Importar vendas do GMR</h2>
          {s.casa.nome === CASA_DEMO ? (
            <p className="mt-2 text-sm text-muted-foreground">A Casa Demo não recebe vendas reais.</p>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                Use a planilha <strong>vendas por produto por dia</strong> (colunas Data, Loja, Cod Prod, Produto, Quantidade, Vendas, Sem Serviço).
                Também aceita a planilha do mês (Ano, Mês) e a exportação da tela Produtos do GMR (informe o período).
                Importar de novo o mesmo período substitui o que já estava.
              </p>
              <FormAcao acao={importarVendas} className="mt-3">
                <Entrada type="file" name="arquivo" accept=".xlsx" required aria-label="Planilha .xlsx" />
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground hover:underline">A planilha não tem data? Informe o período</summary>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Entrada type="date" name="de" aria-label="Período: de" className="h-9 w-40" />
                    <span className="text-muted-foreground">a</span>
                    <Entrada type="date" name="ate" aria-label="Período: até" className="h-9 w-40" max={hoje} />
                  </div>
                </details>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <input type="checkbox" name="confirmar_loja" value="sim" /> Importar mesmo se o nome da loja for diferente do nome da casa
                </label>
                <BotaoEnviar className="w-fit" enviando="Importando…">Importar planilha</BotaoEnviar>
              </FormAcao>
            </>
          )}
        </div>
        <div className="rounded-xl border bg-card p-4">
          <h2 className="text-sm font-semibold">Últimas importações</h2>
          {importacoes.length ? (
            <ul className="mt-2 divide-y text-sm">
              {importacoes.map((i) => (
                <li key={i.id} className="flex flex-wrap justify-between gap-2 py-2">
                  <span>
                    <Link href={`/vendas?de=${i.data_inicio}&ate=${i.data_fim}`} className="font-medium hover:underline">
                      {dataCurta(i.data_inicio)} a {dataCurta(i.data_fim)}
                    </Link>
                    <span className="block text-xs text-muted-foreground">{i.arquivo ?? "—"} · {numero(i.linhas)} linhas · {dataHora(i.criado_em)}</span>
                  </span>
                  <span className="tabular-nums">{reais(i.valor_total)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">Nenhuma ainda.</p>}
        </div>
      </section>
    </div>
    </div>
  )
}

type Tom = "alta" | "queda" | "neutro"

function comparar(atual: number | null | undefined, anterior: number | null | undefined, maiorEhBom: boolean): { texto: string; tom: Tom } | null {
  if (atual == null || anterior == null || Number(anterior) === 0) return null
  const v = (100 * (Number(atual) - Number(anterior))) / Number(anterior)
  const sobe = v > 0
  return { texto: `${sobe ? "▲" : "▼"} ${percentual(Math.abs(v))} vs período anterior`, tom: Math.abs(v) < 0.05 ? "neutro" : sobe === maiorEhBom ? "queda" : "alta" }
}

function Cartao({ titulo, valor, detalhe, tom = "neutro", comparacao, ajuda }: {
  titulo: string; valor: string; detalhe?: string; tom?: Tom; comparacao?: { texto: string; tom: Tom } | null; ajuda?: string
}) {
  return (
    <div className="rounded-xl border bg-card p-4" title={ajuda}>
      <p className="text-sm text-muted-foreground">{titulo}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums", tom === "alta" && "text-alta", tom === "queda" && "text-queda")}>{valor}</p>
      {detalhe ? <p className="mt-1 text-xs text-muted-foreground">{detalhe}</p> : null}
      {comparacao ? (
        <p className={cn("mt-1 text-xs", comparacao.tom === "alta" ? "text-alta" : comparacao.tom === "queda" ? "text-queda" : "text-muted-foreground")}>{comparacao.texto}</p>
      ) : null}
    </div>
  )
}
