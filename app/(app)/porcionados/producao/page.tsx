import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { dataCurta, dataHora, hojeSP } from "@/lib/formato"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { AreaTexto, Campo, Entrada, Selecao } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { registrarProducao } from "../actions"
import { cortesDaCasa, LinhasCortes, SeloStatus, type Resumo } from "../comum"

export const metadata: Metadata = { title: "Produção do açougue" }

// Açougue: registra o beneficiamento finalizado e acompanha as próprias produções
export default async function ProducaoAcougue({ searchParams }: { searchParams: Promise<{ registrada?: string; corrigida?: string }> }) {
  const s = await exigirFuncao(["acougue"])
  const aviso = await searchParams
  const supabase = await createClient()
  const [cortes, insumos, resumo] = await Promise.all([
    cortesDaCasa(s.casa.id),
    supabase.from("insumos").select("id, nome").eq("dimensao", "massa").eq("ativo", true).order("nome").limit(1000),
    supabase.rpc("producoes_porcionados_resumo", { p_estab: s.casa.id, p_status: null, p_limite: 30 }),
  ])
  if (resumo.error) return <p className="text-sm text-muted-foreground">O módulo de porcionados ainda não está ativo nesta base (migração 0037).</p>
  // só as próprias (quem também é da nutrição vê as da casa toda na Conferência)
  const minhas = ((resumo.data ?? []) as Resumo[]).filter((p) => p.produzido_por === s.userId)
  const corrigir = minhas.filter((p) => p.status === "reconferencia")
  const validadePadrao = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-xl font-semibold">Produção do açougue</h1>
        <p className="text-sm text-muted-foreground">Registre o beneficiamento finalizado. A nutrição confere e só o que ela receber entra no estoque da cozinha.</p>
      </div>
      {aviso.registrada ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Produção registrada. A nutrição foi avisada para conferir.</p> : null}
      {aviso.corrigida ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Correção enviada. A produção voltou para a conferência.</p> : null}

      {corrigir.length ? (
        <section className="grid gap-2 rounded-xl border border-alta/40 bg-alta-fundo/40 p-4">
          <h2 className="text-base font-semibold">Reconferência pedida pela nutrição</h2>
          <ul className="grid gap-2 text-sm">
            {corrigir.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>Produção nº {p.numero} de {dataHora(p.produzido_em)}: <b>{p.motivo_reconferencia}</b></span>
                <Link href={`/porcionados/producao/${p.id}`} className="rounded-lg border bg-background px-3 py-2 font-medium hover:bg-muted">Corrigir</Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="grid gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Nova produção</h2>
        {!cortes.length ? (
          <p className="text-sm text-muted-foreground">Nenhum corte cadastrado para esta casa. Peça ao administrador ou ao proprietário para cadastrar os cortes e gramaturas.</p>
        ) : (
          <FormAcao acao={registrarProducao} limparAoSalvar={false} className="gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Campo rotulo="Proteína de origem">
                <Selecao name="insumo_id" defaultValue="" className="h-11">
                  <option value="">—</option>
                  {((insumos.data ?? []) as { id: string; nome: string }[]).map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
                </Selecao>
              </Campo>
              <Campo rotulo="Lote ou nota da proteína"><Entrada name="lote_origem" maxLength={60} placeholder="ex.: NF 1285" className="h-11" /></Campo>
              <Campo rotulo="Peso bruto (kg)"><Entrada name="peso_bruto" inputMode="decimal" placeholder="ex.: 12,5" className="h-11" /></Campo>
              <Campo rotulo="Validade das porções"><Entrada name="validade" type="date" required min={hojeSP()} defaultValue={validadePadrao} className="h-11" /></Campo>
            </div>

            <p className="text-xs text-muted-foreground">Preencha só os cortes que produziu. Porções e unidades em números inteiros; itens a peso em kg.</p>
            <LinhasCortes cortes={cortes} />

            <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <Campo rotulo="Aparas sem destinação (kg)" dica="Aparas com destino (ex.: hambúrguer) entram como corte a peso, na lista acima."><Entrada name="aparas" inputMode="decimal" placeholder="0" className="h-11" /></Campo>
              <Campo rotulo="Observação (opcional)"><AreaTexto name="observacao" maxLength={500} className="min-h-11" /></Campo>
            </div>
            <EntradaFotos />
            <div><BotaoEnviar className="h-11 px-5" enviando="Enviando para conferência…">Finalizar e enviar para conferência</BotaoEnviar></div>
          </FormAcao>
        )}
      </section>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Minhas produções</h2>
        {!minhas.length ? <p className="text-sm text-muted-foreground">Nenhuma produção registrada ainda.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {minhas.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <Link href={`/porcionados/producao/${p.id}`} className="min-w-0 hover:underline">
                  <b>Nº {p.numero}</b> · {dataHora(p.produzido_em)} · {p.cortes} corte(s) · validade {dataCurta(p.validade)}
                  {p.conferente && p.status !== "aguardando" && p.status !== "reconferencia"
                    ? <span className="text-muted-foreground"> · conferida por {p.conferente}</span> : null}
                </Link>
                <SeloStatus status={p.status} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
