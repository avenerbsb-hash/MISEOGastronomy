"use client"

import { useState } from "react"
import { Search } from "lucide-react"
import { Assistente, CampoQuantidade, LinhaRevisao, type Etapa, type Valores } from "@/components/assistente"
import { Campo, Entrada, AreaTexto, Selecao } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { dataCurta } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { registrarProducao } from "../../actions"
import { campoQtd, nomeCorte, peso, qtd, type Corte } from "../../formatos"

function somarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// kg digitado ("1,85") → gramas
function kg(v: string | undefined): number | null {
  const n = Number(String(v ?? "").replace(",", "."))
  return v && Number.isFinite(n) ? Math.round(n * 1000) : null
}

// Açougue: produção em etapas (origem → validade → cortes → quantidades → aparas → fotos → revisão)
export function FluxoProducao({ casa, cortes, insumos, hoje, rascunho }: {
  casa: string
  cortes: Corte[]
  insumos: { id: string; nome: string }[]
  hoje: string
  rascunho?: { dados: Valores; etapa: number } | null
}) {
  const [busca, setBusca] = useState("")
  const nomeInsumo = new Map(insumos.map((i) => [i.id, i.nome]))
  const termo = busca.trim().toLocaleLowerCase("pt-BR")

  function etapas(v: Valores): Etapa[] {
    const escolhidos = cortes.filter((c) => v[`sel_${c.id}`])
    const validade = v.validade || somarDias(hoje, 3)
    return [
      {
        id: "origem", titulo: "De onde veio a proteína?",
        dica: "Opcional, mas ajuda a rastrear o lote e calcular o rendimento.",
        conteudo: (
          <div className="grid gap-3">
            <Campo rotulo="Proteína de origem">
              <Selecao name="insumo_id" defaultValue={v.insumo_id ?? ""} className="h-14 text-base">
                <option value="">Não informar</option>
                {insumos.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
              </Selecao>
            </Campo>
            <Campo rotulo="Lote ou nota da proteína">
              <Entrada name="lote_origem" maxLength={60} defaultValue={v.lote_origem} placeholder="ex.: NF 1285" className="h-14 text-base" />
            </Campo>
            <Campo rotulo="Peso bruto retirado (kg)">
              <Entrada name="peso_bruto" inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,3})?" defaultValue={v.peso_bruto} placeholder="ex.: 12,5" className="h-14 text-xl font-semibold tabular-nums" />
            </Campo>
          </div>
        ),
      },
      {
        id: "validade", titulo: "Validade das porções",
        dica: "Vale para todos os cortes desta produção.",
        conteudo: (
          <div className="grid gap-3">
            <div className="grid grid-cols-3 gap-2">
              {[2, 3, 5].map((n) => {
                const d = somarDias(hoje, n)
                return (
                  <label key={n} className="flex h-16 cursor-pointer flex-col items-center justify-center rounded-xl border has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:ring-2 has-[:checked]:ring-primary/30">
                    <input type="radio" name="validade_rapida" value={d} className="sr-only" checked={validade === d}
                      onChange={(e) => { const c = e.currentTarget.form?.elements.namedItem("validade") as HTMLInputElement | null; if (c) { c.value = d; c.dispatchEvent(new Event("input", { bubbles: true })) } }} />
                    <span className="text-lg font-semibold">+{n} dias</span>
                    <span className="text-xs text-muted-foreground">{dataCurta(d)}</span>
                  </label>
                )
              })}
            </div>
            <Campo rotulo="Ou escolha a data">
              <Entrada type="date" name="validade" required min={hoje} defaultValue={validade} className="h-14 text-base" />
            </Campo>
          </div>
        ),
      },
      {
        id: "cortes", titulo: "Quais cortes você produziu?",
        dica: "Toque em todos os que saíram desta proteína.",
        valida: (x) => cortes.some((c) => x[`sel_${c.id}`]) ? null : "Escolha pelo menos um corte.",
        conteudo: (
          <div className="grid gap-3">
            <label className="relative">
              <span className="sr-only">Procurar corte</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
              <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar corte"
                className="h-12 w-full rounded-xl border border-input bg-background pl-10 pr-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              {cortes.map((c) => (
                <label key={c.id} hidden={!!termo && !c.nome.toLocaleLowerCase("pt-BR").includes(termo)}
                  className="flex min-h-14 cursor-pointer items-center rounded-xl border px-3 py-2 text-sm font-medium has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground">
                  <input type="checkbox" name={`sel_${c.id}`} value="1" defaultChecked={!!v[`sel_${c.id}`]} className="sr-only" />
                  {nomeCorte(c)}
                </label>
              ))}
            </div>
            <p className="text-center text-sm text-muted-foreground">{escolhidos.length} escolhido(s)</p>
          </div>
        ),
      },
      {
        id: "quantidades", titulo: "Quanto saiu de cada corte?",
        dica: "Porções e unidades em números inteiros; cortes a peso em kg. A pesagem total é opcional.",
        conteudo: (
          <div className="grid gap-3">
            {escolhidos.map((c) => {
              const f = campoQtd(c.controle)
              return (
                <div key={c.id} className="grid gap-2">
                  <CampoQuantidade name={`qtd_${c.id}`} rotulo={nomeCorte(c)} unidade={f.rotulo} inteiro={c.controle !== "peso"} padrao={v[`qtd_${c.id}`]} />
                  {c.controle !== "peso" ? (
                    <label className="flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
                      Pesagem total (kg, opcional)
                      <input name={`peso_${c.id}`} inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,3})?" defaultValue={v[`peso_${c.id}`]} placeholder="—"
                        className="h-11 w-28 rounded-lg border border-input bg-background px-2 text-center text-base text-foreground tabular-nums" />
                    </label>
                  ) : null}
                </div>
              )
            })}
          </div>
        ),
      },
      {
        id: "aparas", titulo: "Aparas e observação",
        dica: "Aparas sem destino ficam separadas. Aparas com destino (ex.: hambúrguer) são um corte a peso, na etapa anterior.",
        conteudo: (
          <div className="grid gap-3">
            <CampoQuantidade name="aparas" rotulo="Aparas sem destinação" unidade="kg" inteiro={false} obrigatorio={false} padrao={v.aparas} />
            <Campo rotulo="Observação (opcional)">
              <AreaTexto name="observacao" maxLength={500} defaultValue={v.observacao} className="min-h-24 text-base" />
            </Campo>
          </div>
        ),
      },
      {
        id: "fotos", titulo: "Fotos da produção",
        dica: "Fotografe os cortes prontos e a balança. As fotos não ficam no rascunho: tire-as no fim, antes de enviar.",
        conteudo: <EntradaFotos rotulo="Tirar ou escolher fotos (opcional)" />,
      },
      {
        id: "revisao", titulo: "Confira antes de enviar",
        dica: "Depois de enviada, a nutrição confere. Se algo estiver errado, volte e corrija.",
        conteudo: (
          <div className="grid gap-3">
            <ul className="divide-y rounded-xl border">
              {escolhidos.map((c) => {
                const n = Number(String(v[`qtd_${c.id}`] ?? "").replace(",", "."))
                return <LinhaRevisao key={c.id} rotulo={nomeCorte(c)} valor={c.controle === "peso" ? peso(kg(v[`qtd_${c.id}`])) : qtd(n, c.controle)} />
              })}
            </ul>
            <ul className={cn("divide-y rounded-xl border text-muted-foreground")}>
              <LinhaRevisao rotulo="Validade" valor={dataCurta(v.validade || validade)} tom="neutro" />
              {v.insumo_id ? <LinhaRevisao rotulo="Proteína" valor={nomeInsumo.get(v.insumo_id) ?? "—"} tom="neutro" /> : null}
              {v.peso_bruto ? <LinhaRevisao rotulo="Peso bruto" valor={peso(kg(v.peso_bruto))} tom="neutro" /> : null}
              {v.aparas ? <LinhaRevisao rotulo="Aparas sem destinação" valor={peso(kg(v.aparas))} tom="neutro" /> : null}
            </ul>
          </div>
        ),
      },
    ]
  }

  return (
    <Assistente
      titulo="Nova produção" voltar="/porcionados/producao" acao={registrarProducao} etapas={etapas}
      rotuloFinal="Enviar para conferência" enviando="Enviando…"
      rascunho={{ casa, tipo: "producao", dados: rascunho?.dados, etapa: rascunho?.etapa }}
    />
  )
}
