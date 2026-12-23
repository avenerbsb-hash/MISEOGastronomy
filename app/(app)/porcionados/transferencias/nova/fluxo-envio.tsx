"use client"

import { Assistente, CampoQuantidade, LinhaRevisao, Opcoes, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto } from "@/components/campos"
import { enviarTransferencia } from "../../actions"
import { campoQtd, nomeCorte, qtd, type Controle } from "../../formatos"

export type Disponivel = { corte_id: string; corte: string; controle: Controle; gramatura_g: number | null; quantidade: number; vencidas: number }

const nome = (c: Disponivel) => nomeCorte({ nome: c.corte, controle: c.controle, gramatura_g: c.gramatura_g })
const valor = (c: Disponivel, t: string | undefined) => {
  const n = Number(String(t ?? "").replace(",", ".")) || 0
  return c.controle === "peso" ? Math.round(n * 1000) : n
}

// Envio em etapas: casa → cortes → quantidades → revisão
export function FluxoEnvio({ casas, cortes }: { casas: { id: string; nome: string }[]; cortes: Disponivel[] }) {
  function etapas(v: Valores): Etapa[] {
    const escolhidos = cortes.filter((c) => v[`sel_${c.corte_id}`])
    return [
      { id: "destino", titulo: "Para qual casa?", conteudo: <Opcoes name="destino" opcoes={casas.map((c) => ({ valor: c.id, rotulo: c.nome }))} /> },
      {
        id: "cortes", titulo: "O que vai?", dica: "Marque os cortes. Só aparece o que há em estoque.",
        conteudo: (
          <div className="grid gap-2">
            {cortes.map((c) => (
              <label key={c.corte_id} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:ring-2 has-[:checked]:ring-primary/30">
                <input type="checkbox" name={`sel_${c.corte_id}`} value="1" className="size-5 accent-current" />
                <span className="grid">
                  <span className="font-semibold">{nome(c)}</span>
                  <span className="text-xs text-muted-foreground">Em estoque: {qtd(c.quantidade, c.controle)}</span>
                  {Number(c.vencidas) > 0 ? <span className="text-xs font-medium text-alta">Há {qtd(c.vencidas, c.controle)} vencidas: registre o descarte antes</span> : null}
                </span>
              </label>
            ))}
          </div>
        ),
        valida: (x) => {
          const m = cortes.filter((c) => x[`sel_${c.corte_id}`])
          if (!m.length) return "Marque pelo menos um corte."
          const vencido = m.find((c) => Number(c.vencidas) > 0)
          return vencido ? `${nome(vencido)} tem porções vencidas em estoque: registre o descarte antes de transferir.` : null
        },
      },
      {
        id: "quantidades", titulo: "Quanto de cada?",
        conteudo: escolhidos.length ? (
          <div className="grid gap-3">
            {escolhidos.map((c) => (
              <CampoQuantidade key={c.corte_id} name={`qtd_${c.corte_id}`} rotulo={nome(c)} unidade={campoQtd(c.controle).rotulo}
                inteiro={c.controle !== "peso"} descricao={`Em estoque: ${qtd(c.quantidade, c.controle)}`} />
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">Volte e marque os cortes.</p>,
        valida: (x) => {
          for (const c of cortes.filter((k) => x[`sel_${k.corte_id}`])) {
            const n = valor(c, x[`qtd_${c.corte_id}`])
            if (n <= 0) return `Informe quanto vai de ${nome(c)}.`
            if (n > Number(c.quantidade)) return `${nome(c)}: há só ${qtd(c.quantidade, c.controle)} em estoque.`
          }
          return null
        },
      },
      {
        id: "revisao", titulo: "Confira o envio",
        dica: "Sai do seu estoque agora. Entra na outra casa quando a nutrição de lá conferir.",
        conteudo: (
          <div className="grid gap-3">
            <ul className="divide-y rounded-xl border">
              <LinhaRevisao rotulo="Para" valor={casas.find((c) => c.id === v.destino)?.nome ?? "—"} />
              {escolhidos.map((c) => <LinhaRevisao key={c.corte_id} rotulo={nome(c)} valor={qtd(valor(c, v[`qtd_${c.corte_id}`]), c.controle)} />)}
            </ul>
            <AreaTexto name="observacao" maxLength={500} className="min-h-20 text-base" placeholder="Observação (opcional): quem levou, para qual evento" aria-label="Observação" />
          </div>
        ),
      },
    ]
  }
  return (
    <Assistente titulo="Enviar para outra casa" voltar="/porcionados/transferencias" acao={enviarTransferencia} etapas={etapas}
      rotuloFinal="Enviar" enviando="Enviando…" />
  )
}
