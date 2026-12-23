"use client"

import { Assistente, CampoQuantidade, LinhaRevisao, Opcoes, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto } from "@/components/campos"
import { numero } from "@/lib/formato"
import { registrarLotePreparo } from "../../actions"
import { campoQtd, nomeCorte, peso, qtd, qtdCampo, type Preparo } from "../../formatos"

const ler = (t: string | undefined) => Number(String(t ?? "").replace(",", ".")) || 0

// Lote em etapas: preparo → quantos lotes → carne usada (já preenchida pela receita) → peso pronto → revisão
export function FluxoPreparo({ preparos }: { preparos: Preparo[] }) {
  function etapas(v: Valores): Etapa[] {
    const p = preparos.find((x) => x.id === v.preparo)
    const lotes = ler(v.lotes)
    // gramas, porções e unidades são inteiras: meia receita arredonda, e a pessoa confirma
    const previsto = (i: Preparo["itens"][number]) => Math.round(i.quantidade * lotes)
    const usado = (i: Preparo["itens"][number]) => {
      const t = v[`qtd_${i.corte_id}`]
      if (t === undefined) return previsto(i)
      return i.controle === "peso" ? Math.round(ler(t) * 1000) : ler(t)
    }
    const acima = (p?.itens ?? []).filter((i) => usado(i) > i.saldo)
    return [
      {
        id: "preparo", titulo: "O que foi feito?",
        conteudo: <Opcoes name="preparo" opcoes={preparos.map((x) => ({ valor: x.id, rotulo: x.nome, descricao: x.itens.map(nomeCorte).join(", ") }))} />,
      },
      {
        id: "lotes", titulo: "Quantas receitas?",
        dica: "1 = a receita inteira, 0,5 = meia receita, 2 = o dobro.",
        conteudo: <CampoQuantidade name="lotes" rotulo={p?.nome ?? "Preparo"} unidade="receitas" inteiro={false} padrao="1"
          descricao={p?.rendimento_g ? `1 receita rende ${peso(p.rendimento_g)}` : undefined} />,
        valida: (x) => { const n = ler(x.lotes); return n > 0 && n <= 100 ? null : "Informe quantas receitas foram feitas (até 100)." },
      },
      {
        id: "usado", titulo: "Quanta carne foi usada?",
        dica: "Já veio preenchido pela receita. Corrija para o que foi usado de verdade, no peso em que saiu do estoque.",
        conteudo: p ? (
          <div className="grid gap-3">
            {p.itens.map((i) => (
              // muda o preparo ou o número de receitas: o campo volta ao previsto
              <CampoQuantidade key={`${p.id}-${i.corte_id}-${lotes}`} name={`qtd_${i.corte_id}`} rotulo={nomeCorte(i)}
                unidade={campoQtd(i.controle).rotulo} inteiro={i.controle !== "peso"} padrao={qtdCampo(previsto(i), i.controle)}
                descricao={`Em estoque: ${qtd(i.saldo, i.controle)}`} />
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">Volte e escolha o preparo.</p>,
        valida: (x) => (p?.itens ?? []).some((i) => ler(x[`qtd_${i.corte_id}`]) > 0) ? null : "O lote precisa usar pelo menos um corte.",
      },
      {
        id: "pronto", titulo: "Quanto rendeu?",
        dica: "Opcional. Pese a massa ou o recheio pronto.",
        conteudo: (
          <div className="grid gap-3">
            <CampoQuantidade name="peso_pronto" rotulo="Peso pronto" unidade="kg" inteiro={false} obrigatorio={false}
              descricao={p?.rendimento_g ? `Pela receita: ${peso(p.rendimento_g * lotes)}` : undefined} />
            <AreaTexto name="observacao" maxLength={500} className="min-h-20 text-base" placeholder="Observação (opcional)" aria-label="Observação" />
          </div>
        ),
      },
      {
        id: "revisao", titulo: "Confira o lote",
        dica: "O estoque baixa na hora. Se errar, dá para cancelar o lote depois.",
        conteudo: (
          <div className="grid gap-3">
            <ul className="divide-y rounded-xl border">
              <LinhaRevisao rotulo={p?.nome ?? "—"} valor={`${numero(lotes)} ${lotes === 1 ? "receita" : "receitas"}`} />
              {(p?.itens ?? []).map((i) => (
                <LinhaRevisao key={i.corte_id} tom={usado(i) > i.saldo ? "alerta" : undefined} valor={qtd(usado(i), i.controle)}
                  rotulo={<>{nomeCorte(i)}<span className="block text-xs opacity-80">receita: {qtd(previsto(i), i.controle)} · em estoque: {qtd(i.saldo, i.controle)}</span></>} />
              ))}
              {v.peso_pronto ? <LinhaRevisao rotulo="Peso pronto" valor={peso(Math.round(ler(v.peso_pronto) * 1000))} /> : null}
            </ul>
            {acima.length ? (
              <p role="status" className="rounded-lg bg-alta-fundo px-3 py-2 text-sm text-alta">
                O lote usa mais do que o estoque mostra. Confira a quantidade; se estiver certa, pode registrar, e o saldo fica negativo até a produção ser conferida.
              </p>
            ) : null}
          </div>
        ),
      },
    ]
  }

  return (
    <Assistente titulo="Lote de massa ou recheio" voltar="/porcionados/preparos" acao={registrarLotePreparo} etapas={etapas}
      rotuloFinal="Registrar lote" enviando="Registrando…" />
  )
}
