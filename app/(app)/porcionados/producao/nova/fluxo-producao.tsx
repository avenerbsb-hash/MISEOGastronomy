"use client"

import { Assistente, CampoPeso, CampoQuantidade, LinhaRevisao, type Etapa, type Valores } from "@/components/assistente"
import { Campo, Entrada, AreaTexto, Selecao } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { dataCurta } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { registrarProducao } from "../../actions"
import { campoQtd, nomeCorte, peso, qtd, type Corte } from "../../formatos"
import { EscolhaCortes, EscolhaValidade, somarDias } from "../campos-producao"

function kg(v: string | undefined): number | null {
  const n = Number(String(v ?? "").replace(",", "."))
  return v && Number.isFinite(n) ? Math.round(n * 1000) : null
}

// Açougue: produção em etapas (cortes → quantidades e validade → revisão)
export function FluxoProducao({ casa, cortes, insumos, hoje, rascunho }: {
  casa: string
  cortes: Corte[]
  insumos: { id: string; nome: string }[]
  hoje: string
  rascunho?: { dados: Valores; etapa: number } | null
}) {
  const nomeInsumo = new Map(insumos.map((i) => [i.id, i.nome]))

  function etapas(v: Valores): Etapa[] {
    const escolhidos = cortes.filter((c) => v[`sel_${c.id}`])
    const validade = v.validade || somarDias(hoje, 3)
    return [
      {
        id: "cortes", titulo: "O que você produziu?",
        dica: "Escolha a proteína e toque em todos os cortes que saíram.",
        valida: (x) => cortes.some((c) => x[`sel_${c.id}`]) ? null : "Escolha pelo menos um corte.",
        conteudo: (
          <div className="grid gap-4">
            <Campo rotulo="Proteína (opcional)">
              <Selecao name="insumo_id" defaultValue={v.insumo_id ?? ""} className="h-14 text-base">
                <option value="">Não informar</option>
                {insumos.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
              </Selecao>
            </Campo>
            <EscolhaCortes cortes={cortes} v={v} insumo={v.insumo_id} />
          </div>
        ),
      },
      {
        id: "quantidades", titulo: "Quanto saiu de cada corte?",
        dica: "Aparas que vão para o hambúrguer são um corte a peso.",
        conteudo: (
          <div className="grid gap-4">
            {escolhidos.map((c) => c.controle === "peso" ? (
              <div key={c.id} className="rounded-xl border">
                <CampoPeso name={`qtd_${c.id}`} rotulo={nomeCorte(c)} padrao={v[`qtd_${c.id}`]} />
              </div>
            ) : (
              <div key={c.id} className="grid gap-2">
                <CampoQuantidade name={`qtd_${c.id}`} rotulo={nomeCorte(c)} unidade={campoQtd(c.controle).rotulo} padrao={v[`qtd_${c.id}`]} />
                <label className="flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
                  Pesagem total (kg, opcional)
                  <input name={`peso_${c.id}`} inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,3})?" defaultValue={v[`peso_${c.id}`]} placeholder="—"
                    className="h-11 w-28 rounded-lg border border-input bg-background px-2 text-center text-base text-foreground tabular-nums" />
                </label>
              </div>
            ))}
            <div className="rounded-xl border">
              <CampoPeso name="aparas" rotulo="Aparas" descricao="Ainda sem destino (opcional)" obrigatorio={false} padrao={v.aparas} />
            </div>
            <EscolhaValidade hoje={hoje} validade={validade} />
          </div>
        ),
      },
      {
        id: "revisao", titulo: "Confira e envie",
        dica: "Depois de enviada, a nutrição confere.",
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
              {v.aparas ? <LinhaRevisao rotulo="Aparas" valor={peso(kg(v.aparas))} tom="neutro" /> : null}
            </ul>
            <EntradaFotos rotulo="Fotos (opcional)" />
            <details className="rounded-xl border px-3">
              <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">Lote, peso retirado e observação (opcional)</summary>
              <div className="grid gap-3 pb-3">
                <Campo rotulo="Lote ou nota da proteína">
                  <Entrada name="lote_origem" maxLength={60} defaultValue={v.lote_origem} placeholder="ex.: NF 1285" className="h-14 text-base" />
                </Campo>
                <Campo rotulo="Peso retirado do estoque (kg)">
                  <Entrada name="peso_bruto" inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,3})?" defaultValue={v.peso_bruto} placeholder="ex.: 12,5" className="h-14 text-base tabular-nums" />
                </Campo>
                <Campo rotulo="Observação">
                  <AreaTexto name="observacao" maxLength={500} defaultValue={v.observacao} className="min-h-20 text-base" />
                </Campo>
              </div>
            </details>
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
