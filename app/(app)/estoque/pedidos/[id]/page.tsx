import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirRecebimento } from "@/lib/sessao"
import { dataHora, numero } from "@/lib/formato"
import { BotaoImprimir } from "@/components/botao-imprimir"
import { CopiarPedido } from "@/components/copiar-pedido"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Entrada } from "@/components/campos"
import { LogoCasa } from "@/components/logo-casa"
import { cancelarPedido, receberPedido } from "../../actions"

export const metadata: Metadata = { title: "Pedido de compra" }

type Item = { insumo_id: string; quantidade: number; unidade_compra: string; pack: number; fornecedor: string | null; insumos: { nome: string } | null }
const SITUACAO: Record<string, string> = { enviado: "A caminho", recebido: "Recebido", encerrado: "Encerrado (o que faltou não vem mais)", cancelado: "Cancelado" }
const SEM = "Sem histórico de fornecedor"

// Um pedido emitido: imprimir, enviar ao fornecedor e registrar o que chegou
export default async function Pedido({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ novo?: string }> }) {
  const s = await exigirRecebimento()
  const [{ id }, { novo }] = await Promise.all([params, searchParams])
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound()
  const supabase = await createClient()
  const [pedido, itensR, recebR] = await Promise.all([
    supabase.from("pedidos_compra").select("id, situacao, criado_em").eq("id", id).eq("estabelecimento_id", s.casa.id).maybeSingle(),
    supabase.from("pedidos_compra_itens").select("insumo_id, quantidade, unidade_compra, pack, fornecedor, insumos(nome)").eq("pedido_id", id),
    supabase.from("pedidos_compra_recebimentos").select("insumo_id, quantidade").eq("pedido_id", id),
  ])
  if (pedido.error || itensR.error || recebR.error) throw new Error("Não foi possível abrir o pedido.")
  if (!pedido.data) notFound()
  const itens = ((itensR.data ?? []) as unknown as Item[]).sort((a, b) => (a.insumos?.nome ?? "").localeCompare(b.insumos?.nome ?? "", "pt-BR"))
  const chegou = new Map<string, number>()
  for (const r of recebR.data ?? []) chegou.set(r.insumo_id, (chegou.get(r.insumo_id) ?? 0) + Number(r.quantidade))
  const aberto = pedido.data.situacao === "enviado"
  const quanto = (i: Item) => (i.pack > 1
    ? `${numero(Number(i.quantidade) / i.pack)} ${Number(i.quantidade) === i.pack ? "caixa" : "caixas"} de ${i.pack} (${numero(i.quantidade)} ${i.unidade_compra})`
    : `${numero(i.quantidade)} ${i.unidade_compra}`)
  const grupos = [...new Set(itens.map((i) => i.fornecedor ?? SEM))].sort((a, b) => (a === SEM ? 1 : b === SEM ? -1 : a.localeCompare(b, "pt-BR")))
  const texto = [`*Pedido de compra · ${s.casa.nome}* · ${dataHora(pedido.data.criado_em)}`,
    ...grupos.flatMap((g) => ["", `*${g}*`, ...itens.filter((i) => (i.fornecedor ?? SEM) === g).map((i) => `- ${quanto(i)} · ${i.insumos?.nome}`)])].join("\n")

  return (
    <div className="grid gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="hidden print:block"><LogoCasa url={s.casa.logo} nome={s.casa.nome} className="h-12" /></span>
          <div>
            <h2 className="text-lg font-semibold">Pedido de compra<span className="hidden print:inline"> · {s.casa.nome}</span></h2>
            <p className="text-sm text-muted-foreground">Emitido em {dataHora(pedido.data.criado_em).replace(", ", " às ")} · <b className="text-foreground">{SITUACAO[pedido.data.situacao]}</b></p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <CopiarPedido texto={texto} />
          <BotaoImprimir />
        </div>
      </header>
      {novo && aberto ? <p role="status" className="rounded-lg bg-queda-fundo px-3 py-2 text-sm text-queda print:hidden">Pedido guardado. Envie ao fornecedor (copiar ou PDF) e volte aqui quando chegar.</p> : null}

      <FormAcao acao={receberPedido.bind(null, id)} className="gap-4">
        {grupos.map((g) => (
          <section key={g} className="break-inside-avoid overflow-hidden rounded-xl border">
            <h3 className="border-b bg-muted/40 px-3 py-2 text-sm font-semibold">{g}</h3>
            <ul className="divide-y">
              {itens.filter((i) => (i.fornecedor ?? SEM) === g).map((i) => {
                const falta = Math.max(Number(i.quantidade) - (chegou.get(i.insumo_id) ?? 0), 0)
                return (
                  <li key={i.insumo_id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <label htmlFor={`qtd_${i.insumo_id}`} className="min-w-0">
                      <span className="block font-medium">{i.insumos?.nome}</span>
                      <span className="text-xs text-muted-foreground">
                        {quanto(i)}{chegou.has(i.insumo_id) ? <span className="print:hidden"> · chegou {numero(chegou.get(i.insumo_id))}{falta && aberto ? `, falta ${numero(falta)}` : ""}</span> : null}
                      </span>
                    </label>
                    {aberto && falta > 0 ? (
                      <Entrada id={`qtd_${i.insumo_id}`} name={`qtd_${i.insumo_id}`} inputMode="decimal" placeholder={`de ${numero(falta)}`} className="h-12 w-28 shrink-0 text-center print:hidden" />
                    ) : chegou.has(i.insumo_id) && falta === 0 ? <span className="shrink-0 text-sm font-semibold text-queda print:hidden">recebido</span> : null}
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {aberto ? (
          <div className="grid gap-2 print:hidden">
            <p className="text-sm text-muted-foreground">Digite quanto chegou agora, na unidade do item (não em caixas). O que ficar em branco continua a caminho.</p>
            <div className="flex flex-wrap gap-2">
              <BotaoEnviar className="h-12 px-5">Salvar o que chegou</BotaoEnviar>
              <BotaoEnviar variant="outline" name="acao" value="encerrar" className="h-12 px-4">Salvar e encerrar (o resto não vem mais)</BotaoEnviar>
            </div>
          </div>
        ) : null}
      </FormAcao>
      {aberto && !chegou.size ? (
        <FormAcao acao={cancelarPedido.bind(null, id)} className="print:hidden">
          <div><BotaoEnviar variant="ghost" className="h-11 px-3 text-sm" enviando="Cancelando…">Cancelar pedido (não foi enviado)</BotaoEnviar></div>
        </FormAcao>
      ) : null}
    </div>
  )
}
