import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirCasa, podeVerCustos } from "@/lib/sessao"
import { dataCurta, dataHora, numero, reais } from "@/lib/formato"
import { CopiarPedido } from "@/components/copiar-pedido"
import { BotaoEnviar, FormAcao } from "@/components/form-acao"
import { emitirPedido } from "./actions"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { LogoCasa } from "@/components/logo-casa"

export const metadata: Metadata = { title: "Estoque" }

type Linha = {
  insumo_id: string; insumo: string; grupo: string; unidade_compra: string; conteudo: number | null; estoque_minimo: number
  deposito: number | null; bar: number | null; atual: number | null; data_contagem: string | null; pedir: number; valor_estimado: number | null
  contado: boolean; pack: number; caixas: number | null; falta: number; recebido: number; a_caminho: number
}
type Pedido = { pedido_id: string; criado_em: string; responsavel: string; situacao: string; itens: number; itens_recebidos: number; atrasado: boolean }
const SITUACAO: Record<string, string> = { enviado: "a caminho", recebido: "recebido", encerrado: "encerrado", cancelado: "cancelado" }
type Melhor = { insumo_id: string; fornecedor: string; compras: number; fornecedores: number; preco_unidade_compra: number | null; economia_pct: number | null }

const COMPRAS_RANKING = 10
const COLUNAS = "md:grid-cols-[minmax(0,1.1fr)_4.5rem_7rem_4.5rem_5rem_minmax(0,1fr)_6.5rem] print:grid-cols-[minmax(0,1.1fr)_3.5rem_5.5rem_3.5rem_4rem_minmax(0,1fr)_5rem]"
const SEM_FORNECEDOR = "Sem histórico de fornecedor"

export default async function PedidoSemana({ searchParams }: { searchParams: Promise<{ ver?: string; contagem?: string; agrupar?: string }> }) {
  const s = await exigirCasa()
  if (s.papel === "contagem") redirect("/estoque/contagem")
  const custos = podeVerCustos(s)
  const { ver, contagem, agrupar } = await searchParams
  const todos = ver === "todos"
  const porFornecedor = agrupar === "fornecedor"
  const supabase = await createClient()
  const [pedido, ranking, contagens, pedidosR] = await Promise.all([
    supabase.rpc("pedido_atual", { p_estab: s.casa.id }),
    // melhor fornecedor (0020); sem a migração, a coluna fica vazia
    supabase.rpc("melhores_fornecedores_estoque", { p_estab: s.casa.id, p_compras: COMPRAS_RANKING }),
    // última contagem com responsável e hora (0023)
    supabase.rpc("ultimas_contagens", { p_estab: s.casa.id, p_limite: 1 }),
    // pedidos emitidos e o andamento (0056)
    supabase.rpc("pedidos_da_casa", { p_estab: s.casa.id, p_limite: 6 }),
  ])
  if (pedido.error) throw new Error("Não foi possível montar o pedido.")
  const linhas = (pedido.data ?? []) as Linha[]
  const pedidos = (pedidosR.data ?? []) as Pedido[]
  const faltaContar = linhas.filter((l) => !l.contado && Number(l.estoque_minimo) > 0)
  const melhor = new Map(((ranking.data ?? []) as Melhor[]).map((m) => [m.insumo_id, m]))
  const aPedir = linhas.filter((l) => Number(l.pedir) > 0)
  const visiveis = todos ? linhas : aPedir
  const grupoDe = (l: Linha) => (porFornecedor ? melhor.get(l.insumo_id)?.fornecedor ?? SEM_FORNECEDOR : l.grupo)
  const grupos = [...new Set(visiveis.map(grupoDe))].sort((a, b) => (a === SEM_FORNECEDOR ? 1 : b === SEM_FORNECEDOR ? -1 : a.localeCompare(b, "pt-BR")))
  const total = aPedir.reduce((a, l) => a + Number(l.valor_estimado ?? 0), 0)
  const semValor = aPedir.filter((l) => l.valor_estimado == null).length
  const ultima = linhas.map((l) => l.data_contagem).filter((d): d is string => !!d).sort().at(-1) ?? null
  const ult = ((contagens.data ?? []) as { feita_em: string; responsavel: string }[])[0]
  // "17/10/2026 às 14:32 · por Éder" (sem a migração 0023: só a data)
  const textoUltima = ult ? `${dataHora(ult.feita_em).replace(", ", " às ")} · por ${ult.responsavel}` : ultima ? dataCurta(ultima) : null
  const hoje = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(new Date())
  // "2 caixas (48 unidade)" ou "4 garrafa"
  const quanto = (l: Linha) => (l.caixas ? `${l.caixas} ${l.caixas === 1 ? "caixa" : "caixas"} (${numero(l.pedir)} ${l.unidade_compra})` : `${numero(l.pedir)} ${l.unidade_compra}`)
  const texto = [
    `*Pedido de compra · ${s.casa.nome}* · ${hoje}`,
    ...(textoUltima ? [`Última contagem: ${textoUltima}`] : []),
    ...[...new Set(aPedir.map(grupoDe))].flatMap((g) => [
      "",
      `*${porFornecedor ? g : g.split(" › ").at(-1)}*`,
      ...aPedir.filter((l) => grupoDe(l) === g).map((l) => {
        const m = melhor.get(l.insumo_id)
        return `- ${quanto(l)} · ${l.insumo}${!porFornecedor && m ? ` (melhor: ${m.fornecedor})` : ""}`
      }),
    ]),
  ].join("\n")
  const link = (mudar: { ver?: string; agrupar?: string }) => {
    const p = new URLSearchParams()
    const v = mudar.ver ?? (todos ? "todos" : ""), a = mudar.agrupar ?? (porFornecedor ? "fornecedor" : "")
    if (v) p.set("ver", v)
    if (a) p.set("agrupar", a)
    const qs = p.toString()
    return qs ? `/estoque?${qs}` : "/estoque"
  }
  const chip = (ativo: boolean) => cn("inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3", ativo ? "border-foreground bg-foreground text-background" : "hover:bg-muted")

  if (!linhas.length) {
    return (
      <div className="grid gap-2 rounded-xl border p-6 text-center text-sm text-muted-foreground">
        <p>Nenhum item controlado nesta casa ainda.</p>
        {custos ? <p><Link href="/estoque/itens" className="underline">Cadastre os itens e o estoque mínimo</Link> para montar o pedido.</p> : null}
      </div>
    )
  }

  // âmbar = falta fazer (vermelho fica só para problema)
  const pilula = (n: number) => cn("rounded-full px-2 py-0.5 font-semibold tabular-nums", n <= 0 ? "bg-neutro-fundo text-neutro" : "bg-aviso-fundo text-aviso")
  const andamento = (l: Linha) => [
    Number(l.recebido) > 0 ? `+${numero(l.recebido)} recebido` : null,
    Number(l.a_caminho) > 0 ? `+${numero(l.a_caminho)} a caminho` : null,
  ].filter(Boolean).join(" · ")

  return (
    <div className="grid gap-3 print:gap-2 print:text-[10.5px]">
      {/* cabeçalho do PDF */}
      <header className="hidden border-b pb-2 print:block">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <LogoCasa url={s.casa.logo} nome={s.casa.nome} className="h-12" />
            <h1 className="text-lg font-semibold">Pedido de compra · {s.casa.nome}</h1>
          </div>
          <span className="text-muted-foreground">MISEO · {dataHora(new Date().toISOString())}</span>
        </div>
        <p className="text-muted-foreground">
          {aPedir.length} {aPedir.length === 1 ? "item" : "itens"} para pedir
          {custos && aPedir.length ? ` · estimado ${reais(total)}${semValor ? ` (+${semValor} sem preço)` : ""}` : ""}
          {" · "}pedir = estoque mínimo − última contagem{textoUltima ? ` (${textoUltima})` : ""}
          {" · "}melhor fornecedor = menor preço médio nas últimas {COMPRAS_RANKING} compras
          {porFornecedor ? " · agrupado por fornecedor" : ""}
        </p>
      </header>

      {aPedir.length ? (
        <p role="status" className="rounded-lg bg-aviso-fundo px-3 py-2 text-sm text-aviso print:hidden">
          <b>Pedido pendente.</b> Confira os itens e toque em Emitir pedido. O que for emitido sai desta lista até chegar.
        </p>
      ) : null}
      {pedidos.length ? (
        <section className="grid gap-1 print:hidden">
          <h2 className="text-sm font-semibold">Pedidos emitidos</h2>
          <ul className="divide-y rounded-xl border text-sm">
            {pedidos.map((p) => (
              <li key={p.pedido_id}>
                <Link href={`/estoque/pedidos/${p.pedido_id}`} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 hover:bg-muted">
                  <span>{dataHora(p.criado_em).replace(", ", " às ")} · {p.responsavel}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {p.itens_recebidos} de {p.itens} recebidos
                    <span className={cn("rounded-full px-2 py-0.5 font-semibold", p.atrasado ? "bg-alta-fundo text-alta" : p.situacao === "enviado" ? "bg-aviso-fundo text-aviso" : p.situacao === "recebido" ? "bg-queda-fundo text-queda" : "bg-neutro-fundo text-neutro")}>
                      {p.atrasado ? "sem recebimento há mais de 10 dias" : SITUACAO[p.situacao]}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {faltaContar.length ? (
        <details className="rounded-lg border px-3 py-2 text-sm print:hidden">
          <summary className="min-h-8 cursor-pointer"><b>Falta contar {faltaContar.length} {faltaContar.length === 1 ? "item" : "itens"}</b> <span className="text-muted-foreground">(fora do pedido e do valor até a primeira contagem)</span></summary>
          <p className="mt-1 text-muted-foreground">{faltaContar.map((l) => l.insumo).join(", ")}</p>
        </details>
      ) : null}
      {contagem === "ok" ? (
        <p role="status" className="rounded-lg bg-queda-fundo px-3 py-2 text-sm text-queda print:hidden">Contagem salva. O pedido abaixo já usa os números novos.</p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <div className="text-sm">
          <b className={cn("text-lg tabular-nums", aPedir.length ? "text-aviso" : "text-queda")}>{aPedir.length}</b>{" "}
          {aPedir.length === 1 ? "item para pedir" : "itens para pedir"}
          {custos && aPedir.length ? (
            <> · estimado <b className="tabular-nums">{reais(total)}</b>{semValor ? <span className="text-muted-foreground"> (+{semValor} sem preço)</span> : null}</>
          ) : null}
          <div className="text-xs text-muted-foreground">
            Pedir = estoque mínimo − última contagem − recebido − a caminho{textoUltima ? <> · última contagem <b className="text-foreground">{textoUltima}</b></> : " · ainda sem contagem"}
            {" · "}melhor fornecedor pelas últimas {COMPRAS_RANKING} compras
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/estoque/contagem" className={buttonVariants({ variant: "outline", className: "h-11 px-4" })}>Nova contagem</Link>
          {aPedir.length ? <CopiarPedido texto={texto} /> : null}
          {aPedir.length ? <FormAcao acao={emitirPedido} className="gap-1"><BotaoEnviar className="h-11 px-4" enviando="Emitindo…">Emitir pedido</BotaoEnviar></FormAcao> : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-sm print:hidden">
        <Link href={link({ ver: "" })} aria-current={!todos ? "page" : undefined} className={chip(!todos)}>
          Só o que pedir <span className="tabular-nums opacity-70">{aPedir.length}</span>
        </Link>
        <Link href={link({ ver: "todos" })} aria-current={todos ? "page" : undefined} className={chip(todos)}>
          Todos os itens <span className="tabular-nums opacity-70">{linhas.length}</span>
        </Link>
        <span className="ml-2 text-muted-foreground">Agrupar por:</span>
        <Link href={link({ agrupar: "" })} aria-current={!porFornecedor ? "page" : undefined} className={chip(!porFornecedor)}>Categoria</Link>
        <Link href={link({ agrupar: "fornecedor" })} aria-current={porFornecedor ? "page" : undefined} className={chip(porFornecedor)}>Melhor fornecedor</Link>
      </div>
      {visiveis.length === 0 ? (
        <p className="rounded-xl border p-6 text-center text-sm text-queda">{faltaContar.length === linhas.length ? "Faça a primeira contagem para montar o pedido." : "Nada para pedir agora."}</p>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <div className={cn("hidden gap-3 border-b bg-muted/50 px-4 py-2 text-xs text-muted-foreground md:grid print:grid print:gap-2 print:px-2 print:py-1", COLUNAS)}>
            <span>Item</span>
            <span className="text-right">Mínimo</span>
            <span className="text-right">Atual (dep. + bar)</span>
            <span className="text-right">Pedir</span>
            <span>Unidade</span>
            <span>{porFornecedor ? "Fornecedor" : "Melhor fornecedor"}</span>
            <span className="text-right">{custos ? "Valor estimado" : ""}</span>
          </div>
          {grupos.map((g) => (
            <div key={g} className="break-inside-avoid-page">
              <div className="border-b bg-muted/30 px-4 py-1.5 text-xs font-semibold print:px-2 print:py-1">{g}</div>
              <ul className="divide-y border-b">
                {visiveis.filter((l) => grupoDe(l) === g).map((l) => {
                  const pedir = Number(l.pedir)
                  const atual = l.atual == null ? null : `${numero(l.atual)}`
                  const m = melhor.get(l.insumo_id)
                  const forn = m ? (
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-foreground">{m.fornecedor}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {custos && m.preco_unidade_compra != null ? `${reais(m.preco_unidade_compra)}/${l.unidade_compra}` : `${m.compras} de ${COMPRAS_RANKING} compras`}
                        {custos && m.economia_pct ? ` · ${numero(m.economia_pct)}% abaixo do pior` : ""}
                        {m.fornecedores === 1 ? " · único fornecedor" : ""}
                      </span>
                    </span>
                  ) : <span className="text-xs text-muted-foreground">sem histórico</span>
                  return (
                    <li key={l.insumo_id} className={cn("grid gap-1 px-4 py-2.5 md:items-center md:gap-3 print:grid print:items-center print:gap-2 print:px-2 print:py-1 break-inside-avoid", COLUNAS)}>
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <span className="min-w-0 truncate font-medium">{l.insumo}</span>
                        <span className={cn("shrink-0 text-xs md:hidden print:hidden", pilula(pedir))}>{pedir > 0 ? `pedir ${quanto(l)}` : "ok"}</span>
                      </div>
                      <div className="grid gap-0.5 text-xs tabular-nums text-muted-foreground md:hidden print:hidden">
                        <span>
                          mínimo {numero(l.estoque_minimo)} · atual {atual == null ? "sem contagem" : `${atual} (${numero(l.deposito)} + ${numero(l.bar)})`}{andamento(l) ? ` · ${andamento(l)}` : ""}
                          {custos && l.valor_estimado != null && pedir > 0 ? ` · ${reais(l.valor_estimado)}` : ""}
                        </span>
                        {!porFornecedor && m ? <span>Melhor: <b className="text-foreground">{m.fornecedor}</b>{custos && m.preco_unidade_compra != null ? ` · ${reais(m.preco_unidade_compra)}/${l.unidade_compra}` : ""}</span> : null}
                      </div>
                      <span className="hidden text-right tabular-nums md:block print:block">{numero(l.estoque_minimo)}</span>
                      <span className="hidden text-right tabular-nums md:block print:block">
                        {atual == null ? <span className="text-xs text-muted-foreground">sem contagem</span>
                          : <>{atual} <span className="text-xs text-muted-foreground">({numero(l.deposito)} + {numero(l.bar)})</span>{andamento(l) ? <span className="block text-xs text-muted-foreground">{andamento(l)}</span> : null}</>}
                      </span>
                      <span className="hidden text-right text-sm md:block print:block"><span className={pilula(pedir)}>{numero(pedir)}</span>{l.caixas ? <span className="block pt-0.5 text-xs text-muted-foreground">{l.caixas} cx de {l.pack}</span> : null}</span>
                      <span className="hidden text-sm text-muted-foreground md:block print:block">{l.unidade_compra}</span>
                      <span className="hidden min-w-0 text-sm md:block print:block">{forn}</span>
                      <span className="hidden text-right tabular-nums md:block print:block">{custos && l.valor_estimado != null && pedir > 0 ? reais(l.valor_estimado) : ""}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
      <p className="hidden text-xs text-muted-foreground print:block">
        Pedido gerado pelo MISEO a partir da contagem de estoque e do estoque mínimo da casa.
      </p>
    </div>
  )
}
