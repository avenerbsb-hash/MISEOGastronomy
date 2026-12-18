import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataCurta, dataHora } from "@/lib/formato"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { AreaTexto, Campo, Entrada } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { anexarFotos, conferirProducao, pedirReconferencia, recusarProducao } from "../../actions"
import { campoQtd, cortesDaCasa, Fotos, fotosDaProducao, kgCampo, nomeCorte, peso, qtd, SeloStatus, type Resumo } from "../../comum"

export const metadata: Metadata = { title: "Conferir produção" }

type Item = { id: string; corte_id: string; quantidade_produzida: number; peso_total_g: number | null; quantidade_recebida: number | null; nao_conformidade: string | null }

// Nutrição: confere a produção do açougue corte a corte. Gerência vê o resultado.
export default async function ConferirProducao({ params }: { params: Promise<{ id: string }> }) {
  const s = await exigirFuncao(["nutricao"], true)
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound()
  const supabase = await createClient()
  const [resumo, dados, itens, cortes, fotos] = await Promise.all([
    supabase.rpc("producoes_porcionados_resumo", { p_estab: s.casa.id, p_id: id }),
    supabase.from("producoes_porcionados").select("lote_origem, peso_bruto_g, aparas_g, aparas_recebidas_g, observacao, parecer, insumos(nome)").eq("id", id).maybeSingle(),
    supabase.from("producao_porcionados_itens").select("id, corte_id, quantidade_produzida, peso_total_g, quantidade_recebida, nao_conformidade").eq("producao_id", id),
    cortesDaCasa(s.casa.id, false),
    fotosDaProducao(id),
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
    <div className="grid gap-5">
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
          <FormAcao acao={conferirProducao.bind(null, id)} limparAoSalvar={false} className="gap-4">
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr><th className="px-3 py-2 text-left font-normal">Corte</th><th className="px-2 py-2 text-right font-normal">Produzido</th>
                    <th className="px-2 py-2 text-center font-normal">Recebido</th><th className="px-3 py-2 text-left font-normal">Não conformidade (opcional)</th></tr>
                </thead>
                <tbody className="divide-y">
                  {lista.map((i) => (
                    <tr key={i.id}>
                      <td className="px-3 py-2 font-medium">{nome(i)}{i.peso_total_g ? <span className="block text-xs font-normal text-muted-foreground">{peso(i.peso_total_g)} informados</span> : null}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{qtd(i.quantidade_produzida, controle(i))}</td>
                      <td className="px-2 py-2">
                        <Entrada name={`rec_${i.id}`} required inputMode={campoQtd(controle(i)).modo} aria-label={`Recebido em ${campoQtd(controle(i)).rotulo}: ${nome(i)}`} className="mx-auto h-11 w-24 text-center" />
                        <span className="mt-0.5 block text-center text-[11px] text-muted-foreground">em {campoQtd(controle(i)).rotulo}</span>
                      </td>
                      <td className="px-3 py-2"><Entrada name={`nc_${i.id}`} maxLength={200} aria-label={`Não conformidade: ${nome(i)}`} placeholder="ex.: gramatura abaixo, cor alterada" className="h-11" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">Conte (ou pese, nos itens a peso, em kg) e digite o que recebeu de cada corte; 0 se não recebeu ou recusou. Qualquer diferença, mesmo de uma porção, fica registrada como divergência.</p>
            <div className="grid gap-3 sm:grid-cols-[14rem_minmax(0,1fr)]">
              <Campo rotulo="Aparas sem destinação recebidas (kg)" dica={`Açougue informou ${peso(d.aparas_g)}.`}>
                <Entrada name="aparas_recebidas" inputMode="decimal" defaultValue={kgCampo(d.aparas_g)} className="h-11" />
              </Campo>
              <Campo rotulo="Parecer (opcional)"><AreaTexto name="parecer" maxLength={500} className="min-h-11" /></Campo>
            </div>
            <EntradaFotos />
            <div><BotaoEnviar className="h-11 px-5" enviando="Registrando…">Confirmar recebimento</BotaoEnviar></div>
          </FormAcao>

          <div className="grid gap-3 sm:grid-cols-2">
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
