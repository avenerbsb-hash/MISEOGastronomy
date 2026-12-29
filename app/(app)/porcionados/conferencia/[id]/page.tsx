import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataCurta, dataHora } from "@/lib/formato"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { AreaTexto } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { anexarFotos, pedirReconferencia, recusarProducao } from "../../actions"
import { lerRascunho } from "../../../rascunho"
import { cortesDaCasa, Fotos, fotosDaProducao, nomeCorte, peso, qtd, SeloStatus, type Resumo } from "../../comum"
import { lerBeneficiamento, RelatorioBeneficiamento } from "../../relatorio-beneficiamento"
import { FluxoConferencia } from "./fluxo-conferencia"

export const metadata: Metadata = { title: "Conferir produção" }

type Item = { id: string; corte_id: string; quantidade_produzida: number; peso_total_g: number | null; quantidade_recebida: number | null; nao_conformidade: string | null }

// Nutrição: confere a produção do açougue corte a corte. Gerência vê o resultado.
export default async function ConferirProducao({ params }: { params: Promise<{ id: string }> }) {
  const s = await exigirFuncao(["nutricao"], true)
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound()
  const supabase = await createClient()
  const [resumo, dados, itens, cortes, fotos, rascunho, ben] = await Promise.all([
    supabase.rpc("producoes_porcionados_resumo", { p_estab: s.casa.id, p_id: id }),
    supabase.from("producoes_porcionados").select("lote_origem, peso_bruto_g, aparas_g, aparas_recebidas_g, observacao, parecer, insumos(nome)").eq("id", id).maybeSingle(),
    supabase.from("producao_porcionados_itens").select("id, corte_id, quantidade_produzida, peso_total_g, quantidade_recebida, nao_conformidade").eq("producao_id", id),
    cortesDaCasa(s.casa.id, false),
    fotosDaProducao(id),
    lerRascunho(s.casa.id, "conferencia", id),
    lerBeneficiamento(id),
  ])
  const p = ((resumo.data ?? []) as Resumo[])[0]
  if (!p || !dados.data) notFound()
  const d = dados.data as unknown as {
    lote_origem: string | null; peso_bruto_g: number | null; aparas_g: number; aparas_recebidas_g: number | null
    observacao: string | null; parecer: string | null; insumos: { nome: string } | null
  }
  const lista = ((itens.data ?? []) as Item[])
  const corte = new Map(cortes.map((c) => [c.id, c]))
  const nome = (i: Item) => { const c = corte.get(i.corte_id); return c ? nomeCorte(c) : "Corte" }
  const controle = (i: Item) => corte.get(i.corte_id)?.controle ?? "porcao"
  lista.sort((a, b) => nome(a).localeCompare(nome(b), "pt-BR"))
  const propria = p.produzido_por === s.userId
  const podeConferir = temFuncao(s, "nutricao") && p.status === "aguardando" && !propria
  const conferida = p.status !== "aguardando" && p.status !== "reconferencia"

  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/porcionados/conferencia" className="text-sm text-muted-foreground hover:underline">← Conferência</Link>
          <h1 className="text-xl font-semibold">Produção nº {p.numero}</h1>
          <p className="text-sm text-muted-foreground">
            {p.produtor ?? "—"} · {dataHora(p.produzido_em)} · validade {dataCurta(p.validade)}
            {d.insumos?.nome ? ` · ${d.insumos.nome}` : ""}{d.lote_origem ? ` · ${d.lote_origem}` : ""}{d.peso_bruto_g ? ` · bruto ${peso(d.peso_bruto_g)}` : ""}
          </p>
          {d.observacao ? <p className="mt-1 text-sm">Observação do açougue: {d.observacao}</p> : null}
        </div>
        <SeloStatus status={p.status} />
      </div>

      {propria && p.status === "aguardando" ? (
        <p className="rounded-md bg-alta-fundo px-3 py-2 text-sm text-alta">Você registrou esta produção, então outra pessoa da nutrição precisa conferi-la.</p>
      ) : null}

      {podeConferir ? (
        <>
          <FluxoConferencia casa={s.casa.id} producao={id} numero={p.numero} aparasInformadas={Number(d.aparas_g)} rascunho={rascunho}
            itens={lista.map((i) => ({ id: i.id, nome: nome(i), controle: controle(i), produzida: Number(i.quantidade_produzida), peso_total_g: i.peso_total_g }))} />

          <details className="rounded-2xl border px-4">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">Devolver ou recusar a produção inteira</summary>
          <div className="grid gap-3 pb-4 sm:grid-cols-2">
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer text-sm font-medium">Pedir reconferência ao açougue</summary>
              <FormAcao acao={pedirReconferencia.bind(null, id)} className="mt-3 gap-2">
                <AreaTexto name="motivo" required maxLength={300} placeholder="ex.: contei 24 bifes, não 25" aria-label="O que reconferir" />
                <div><BotaoEnviar variant="outline" className="h-10 px-4">Devolver para reconferência</BotaoEnviar></div>
              </FormAcao>
            </details>
            <details className="rounded-xl border p-4">
              <summary className="cursor-pointer text-sm font-medium text-alta">Recusar a produção inteira</summary>
              <FormAcao acao={recusarProducao.bind(null, id)} className="mt-3 gap-2">
                <AreaTexto name="motivo" required maxLength={300} placeholder="ex.: cor e odor alterados" aria-label="Motivo da recusa" />
                <div><BotaoEnviar variant="destructive" className="h-10 px-4">Recusar produção</BotaoEnviar></div>
              </FormAcao>
            </details>
          </div>
          </details>
        </>
      ) : (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Cortes</h2>
          <ul className="divide-y rounded-xl border text-sm">
            {lista.map((i) => {
              const dif = i.quantidade_recebida != null ? Number(i.quantidade_recebida) - Number(i.quantidade_produzida) : null
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span><b>{nome(i)}</b> · {qtd(i.quantidade_produzida, controle(i))} produzidos{i.peso_total_g ? ` (${peso(i.peso_total_g)})` : ""}</span>
                  {conferida ? (
                    <span className={dif ? "font-semibold text-alta" : "text-queda"}>
                      {qtd(i.quantidade_recebida, controle(i))} recebidos{i.nao_conformidade ? ` · ${i.nao_conformidade}` : ""}
                    </span>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-muted-foreground">Aparas sem destinação: {peso(d.aparas_g)} informadas{conferida && d.aparas_recebidas_g != null ? ` · ${peso(d.aparas_recebidas_g)} recebidas` : ""}</p>
          {p.status === "reconferencia" ? <p className="text-sm">Devolvida ao açougue: <b>{p.motivo_reconferencia}</b></p> : null}
          {conferida ? <p className="text-sm">Conferida por <b>{p.conferente ?? "—"}</b> em {dataHora(p.conferido_em)}{d.parecer ? `: ${d.parecer}` : ""}</p> : null}
        </section>
      )}

      {ben ? (
        <details className="group rounded-xl border p-4" open={!podeConferir}>
          <summary className="cursor-pointer text-base font-semibold">Rendimento do beneficiamento</summary>
          <div className="mt-3"><RelatorioBeneficiamento b={ben} /></div>
        </details>
      ) : null}

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Fotos</h2>
        <Fotos fotos={fotos} />
        {temFuncao(s, "nutricao") && !podeConferir ? (
          <FormAcao acao={anexarFotos.bind(null, id)} className="gap-2">
            <EntradaFotos rotulo="Anexar fotos" />
            <div><BotaoEnviar variant="outline" className="h-10 px-4" enviando="Enviando…">Enviar fotos</BotaoEnviar></div>
          </FormAcao>
        ) : null}
      </section>
    </div>
  )
}
