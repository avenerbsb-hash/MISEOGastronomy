"use client"

import { Assistente, CampoQuantidade, LinhaRevisao, Opcoes, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto, Campo } from "@/components/campos"
import { dataCurta } from "@/lib/formato"
import { registrarInventario } from "../../actions"
import { campoQtd, nomeCorte, peso, qtd, type Controle } from "../../formatos"

export type CorteContagem = { corte_id: string; nome: string; controle: Controle; gramatura_g: number | null }

const POR_TELA = 6

// Partes da contagem: cortes do mesmo nome ficam juntos, até ~6 por tela
function partes(cortes: CorteContagem[]): CorteContagem[][] {
  const grupos: CorteContagem[][] = []
  for (const c of cortes) {
    const g = grupos[grupos.length - 1]
    if (g && g[g.length - 1].nome === c.nome) g.push(c)
    else grupos.push([c])
  }
  const telas: CorteContagem[][] = []
  for (const g of grupos) {
    const t = telas[telas.length - 1]
    if (t && t.length + g.length <= POR_TELA) t.push(...g)
    else telas.push([...g])
  }
  return telas
}

function lido(v: string | undefined, controle: Controle): number | null {
  const t = String(v ?? "").trim().replace(",", ".")
  if (!t || !Number.isFinite(Number(t))) return null
  return controle === "peso" ? Math.round(Number(t) * 1000) : Number(t)
}

// Inventário cego em etapas: quando → partes da contagem → revisão. Nunca mostra o saldo do sistema.
export function FluxoInventario({ casa, cortes, hoje, ontem, padrao, rascunho }: {
  casa: string
  cortes: CorteContagem[]
  hoje: string
  ontem: string
  padrao: string
  rascunho?: { dados: Valores; etapa: number } | null
}) {
  const telas = partes(cortes)
  const nome = (c: CorteContagem) => nomeCorte({ nome: c.nome, gramatura_g: c.gramatura_g, controle: c.controle })

  function etapas(v: Valores): Etapa[] {
    return [
      {
        id: "quando", titulo: "Quando você está contando?",
        dica: "Isso diz quais vendas já saíram do estoque.",
        conteudo: (
          <Opcoes name="vendas_ate" padrao={v.vendas_ate ?? padrao} opcoes={[
            { valor: ontem, rotulo: "Antes do serviço de hoje", descricao: `Considera as vendas até ${dataCurta(ontem)}` },
            { valor: hoje, rotulo: "Depois do serviço de hoje", descricao: `Considera as vendas até ${dataCurta(hoje)}` },
          ]} />
        ),
      },
      ...telas.map((t, k): Etapa => ({
        id: `parte${k}`, titulo: `Contagem — parte ${k + 1} de ${telas.length}`,
        dica: <><b>{[...new Set(t.map((c) => c.nome))].join(", ")}</b>. Conte o que há na câmara, inclusive os zeros.</>,
        conteudo: (
          <div className="grid gap-3">
            {t.map((c) => (
              <CampoQuantidade key={c.corte_id} name={`qtd_${c.corte_id}`} rotulo={nome(c)} unidade={campoQtd(c.controle).rotulo}
                inteiro={c.controle !== "peso"} padrao={v[`qtd_${c.corte_id}`]} />
            ))}
          </div>
        ),
      })),
      {
        id: "revisao", titulo: "Revise a contagem",
        dica: "Depois de enviada, a contagem não pode ser alterada. Para corrigir, volte à parte certa.",
        conteudo: (
          <div className="grid gap-3">
            <ul className="divide-y rounded-xl border">
              {cortes.map((c) => {
                const n = lido(v[`qtd_${c.corte_id}`], c.controle)
                return <LinhaRevisao key={c.corte_id} rotulo={nome(c)} valor={c.controle === "peso" ? peso(n) : qtd(n, c.controle)} tom={n ? undefined : "neutro"} />
              })}
            </ul>
            <Campo rotulo="Observação (opcional)"><AreaTexto name="observacao" maxLength={500} defaultValue={v.observacao} className="min-h-20 text-base" /></Campo>
          </div>
        ),
      },
    ]
  }

  return (
    <Assistente
      titulo="Inventário" voltar="/porcionados/inventario" acao={registrarInventario} etapas={etapas}
      rotuloFinal="Enviar contagem" enviando="Enviando…"
      rascunho={{ casa, tipo: "inventario", dados: rascunho?.dados, etapa: rascunho?.etapa }}
    />
  )
}
