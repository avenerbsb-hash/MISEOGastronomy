"use client"

import { useState } from "react"
import { Check, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Assistente, CampoQuantidade, LinhaRevisao, Opcoes, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto, Campo } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { BotaoEnviar, FormAcao } from "@/components/form-acao"
import { conferirProducao } from "../../actions"
import { campoQtd, kgCampo, peso, qtd, qtdCampo, type Controle } from "../../formatos"

export type ItemConferencia = { id: string; nome: string; controle: Controle; produzida: number; peso_total_g: number | null }

type Dados = {
  casa: string
  producao: string
  numero: number
  itens: ItemConferencia[]
  aparasInformadas: number
  rascunho?: { dados: Valores; etapa: number } | null
}

// valor digitado → quantidade guardada (peso: kg → g); vazio → null
function lido(v: string | undefined, controle: Controle): number | null {
  const t = String(v ?? "").trim().replace(",", ".")
  if (!t) return null
  const n = Number(t)
  if (!Number.isFinite(n)) return null
  return controle === "peso" ? Math.round(n * 1000) : n
}

// Nutrição: tudo certo se resolve em uma tela; as perguntas só aparecem quando há diferença
export function FluxoConferencia(d: Dados) {
  const [diferenca, setDiferenca] = useState(!!d.rascunho?.dados)
  if (diferenca) return <ComDiferenca {...d} aoVoltar={() => setDiferenca(false)} />
  return (
    <section className="grid gap-4">
      <div>
        <h2 className="text-lg font-semibold">Conte o que chegou</h2>
        <p className="text-sm text-muted-foreground">Compare com a lista do açougue e olhe cor, odor, temperatura, embalagem, etiqueta e gramatura.</p>
      </div>
      <FormAcao acao={conferirProducao.bind(null, d.producao)} className="gap-4">
        <ul className="divide-y rounded-2xl border bg-card">
          {d.itens.map((i) => (
            <li key={i.id} className="flex min-h-16 items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0 font-semibold leading-snug">{i.nome}</span>
              <span className="shrink-0 text-right text-xl font-semibold leading-tight tabular-nums">
                {qtd(i.produzida, i.controle)}
                {i.peso_total_g ? <span className="block text-xs font-normal text-muted-foreground">{peso(i.peso_total_g)}</span> : null}
              </span>
              <input type="hidden" name={`rec_${i.id}`} value={qtdCampo(i.produzida, i.controle)} />
            </li>
          ))}
          {d.aparasInformadas > 0 ? (
            <li className="flex min-h-16 items-center justify-between gap-3 px-4 py-3">
              <span className="font-semibold">Aparas</span>
              <span className="shrink-0 text-xl font-semibold tabular-nums">{peso(d.aparasInformadas)}</span>
              <input type="hidden" name="aparas_recebidas" value={kgCampo(d.aparasInformadas)} />
            </li>
          ) : null}
        </ul>
        <details className="rounded-2xl border px-4">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">Juntar foto (opcional)</summary>
          <div className="pb-4"><EntradaFotos rotulo="Tirar ou escolher fotos" /></div>
        </details>
        <div className="grid gap-2">
          <BotaoEnviar className="h-14 bg-queda text-base text-white hover:bg-queda/90" enviando="Registrando…"><Check className="size-5" /> Contei e está tudo certo</BotaoEnviar>
          <Button type="button" variant="outline" className="h-14 text-base" onClick={() => setDiferenca(true)}><TriangleAlert className="size-5 text-laranja" /> Tem diferença ou problema</Button>
        </div>
      </FormAcao>
    </section>
  )
}

// Diferença ou problema: quantidades → qualidade → explicação → revisão
function ComDiferenca({ casa, producao, numero, itens, aparasInformadas, rascunho, aoVoltar }: Dados & { aoVoltar: () => void }) {
  function etapas(v: Valores): Etapa[] {
    const divergentes = itens.filter((i) => { const r = lido(v[`rec_${i.id}`], i.controle); return r != null && r !== Number(i.produzida) })
    const problema = v.qualidade === "problema"
    const explicar = divergentes.length > 0 || problema
    const recebeuAlgo = itens.some((i) => (lido(v[`rec_${i.id}`], i.controle) ?? 0) > 0)
    const aparas = lido(v.aparas_recebidas, "peso") ?? aparasInformadas
    const mostrar = problema ? itens : divergentes
    return [
      {
        id: "contar", titulo: "O que veio diferente?",
        dica: "Os números já vêm do açougue. Mude só o que não bateu. Coloque 0 no que não chegou.",
        conteudo: (
          <div className="grid gap-3">
            {itens.map((i) => {
              const f = campoQtd(i.controle)
              return (
                <CampoQuantidade key={i.id} name={`rec_${i.id}`} rotulo={i.nome} unidade={f.rotulo} inteiro={i.controle !== "peso"}
                  padrao={v[`rec_${i.id}`] ?? qtdCampo(i.produzida, i.controle)}
                  descricao={<>Açougue: <b>{qtd(i.produzida, i.controle)}</b>{i.peso_total_g ? ` · pesagem ${peso(i.peso_total_g)}` : ""}</>} />
              )
            })}
            <CampoQuantidade name="aparas_recebidas" rotulo="Aparas" unidade="kg" inteiro={false} obrigatorio={false}
              padrao={v.aparas_recebidas ?? kgCampo(aparasInformadas)} descricao={<>Açougue: <b>{peso(aparasInformadas)}</b></>} />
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
      {
        id: "explicar", titulo: problema ? "Descreva o problema" : explicar ? "Explique a diferença" : "Quer deixar um recado?",
        dica: divergentes.length ? "Toda diferença de quantidade precisa de explicação." : problema ? "Escreva só nos cortes com problema." : "Se não tiver nada a dizer, continue.",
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
            <EntradaFotos rotulo="Fotos (opcional)" />
            <Campo rotulo="Recado (opcional)"><AreaTexto name="parecer" maxLength={500} defaultValue={v.parecer} className="min-h-16 text-base" /></Campo>
          </div>
        ),
      },
      {
        id: "revisao", titulo: "Confirme a entrada no estoque",
        dica: !recebeuAlgo ? "Nada recebido: a produção será registrada como recusada."
          : explicar || aparas !== aparasInformadas ? "Será registrada como recebida com divergência." : "Tudo bateu: será registrada como recebida.",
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
            <LinhaRevisao rotulo="Aparas" valor={peso(aparas)} tom={aparas !== aparasInformadas ? "alerta" : "neutro"} />
            {problema ? <LinhaRevisao rotulo="Qualidade" valor="com problema" tom="alerta" /> : <LinhaRevisao rotulo="Qualidade" valor="conforme" tom="ok" />}
          </ul>
        ),
      },
    ]
  }

  return (
    <div className="grid gap-3">
      <Assistente
        titulo={`Conferência nº ${numero}`} voltar="/porcionados/conferencia" acao={conferirProducao.bind(null, producao)} etapas={etapas}
        rotuloFinal="Confirmar entrada" enviando="Registrando…"
        rascunho={{ casa, tipo: "conferencia", chave: producao, dados: rascunho?.dados, etapa: rascunho?.etapa }}
      />
      <button type="button" onClick={aoVoltar} className="min-h-11 text-sm font-medium text-muted-foreground hover:underline">Está tudo certo? Voltar para a lista</button>
    </div>
  )
}
