"use client"

import { useState } from "react"
import { Search } from "lucide-react"
import { Assistente, CampoQuantidade, LinhaRevisao, Opcoes, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto } from "@/components/campos"
import { registrarSaida } from "../../actions"
import { campoQtd, nomeCorte, peso, qtd, type Corte } from "../../formatos"

export const MOTIVOS_SAIDA = [
  { valor: "vencimento", rotulo: "Descarte por validade", descricao: "Passou da validade ou da qualidade" },
  { valor: "perda", rotulo: "Perda", descricao: "Queda, contaminação, erro de preparo" },
  { valor: "refeicao_equipe", rotulo: "Refeição da equipe" },
  { valor: "cortesia", rotulo: "Cortesia ou degustação" },
  { valor: "outro", rotulo: "Outro motivo" },
]

// Saída extraordinária em etapas: corte → quantidade → motivo → explicação → revisão
type Recente = { corte: string; quantidade: number; motivo: string; quando: string; quem: string }

export function FluxoSaida({ cortes, recentes }: { cortes: Corte[]; recentes: Recente[] }) {
  const [busca, setBusca] = useState("")
  const termo = busca.trim().toLocaleLowerCase("pt-BR")

  function etapas(v: Valores): Etapa[] {
    const corte = cortes.find((c) => c.id === v.corte)
    const n = Number(String(v.quantidade ?? "").replace(",", "."))
    const quanto = !corte || !v.quantidade ? "—" : corte.controle === "peso" ? peso(Math.round(n * 1000)) : qtd(n, corte.controle)
    const guardada = corte?.controle === "peso" ? Math.round(n * 1000) : n
    const igual = recentes.find((r) => r.corte === v.corte && r.quantidade === guardada && r.motivo === v.motivo)
    return [
      {
        id: "corte", titulo: "Qual corte saiu?",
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
                  <input type="radio" name="corte" value={c.id} required className="sr-only" />
                  {nomeCorte(c)}
                </label>
              ))}
            </div>
          </div>
        ),
      },
      {
        id: "quantidade", titulo: "Quanto saiu?",
        dica: corte ? nomeCorte(corte) : undefined,
        conteudo: corte ? (
          <CampoQuantidade key={corte.id} name="quantidade" rotulo={nomeCorte(corte)} unidade={campoQtd(corte.controle).rotulo} inteiro={corte.controle !== "peso"} />
        ) : <p className="text-sm text-muted-foreground">Volte e escolha o corte.</p>,
        valida: (x) => Number(String(x.quantidade ?? "").replace(",", ".")) > 0 ? null : "A quantidade precisa ser maior que zero.",
      },
      {
        id: "motivo", titulo: "Por que saiu?",
        conteudo: <Opcoes name="motivo" opcoes={MOTIVOS_SAIDA} />,
      },
      {
        id: "explicacao", titulo: "O que houve?",
        dica: "Conte em poucas palavras e diga quem autorizou.",
        conteudo: <AreaTexto name="observacao" aria-label="O que aconteceu" required minLength={3} maxLength={500} className="min-h-28 text-base" placeholder="ex.: caiu no chão no serviço do almoço; autorizado pelo chefe" />,
      },
      {
        id: "revisao", titulo: "Confira a saída",
        dica: "A saída baixa o estoque na hora. Se errar, a nutrição pode cancelar.",
        valida: (x) => (igual && x.confirmar !== "on" ? "Marque a confirmação: já existe uma saída igual registrada há pouco." : null),
        conteudo: (
          <div className="grid gap-3">
          <ul className="divide-y rounded-xl border">
            <LinhaRevisao rotulo="Corte" valor={corte ? nomeCorte(corte) : "—"} />
            <LinhaRevisao rotulo="Quantidade" valor={quanto} />
            <LinhaRevisao rotulo="Motivo" valor={MOTIVOS_SAIDA.find((m) => m.valor === v.motivo)?.rotulo ?? "—"} />
            <li className="px-3 py-2.5 text-sm text-muted-foreground">{v.observacao || "—"}</li>
          </ul>
          {igual ? (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-aviso-fundo p-3 text-sm text-aviso">
              <input type="checkbox" name="confirmar" className="mt-0.5 size-5 shrink-0" />
              <span><b>Já existe uma saída igual</b>, de {igual.quem}, em {igual.quando}. Marque só se esta for outra.</span>
            </label>
          ) : null}
          </div>
        ),
      },
    ]
  }

  return (
    <Assistente titulo="Saída de porções" voltar="/porcionados/saidas" acao={registrarSaida} etapas={etapas}
      rotuloFinal="Registrar saída" enviando="Registrando…" />
  )
}
