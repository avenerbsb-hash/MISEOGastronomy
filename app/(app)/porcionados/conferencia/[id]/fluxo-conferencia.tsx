"use client"

import { Assistente, CampoQuantidade, LinhaRevisao, Opcoes, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto, Campo } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { conferirProducao } from "../../actions"
import { campoQtd, kgCampo, peso, qtd, qtdCampo, type Controle } from "../../formatos"

export type ItemConferencia = { id: string; nome: string; controle: Controle; produzida: number; peso_total_g: number | null }

// valor digitado → quantidade guardada (peso: kg → g); vazio → null
function lido(v: string | undefined, controle: Controle): number | null {
  const t = String(v ?? "").trim().replace(",", ".")
  if (!t) return null
  const n = Number(t)
  if (!Number.isFinite(n)) return null
  return controle === "peso" ? Math.round(n * 1000) : n
}

// Nutrição: conferência em etapas (contar → qualidade → explicar → aparas → fotos → revisão)
export function FluxoConferencia({ casa, producao, numero, itens, aparasInformadas, rascunho }: {
  casa: string
  producao: string
  numero: number
  itens: ItemConferencia[]
  aparasInformadas: number
  rascunho?: { dados: Valores; etapa: number } | null
}) {
  function etapas(v: Valores): Etapa[] {
    const divergentes = itens.filter((i) => { const r = lido(v[`rec_${i.id}`], i.controle); return r != null && r !== Number(i.produzida) })
    const problema = v.qualidade === "problema"
    const explicar = divergentes.length > 0 || problema
    const recebeuAlgo = itens.some((i) => (lido(v[`rec_${i.id}`], i.controle) ?? 0) > 0)
    const aparas = lido(v.aparas_recebidas, "peso")
    const lista: Etapa[] = [
      {
        id: "contar", titulo: "Conte o que recebeu",
        dica: "Conte (ou pese) cada corte e digite. Se bateu com o açougue, toque no botão verde. 0 se não recebeu.",
        conteudo: (
          <div className="grid gap-3">
            {itens.map((i) => {
              const f = campoQtd(i.controle)
              return (
                <CampoQuantidade key={i.id} name={`rec_${i.id}`} rotulo={i.nome} unidade={f.rotulo} inteiro={i.controle !== "peso"}
                  padrao={v[`rec_${i.id}`]} atalho={{ rotulo: `Igual: ${qtd(i.produzida, i.controle)}`, valor: qtdCampo(i.produzida, i.controle) }}
                  descricao={<>Açougue: <b>{qtd(i.produzida, i.controle)}</b>{i.peso_total_g ? ` · pesagem ${peso(i.peso_total_g)}` : ""}</>} />
              )
            })}
          </div>
        ),
      },
      {
        id: "qualidade", titulo: "Como está a qualidade?",
        dica: "Cor, odor, temperatura, embalagem, etiqueta e gramatura.",
        conteudo: (
          <Opcoes name="qualidade" padrao={v.qualidade} opcoes={[
            { valor: "ok", rotulo: "Tudo conforme", descricao: "Nada fora do padrão", tom: "ok" },
            { valor: "problema", rotulo: "Encontrei problema", descricao: "Vou descrever em qual corte", tom: "alerta" },
          ]} />
        ),
      },
    ]
    if (explicar) {
      const mostrar = problema ? itens : divergentes
      lista.push({
        id: "explicar", titulo: problema ? "Descreva o problema" : "Explique a diferença",
        dica: divergentes.length ? "Tolerância zero: toda diferença de quantidade precisa de explicação." : "Escreva só nos cortes com problema.",
        valida: (x) => {
          const falta = divergentes.find((i) => !String(x[`nc_${i.id}`] ?? "").trim())
          if (falta) return `Explique a diferença em ${falta.nome}.`
          if (problema && !itens.some((i) => String(x[`nc_${i.id}`] ?? "").trim())) return "Descreva o problema em pelo menos um corte."
          return null
        },
        conteudo: (
          <div className="grid gap-3">
            {mostrar.map((i) => {
              const r = lido(v[`rec_${i.id}`], i.controle)
              const dif = r != null && r !== Number(i.produzida)
              return (
                <Campo key={i.id} rotulo={i.nome}
                  dica={dif ? `Açougue ${qtd(i.produzida, i.controle)} · você recebeu ${qtd(r, i.controle)}` : undefined}>
                  <AreaTexto name={`nc_${i.id}`} maxLength={200} defaultValue={v[`nc_${i.id}`]} required={dif}
                    placeholder={dif ? "ex.: faltou 1 porção na caixa" : "ex.: gramatura abaixo, cor alterada"} className="min-h-16 text-base" />
                </Campo>
              )
            })}
          </div>
        ),
      })
    }
    lista.push(
      {
        id: "aparas", titulo: "Aparas sem destinação",
        dica: `O açougue informou ${peso(aparasInformadas)}. Pese e confirme.`,
        conteudo: <CampoQuantidade name="aparas_recebidas" rotulo="Aparas recebidas" unidade="kg" inteiro={false} obrigatorio={false}
          padrao={v.aparas_recebidas ?? kgCampo(aparasInformadas)} atalho={aparasInformadas ? { rotulo: `Igual: ${peso(aparasInformadas)}`, valor: kgCampo(aparasInformadas) } : undefined} />,
      },
      {
        id: "fotos", titulo: "Fotos e parecer",
        dica: "As fotos não ficam no rascunho: tire-as agora, antes de confirmar.",
        conteudo: (
          <div className="grid gap-3">
            <EntradaFotos rotulo="Tirar ou escolher fotos (opcional)" />
            <Campo rotulo="Parecer (opcional)"><AreaTexto name="parecer" maxLength={500} defaultValue={v.parecer} className="min-h-20 text-base" /></Campo>
          </div>
        ),
      },
      {
        id: "revisao", titulo: "Confirme a entrada no estoque",
        dica: !recebeuAlgo ? "Nada recebido: a produção será registrada como recusada."
          : explicar || (aparas ?? aparasInformadas) !== aparasInformadas ? "Será registrada como recebida com divergência." : "Tudo bateu: será registrada como recebida.",
        conteudo: (
          <ul className="divide-y rounded-xl border">
            {itens.map((i) => {
              const r = lido(v[`rec_${i.id}`], i.controle)
              const dif = r != null && r !== Number(i.produzida)
              return (
                <LinhaRevisao key={i.id} tom={dif ? "alerta" : "ok"}
                  rotulo={<>{i.nome}{dif ? <span className="block text-xs">açougue: {qtd(i.produzida, i.controle)}</span> : null}</>}
                  valor={qtd(r, i.controle)} />
              )
            })}
            <LinhaRevisao rotulo="Aparas sem destinação" valor={peso(aparas ?? aparasInformadas)} tom={(aparas ?? aparasInformadas) !== aparasInformadas ? "alerta" : "neutro"} />
            {problema ? <LinhaRevisao rotulo="Qualidade" valor="com problema" tom="alerta" /> : <LinhaRevisao rotulo="Qualidade" valor="conforme" tom="ok" />}
          </ul>
        ),
      },
    )
    return lista
  }

  return (
    <Assistente
      titulo={`Conferência nº ${numero}`} voltar="/porcionados/conferencia" acao={conferirProducao.bind(null, producao)} etapas={etapas}
      rotuloFinal="Confirmar entrada" enviando="Registrando…"
      rascunho={{ casa, tipo: "conferencia", chave: producao, dados: rascunho?.dados, etapa: rascunho?.etapa }}
    />
  )
}
