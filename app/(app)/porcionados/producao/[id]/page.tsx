import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { dataCurta, dataHora } from "@/lib/formato"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { AreaTexto, Campo, Entrada } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { BotaoImprimir } from "@/components/botao-imprimir"
import { lerBeneficiamento, RelatorioBeneficiamento } from "../../relatorio-beneficiamento"
import { anexarFotos, corrigirProducao } from "../../actions"
import { cortesDaCasa, Fotos, fotosDaProducao, kgCampo, LinhasCortes, nomeCorte, peso, qtd, SeloStatus, type Resumo } from "../../comum"

export const metadata: Metadata = { title: "Produção do açougue" }

type Item = { id: string; corte_id: string; quantidade_produzida: number; peso_total_g: number | null; quantidade_recebida: number | null; nao_conformidade: string | null }

// Açougue: detalhe da própria produção; corrige quando a nutrição pede reconferência
export default async function ProducaoDetalhe({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ registrada?: string }> }) {
  const s = await exigirFuncao(["acougue"])
  const { id } = await params
  const { registrada } = await searchParams
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound()
  const supabase = await createClient()
  const [resumo, dados, itens, cortes, fotos, ben] = await Promise.all([
    supabase.rpc("producoes_porcionados_resumo", { p_estab: s.casa.id, p_id: id }),
    supabase.from("producoes_porcionados").select("lote_origem, peso_bruto_g, aparas_g, aparas_recebidas_g, observacao, parecer").eq("id", id).maybeSingle(),
    supabase.from("producao_porcionados_itens").select("id, corte_id, quantidade_produzida, peso_total_g, quantidade_recebida, nao_conformidade").eq("producao_id", id),
    cortesDaCasa(s.casa.id, false),
    fotosDaProducao(id),
    lerBeneficiamento(id),
  ])
  const p = ((resumo.data ?? []) as Resumo[])[0]
  if (!p || p.produzido_por !== s.userId || !dados.data) notFound()
  const d = dados.data as { lote_origem: string | null; peso_bruto_g: number | null; aparas_g: number; aparas_recebidas_g: number | null; observacao: string | null; parecer: string | null }
  const lista = (itens.data ?? []) as Item[]
  const porCorte = new Map(lista.map((i) => [i.corte_id, { quantidade: Number(i.quantidade_produzida), peso_total_g: i.peso_total_g }]))
  const corte = new Map(cortes.map((c) => [c.id, c]))
  const conferida = p.status !== "aguardando" && p.status !== "reconferencia"

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/porcionados/producao" className="text-sm text-muted-foreground hover:underline">← Produção do açougue</Link>
          <h1 className="text-xl font-semibold">Produção nº {p.numero}</h1>
          <p className="text-sm text-muted-foreground">
            {dataHora(p.produzido_em)} · validade {dataCurta(p.validade)}{d.lote_origem ? ` · ${d.lote_origem}` : ""}{d.peso_bruto_g ? ` · bruto ${peso(d.peso_bruto_g)}` : ""}
          </p>
        </div>
        <SeloStatus status={p.status} />
      </div>

      {registrada ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Beneficiamento registrado. A nutrição foi avisada para conferir.</p> : null}

      {ben ? (
        <section className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Relatório do beneficiamento</h2>
            <span className="print:hidden"><BotaoImprimir>Imprimir ou salvar PDF</BotaoImprimir></span>
          </div>
          <RelatorioBeneficiamento b={ben} />
        </section>
      ) : null}

      {p.status === "reconferencia" ? (
        <section className="grid gap-3 rounded-xl border border-alta/40 p-4">
          <h2 className="text-base font-semibold">Corrigir e reenviar</h2>
          <p className="rounded-md bg-alta-fundo px-3 py-2 text-sm text-alta">Nutrição pediu: <b>{p.motivo_reconferencia}</b></p>
          <FormAcao acao={corrigirProducao.bind(null, id)} limparAoSalvar={false} className="gap-3">
            <LinhasCortes cortes={cortes.filter((c) => c.ativo || porCorte.has(c.id))} valores={porCorte} />
            <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <Campo rotulo="Aparas sem destinação (kg)"><Entrada name="aparas" inputMode="decimal" defaultValue={kgCampo(d.aparas_g)} className="h-11" /></Campo>
              <Campo rotulo="Observação da correção"><AreaTexto name="observacao" maxLength={500} className="min-h-11" /></Campo>
            </div>
            <div><BotaoEnviar className="h-11 px-5" enviando="Reenviando…">Reenviar para conferência</BotaoEnviar></div>
          </FormAcao>
        </section>
      ) : (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Cortes</h2>
          <ul className="divide-y rounded-xl border text-sm">
            {lista.map((i) => {
              const c = corte.get(i.corte_id)
              const dif = i.quantidade_recebida != null ? Number(i.quantidade_recebida) - Number(i.quantidade_produzida) : null
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span><b>{c ? nomeCorte(c) : "Corte"}</b> · {qtd(i.quantidade_produzida, c?.controle)} produzidos{i.peso_total_g ? ` (${peso(i.peso_total_g)})` : ""}</span>
                  {conferida ? (
                    <span className={dif ? "font-semibold text-alta" : "text-queda"}>
                      {qtd(i.quantidade_recebida, c?.controle)} recebidos{i.nao_conformidade ? ` · ${i.nao_conformidade}` : ""}
                    </span>
                  ) : null}
                </li>
              )
            })}
          </ul>
          <p className="text-sm text-muted-foreground">
            Aparas sem destinação: {peso(d.aparas_g)}{conferida && d.aparas_recebidas_g != null ? ` · recebidas ${peso(d.aparas_recebidas_g)}` : ""}
            {d.observacao ? ` · ${d.observacao}` : ""}
          </p>
          {conferida ? <p className="text-sm">Conferida por <b>{p.conferente ?? "—"}</b> em {dataHora(p.conferido_em)}{d.parecer ? `: ${d.parecer}` : ""}</p> : null}
        </section>
      )}

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Fotos</h2>
        <Fotos fotos={fotos} />
        {!conferida ? (
          <FormAcao acao={anexarFotos.bind(null, id)} className="gap-2">
            <EntradaFotos rotulo="Anexar fotos" />
            <div><BotaoEnviar variant="outline" className="h-10 px-4" enviando="Enviando…">Enviar fotos</BotaoEnviar></div>
          </FormAcao>
        ) : null}
      </section>
    </div>
  )
}
