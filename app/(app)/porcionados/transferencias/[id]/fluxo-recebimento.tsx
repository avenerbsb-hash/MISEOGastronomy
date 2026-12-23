"use client"

import { Assistente, CampoQuantidade, LinhaRevisao, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto, Campo, Selecao } from "@/components/campos"
import { dataCurta } from "@/lib/formato"
import { receberTransferencia } from "../../actions"
import { campoQtd, nomeCorte, qtd, qtdCampo, type Corte, type Transferencia } from "../../formatos"

type Item = Transferencia["itens"][number]
const valor = (i: Item, t: string | undefined) => {
  const n = Number(String(t ?? "").replace(",", ".")) || 0
  return i.controle === "peso" ? Math.round(n * 1000) : n
}

// Recebimento: contar o que chegou → explicar a diferença (se houver) → revisão
export function FluxoRecebimento({ t, cortes }: { t: Transferencia; cortes: Corte[] }) {
  const servem = (i: Item) => cortes.filter((c) => c.controle === i.controle && (i.controle !== "porcao" || Number(c.gramatura_g) === Number(i.gramatura_g)))
  function etapas(v: Valores): Etapa[] {
    const difere = t.itens.some((i) => v[`qtd_${i.id}`] !== undefined && valor(i, v[`qtd_${i.id}`]) !== Number(i.quantidade))
    return [
      {
        id: "chegou", titulo: "O que chegou?", secao: `De ${t.outra_casa} · nº ${t.numero}`,
        dica: "Conte ou pese cada item. Se não veio, digite 0.",
        conteudo: (
          <div className="grid gap-3">
            {t.itens.map((i) => (
              <div key={i.id} className="grid gap-2">
                <CampoQuantidade name={`qtd_${i.id}`} rotulo={nomeCorte(i)} unidade={campoQtd(i.controle).rotulo} inteiro={i.controle !== "peso"}
                  descricao={`Enviado: ${qtd(i.quantidade, i.controle)} · validade ${dataCurta(i.validade)}`}
                  atalho={{ rotulo: "Chegou tudo", valor: qtdCampo(i.quantidade, i.controle) }} />
                {!i.corte_destino ? (
                  servem(i).length ? (
                    <Campo rotulo={`Em que corte desta casa entra ${nomeCorte(i)}?`} dica="Este corte não existe aqui com o mesmo nome.">
                      <Selecao name={`corte_${i.id}`} defaultValue="" className="h-12 text-base">
                        <option value="">Escolha</option>
                        {servem(i).map((c) => <option key={c.id} value={c.id}>{nomeCorte(c)}</option>)}
                      </Selecao>
                    </Campo>
                  ) : <p className="rounded-lg bg-alta-fundo px-3 py-2 text-sm text-alta">Nenhum corte desta casa serve para {nomeCorte(i)}. O proprietário precisa cadastrar em Cortes e pratos antes de receber.</p>
                ) : null}
              </div>
            ))}
          </div>
        ),
        valida: (x) => {
          for (const i of t.itens) {
            if (valor(i, x[`qtd_${i.id}`]) > Number(i.quantidade)) return `${nomeCorte(i)}: no máximo ${qtd(i.quantidade, i.controle)}, que foi o enviado.`
            if (valor(i, x[`qtd_${i.id}`]) > 0 && !i.corte_destino && !x[`corte_${i.id}`]) {
              return servem(i).length ? `Escolha em que corte desta casa entra ${nomeCorte(i)}.` : `${nomeCorte(i)} ainda não tem corte nesta casa: peça o cadastro ao proprietário antes de receber.`
            }
          }
          return t.itens.some((i) => valor(i, x[`qtd_${i.id}`]) > 0) ? null : "Se nada chegou, use Recusar tudo, no fim da tela."
        },
      },
      ...(difere ? [{
        id: "diferenca", titulo: "Por que chegou menos?", dica: "A diferença conta como perda no transporte da casa que enviou.",
        conteudo: <AreaTexto name="observacao" required minLength={3} maxLength={500} className="min-h-28 text-base" placeholder="ex.: um pacote rasgou no caminho" aria-label="Explicação da diferença" />,
      }] : []),
      {
        id: "revisao", titulo: "Confira o recebimento", dica: "Entra no estoque agora e não pode ser desfeito.",
        conteudo: (
          <ul className="divide-y rounded-xl border">
            {t.itens.map((i) => {
              const n = valor(i, v[`qtd_${i.id}`])
              return <LinhaRevisao key={i.id} tom={n !== Number(i.quantidade) ? "alerta" : undefined} valor={qtd(n, i.controle)}
                rotulo={<>{nomeCorte(i)}<span className="block text-xs opacity-80">enviado: {qtd(i.quantidade, i.controle)} · validade {dataCurta(i.validade)}</span></>} />
            })}
          </ul>
        ),
      },
    ]
  }
  return (
    <Assistente titulo="Receber transferência" voltar="/porcionados/transferencias" acao={receberTransferencia.bind(null, t.id)} etapas={etapas}
      rotuloFinal="Receber" enviando="Recebendo…" />
  )
}
