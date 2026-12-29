"use client"

import { Assistente, CampoPeso, CampoQuantidade, LinhaRevisao, type Etapa, type Valores } from "@/components/assistente"
import { Campo, Entrada, AreaTexto, Selecao } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { dataCurta, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { registrarBeneficiamento } from "../../actions"
import { nomeCorte, peso, qtd, type Corte } from "../../formatos"
import { EscolhaCortes, EscolhaValidade, somarDias } from "../campos-producao"

export const MAX_PECAS = 30
const TOLERANCIA = 0.05  // diferença acima de 5% precisa de explicação

// kg digitado ("1,85") → gramas; vazio → 0
function g(v: string | undefined): number {
  const n = Number(String(v ?? "").replace(",", "."))
  return v && Number.isFinite(n) ? Math.round(n * 1000) : 0
}
function inteiro(v: string | undefined): number {
  const n = Number(String(v ?? "").trim())
  return Number.isInteger(n) && n > 0 ? n : 0
}
// diferença com sinal: "−150 g"
const pesoD = (x: number) => (x < -0.5 ? "−" : "") + peso(Math.abs(Math.round(x)))
const pct = (x: number) => `${numero(Math.round(x * 1000) / 10)}%`

// Peso de um corte numa peça: pesagem; senão quantidade × gramatura; a peso, a própria quantidade (kg)
function pesoCorte(c: Corte, v: Valores, k: number): number | null {
  const q = v[`p${k}_q_${c.id}`]
  if (c.controle === "peso") return g(q)
  const n = inteiro(q)
  if (!n) return 0
  const pt = g(v[`p${k}_pt_${c.id}`])
  if (pt) return pt
  return c.gramatura_g ? n * Number(c.gramatura_g) : null
}

export type Conta = { peso: number; limpeza: number; aparas: number; cortes: number; semPeso: boolean; dif: number }
function contaPeca(cortes: Corte[], v: Valores, k: number): Conta {
  const peso = g(v[`p${k}_peso`]), limpeza = g(v[`p${k}_limpeza`]), aparas = g(v[`p${k}_aparas`])
  let soma = 0, semPeso = false
  for (const c of cortes) {
    const x = pesoCorte(c, v, k)
    if (x === null) semPeso = true
    else soma += x
  }
  return { peso, limpeza, aparas, cortes: soma, semPeso, dif: peso - soma - limpeza - aparas }
}

// verde: fecha; laranja: diferença acima da tolerância; vermelho: sai mais do que entrou
function tomDif(dif: number, base: number): "ok" | "atencao" | "erro" {
  if (!base) return "ok"
  if (dif < -0.10 * base) return "erro"
  return Math.abs(dif) > TOLERANCIA * base ? "atencao" : "ok"
}
const corTom = { ok: "text-queda", atencao: "text-amber-700 dark:text-amber-400", erro: "text-alta" }

const DESCONGELAMENTO = [
  { valor: "nao_precisou", rotulo: "Não precisou (veio resfriada)" },
  { valor: "geladeira", rotulo: "Na geladeira" },
  { valor: "agua_corrente", rotulo: "Em água corrente" },
  { valor: "outro", rotulo: "Outro jeito (explique no fim)" },
]

// Açougue: beneficiamento (produto e quilos → depois de abrir → cortes → uma tela por peça → envio)
export function FluxoBeneficiamento({ casa, cortes, insumos, saldos, hoje, rascunho }: {
  casa: string
  cortes: Corte[]
  insumos: { id: string; nome: string }[]
  saldos: { insumo_id: string; saldo_g: number }[]
  hoje: string
  rascunho?: { dados: Valores; etapa: number } | null
}) {
  const saldo = new Map(saldos.map((x) => [x.insumo_id, Number(x.saldo_g)]))
  // primeiro o que tem em estoque
  const comSaldo = insumos.filter((i) => (saldo.get(i.id) ?? 0) > 0)
  const outros = insumos.filter((i) => (saldo.get(i.id) ?? 0) <= 0)
  const nomeInsumo = new Map(insumos.map((i) => [i.id, i.nome]))

  function etapas(v: Valores): Etapa[] {
    const escolhidos = cortes.filter((c) => v[`sel_${c.id}`])
    const n = Math.min(inteiro(v.pecas), MAX_PECAS)
    const validade = v.validade || somarDias(hoje, 3)
    const retirada = g(v.peso_retirada), plastico = g(v.plastico), liquido = g(v.liquido)
    const carne = retirada - plastico - liquido
    const contas = Array.from({ length: n }, (_, j) => contaPeca(escolhidos, v, j + 1))
    const somaPecas = contas.reduce((a, c) => a + c.peso, 0)
    const difCaixa = somaPecas - carne
    const caixaFora = carne > 0 && somaPecas > 0 && Math.abs(difCaixa) > TOLERANCIA * carne

    const pecas: Etapa[] = contas.map((conta, j) => {
      const k = j + 1
      // a conta só aparece quando a peça está toda preenchida: antes disso, tudo pareceria diferença
      const cheio = conta.peso > 0 && conta.cortes > 0 && !!v[`p${k}_limpeza`]?.trim() && !!v[`p${k}_aparas`]?.trim()
      const tom = cheio ? tomDif(conta.dif, conta.peso) : "ok"
      return {
        id: `p${k}`, secao: `Peça ${k} de ${n}`, titulo: "Pesos e cortes desta peça",
        valida: (x) => {
          const c = contaPeca(escolhidos, x, k)
          if (c.peso <= 0) return "Informe o peso da peça."
          const algum = escolhidos.some((e) => (e.controle === "peso" ? g(x[`p${k}_q_${e.id}`]) : inteiro(x[`p${k}_q_${e.id}`])) > 0)
          if (!algum) return "Informe pelo menos um corte desta peça."
          const semPeso = escolhidos.find((e) => e.controle === "unidade" && !e.gramatura_g && inteiro(x[`p${k}_q_${e.id}`]) > 0 && !g(x[`p${k}_pt_${e.id}`]))
          if (semPeso) return `Pese ${nomeCorte(semPeso)}: o cadastro não tem o peso por unidade.`
          const situacao = tomDif(c.dif, c.peso)
          if (situacao === "erro") return "Cortes, limpeza e aparas pesam mais que a peça. Confira os pesos."
          if (situacao === "atencao" && !String(x[`p${k}_obs`] ?? "").trim()) return "Os pesos não fecham: explique a diferença."
          return null
        },
        conteudo: (
          <div className="grid gap-4">
            <div className="divide-y rounded-xl border">
              <CampoPeso name={`p${k}_peso`} rotulo="Peça inteira" descricao="Antes de limpar" padrao={v[`p${k}_peso`]} />
              <CampoPeso name={`p${k}_limpeza`} rotulo="Limpeza" descricao="Gordura, nervo e osso descartados" padrao={v[`p${k}_limpeza`]} atalho={{ rotulo: "Sem perda", valor: "0" }} />
              <CampoPeso name={`p${k}_aparas`} rotulo="Aparas" descricao="Aproveitáveis, ainda sem destino" padrao={v[`p${k}_aparas`]} atalho={{ rotulo: "Sem aparas", valor: "0" }} />
            </div>
            <p className="-mb-2 font-semibold">O que saiu desta peça</p>
            {escolhidos.map((c) => c.controle === "peso" ? (
              <div key={c.id} className="rounded-xl border">
                <CampoPeso name={`p${k}_q_${c.id}`} rotulo={nomeCorte(c)} obrigatorio={false} padrao={v[`p${k}_q_${c.id}`]} />
              </div>
            ) : (
              <div key={c.id} className="grid gap-2">
                <CampoQuantidade name={`p${k}_q_${c.id}`} rotulo={nomeCorte(c)} unidade={c.controle === "unidade" ? "unid." : "porções"}
                  obrigatorio={false} padrao={v[`p${k}_q_${c.id}`]} />
                <label className="flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
                  {c.controle === "unidade" && !c.gramatura_g ? "Pesagem (kg, obrigatória)" : "Pesagem (kg, opcional)"}
                  <input name={`p${k}_pt_${c.id}`} inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,3})?" defaultValue={v[`p${k}_pt_${c.id}`]} placeholder="—"
                    className="h-11 w-28 rounded-lg border border-input bg-background px-2 text-center text-base text-foreground tabular-nums" />
                </label>
              </div>
            ))}
            {cheio ? (
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border p-3">
                  <p className="text-xs text-muted-foreground">Rendimento</p>
                  <p className="text-2xl font-semibold tabular-nums">{pct(conta.cortes / conta.peso)}{conta.semPeso ? <span className="block text-xs font-normal">falta pesar um corte</span> : null}</p>
                </div>
                <div className={cn("rounded-xl border p-3", tom === "erro" && "border-alta bg-alta-fundo", tom === "atencao" && "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30")}>
                  <p className="text-xs text-muted-foreground">{conta.dif < 0 ? "Saiu a mais" : "Não explicado"}</p>
                  <p className={cn("text-2xl font-semibold tabular-nums", corTom[tom])}>{peso(Math.abs(Math.round(conta.dif)))}</p>
                </div>
              </div>
            ) : null}
            {tom === "atencao" ? (
              <Campo rotulo={`Explique a diferença de ${peso(Math.abs(Math.round(conta.dif)))} (obrigatório)`}>
                <AreaTexto name={`p${k}_obs`} required maxLength={300} defaultValue={v[`p${k}_obs`]}
                  placeholder="ex.: osso grande descartado sem pesar" className="min-h-20 text-base" />
              </Campo>
            ) : null}
          </div>
        ),
      }
    })

    return [
      {
        id: "retirada", titulo: "O que você retirou?",
        dica: "Pese como saiu do estoque, ainda com plástico, e fotografe o visor. As fotos não ficam no rascunho.",
        valida: (x) => g(x.peso_retirada) > 0 ? null : "Informe quantos quilos você retirou.",
        conteudo: (
          <div className="grid gap-3">
            <Campo rotulo="Produto">
              <Selecao name="insumo_id" required defaultValue={v.insumo_id ?? ""} className="h-14 text-base">
                <option value="" disabled>Escolha o produto</option>
                {comSaldo.length ? <optgroup label="Em estoque">{comSaldo.map((i) => <option key={i.id} value={i.id}>{i.nome} · {peso(saldo.get(i.id)!)}</option>)}</optgroup> : null}
                {comSaldo.length ? <optgroup label="Outros">{outros.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}</optgroup>
                  : outros.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
              </Selecao>
            </Campo>
            <CampoQuantidade name="peso_retirada" rotulo="Peso na balança" unidade="kg" inteiro={false} padrao={v.peso_retirada} />
            {saldo.has(v.insumo_id ?? "") && retirada > 0 ? (
              retirada > saldo.get(v.insumo_id!)! * 1.02
                ? <p className="rounded-xl border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">O estoque registrado é {peso(Math.max(saldo.get(v.insumo_id!)!, 0))}. Confira o peso e o produto. Se estiverem certos, pode continuar.</p>
                : <p className="px-1 text-sm text-muted-foreground">Vão restar {peso(Math.max(saldo.get(v.insumo_id!)! - retirada, 0))} no estoque.</p>
            ) : null}
            <EntradaFotos rotulo="Foto da balança" obrigatoria="Fotografe a balança com a carne retirada." />
          </div>
        ),
      },
      {
        id: "abertura", titulo: "Depois de abrir",
        dica: "Plástico e líquido não entram no rendimento.",
        valida: (x) => {
          if (g(x.plastico) + g(x.liquido) >= g(x.peso_retirada)) return "Plástico e líquido não podem pesar mais que a retirada."
          const q = inteiro(x.pecas)
          return q >= 1 && q <= MAX_PECAS ? null : `Informe de 1 a ${MAX_PECAS} peças.`
        },
        conteudo: (
          <div className="grid gap-4">
            <Campo rotulo="Como descongelou?">
              <Selecao name="descongelamento" required defaultValue={v.descongelamento ?? ""} className="h-14 text-base">
                <option value="" disabled>Escolha</option>
                {DESCONGELAMENTO.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
              </Selecao>
            </Campo>
            {v.descongelamento && v.descongelamento !== "nao_precisou" ? (
              <Campo rotulo="Quantas horas? (opcional)">
                <Entrada name="descongelamento_horas" inputMode="numeric" pattern="[0-9]*" autoComplete="off" defaultValue={v.descongelamento_horas} className="h-14 text-base" />
              </Campo>
            ) : null}
            <div className="divide-y rounded-xl border">
              <CampoPeso name="plastico" rotulo="Plástico" padrao={v.plastico} atalho={{ rotulo: "Sem plástico", valor: "0" }} />
              <CampoPeso name="liquido" rotulo="Líquido" padrao={v.liquido} atalho={{ rotulo: "Sem líquido", valor: "0" }} />
              <p className="flex items-center justify-between px-3 py-2.5 text-sm">Carne para cortar <b className="text-lg tabular-nums">{peso(carne > 0 ? carne : 0)}</b></p>
            </div>
            <CampoQuantidade name="pecas" rotulo="Quantas peças vieram?" unidade="peças" padrao={v.pecas} />
          </div>
        ),
      },
      {
        id: "cortes", titulo: "Quais cortes vão sair?",
        dica: "Toque em todos os cortes que você vai tirar destas peças.",
        valida: (x) => cortes.some((c) => x[`sel_${c.id}`]) ? null : "Escolha pelo menos um corte.",
        conteudo: (
          <div className="grid gap-5">
            <EscolhaCortes cortes={cortes} v={v} insumo={v.insumo_id} />
            <EscolhaValidade hoje={hoje} validade={validade} />
          </div>
        ),
      },
      ...pecas,
      {
        id: "relatorio", titulo: "Confira e envie",
        dica: "Depois de enviar, a nutrição confere as porções.",
        valida: (x) => {
          if (String(x.observacao ?? "").trim()) return null
          if (caixaFora) return "O peso das peças não bate com a carne retirada: explique na observação."
          return x.descongelamento === "outro" ? "Conte na observação como a carne foi descongelada." : null
        },
        conteudo: (
          <div className="grid gap-4">
            <Relatorio v={v} escolhidos={escolhidos} contas={contas} carne={carne} retirada={retirada} plastico={plastico} liquido={liquido}
              validade={validade} insumo={nomeInsumo.get(v.insumo_id ?? "")} />
            {caixaFora ? (
              <p className="rounded-xl border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                As peças somam {peso(somaPecas)}, mas a carne sem plástico e líquido pesou {peso(carne)} ({difCaixa > 0 ? "+" : "−"}{peso(Math.abs(difCaixa))}). Explique abaixo.
              </p>
            ) : null}
            <Campo rotulo={caixaFora || v.descongelamento === "outro" ? "Observação (obrigatória)" : "Observação (opcional)"}>
              <AreaTexto name="observacao" maxLength={500} required={caixaFora || v.descongelamento === "outro"} defaultValue={v.observacao} className="min-h-20 text-base" />
            </Campo>
            <EntradaFotos rotulo="Fotos dos cortes prontos (opcional)" />
          </div>
        ),
      },
    ]
  }

  return (
    <Assistente
      titulo="Beneficiamento" voltar="/porcionados/producao" acao={registrarBeneficiamento} etapas={etapas}
      rotuloFinal="Finalizar e enviar" enviando="Enviando…"
      rascunho={{ casa, tipo: "beneficiamento", dados: rascunho?.dados, etapa: rascunho?.etapa }}
    />
  )
}

function Relatorio({ v, escolhidos, contas, carne, retirada, plastico, liquido, validade, insumo }: {
  v: Valores; escolhidos: Corte[]; contas: Conta[]; carne: number; retirada: number; plastico: number; liquido: number
  validade: string; insumo: string | undefined
}) {
  const t = contas.reduce((a, c) => ({ peso: a.peso + c.peso, cortes: a.cortes + c.cortes, limpeza: a.limpeza + c.limpeza, aparas: a.aparas + c.aparas, dif: a.dif + c.dif }),
    { peso: 0, cortes: 0, limpeza: 0, aparas: 0, dif: 0 })
  const totais = escolhidos.map((c) => {
    const soma = contas.reduce((a, _, j) => a + (c.controle === "peso" ? g(v[`p${j + 1}_q_${c.id}`]) : inteiro(v[`p${j + 1}_q_${c.id}`])), 0)
    return { c, soma }
  }).filter((x) => x.soma > 0)
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border p-3">
          <p className="text-xs text-muted-foreground">Rendimento em cortes</p>
          <p className="text-3xl font-semibold tabular-nums">{t.peso ? pct(t.cortes / t.peso) : "—"}</p>
        </div>
        <div className="rounded-xl border p-3">
          <p className="text-xs text-muted-foreground">Não explicado</p>
          <p className={cn("text-3xl font-semibold tabular-nums", corTom[tomDif(t.dif, t.peso)])}>{pesoD(t.dif)}</p>
        </div>
      </div>
      <ul className="divide-y rounded-xl border">
        {totais.map(({ c, soma }) => <LinhaRevisao key={c.id} rotulo={nomeCorte(c)} valor={qtd(soma, c.controle)} />)}
      </ul>
      <ul className="divide-y rounded-xl border">
        <LinhaRevisao rotulo="Produto" valor={insumo ?? "—"} tom="neutro" />
        <LinhaRevisao rotulo="Validade" valor={dataCurta(validade)} tom="neutro" />
      </ul>
      <details className="rounded-xl border px-3">
      <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">Ver todos os pesos</summary>
      <ul className="divide-y border-t">
        <LinhaRevisao rotulo="Retirada (com plástico)" valor={peso(retirada)} tom="neutro" />
        <LinhaRevisao rotulo="Plástico + líquido" valor={peso(plastico + liquido)} tom="neutro" />
        <LinhaRevisao rotulo="Carne para beneficiar" valor={peso(carne)} tom="neutro" />
        <LinhaRevisao rotulo={contas.length === 1 ? "1 peça" : `${contas.length} peças`} valor={peso(t.peso)} tom="neutro" />
        <LinhaRevisao rotulo="Limpeza" valor={peso(t.limpeza)} tom="neutro" />
        <LinhaRevisao rotulo="Aparas" valor={peso(t.aparas)} tom="neutro" />
      </ul>
      <ul className="divide-y border-t text-sm">
        {contas.map((c, j) => (
          <li key={j} className="flex items-center justify-between gap-2 px-3 py-2">
            <span>Peça {j + 1} · {peso(c.peso)}</span>
            <span className="tabular-nums">{c.peso ? pct(c.cortes / c.peso) : "—"} · <span className={corTom[tomDif(c.dif, c.peso)]}>{pesoD(c.dif)}</span></span>
          </li>
        ))}
      </ul>
      </details>
    </div>
  )
}
