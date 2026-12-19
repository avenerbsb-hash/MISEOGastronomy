"use client"

import { useEffect, useState } from "react"
import { Search } from "lucide-react"
import { Assistente, CampoQuantidade, LinhaRevisao, Opcoes, type Etapa, type Valores } from "@/components/assistente"
import { Campo, Entrada, AreaTexto, Selecao } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { dataCurta, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { buscarCaixa, registrarBeneficiamento, type CaixaRecebida } from "../../actions"
import { nomeCorte, peso, qtd, type Corte } from "../../formatos"

export const MAX_PECAS = 30
const TOLERANCIA = 0.05  // diferença acima de 5% precisa de explicação

function somarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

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
  { valor: "nao_precisou", rotulo: "Não precisou", descricao: "Veio resfriada" },
  { valor: "geladeira", rotulo: "Na geladeira" },
  { valor: "agua_corrente", rotulo: "Em água corrente" },
  { valor: "outro", rotulo: "Outro jeito", descricao: "Explique na observação" },
]

// Açougue: beneficiamento completo da caixa, peça a peça
export function FluxoBeneficiamento({ casa, cortes, insumos, hoje, rascunho }: {
  casa: string
  cortes: Corte[]
  insumos: { id: string; nome: string }[]
  hoje: string
  rascunho?: { dados: Valores; etapa: number } | null
}) {
  const [busca, setBusca] = useState("")
  // caixa recebida pelo estoque (0041): undefined = ainda não procurou; null = sem recebimento registrado
  const [codigo, setCodigo] = useState(rascunho?.dados.codigo_caixa ?? "")
  const [caixa, setCaixa] = useState<CaixaRecebida | null | undefined>(undefined)
  const [procurando, setProcurando] = useState(false)
  useEffect(() => {
    const c = codigo.trim()
    if (!c) { setCaixa(undefined); return }
    let vivo = true
    setProcurando(true)
    const t = setTimeout(async () => {
      const r = await buscarCaixa(c).catch(() => null)
      if (vivo) { setCaixa(r); setProcurando(false) }
    }, 400)
    return () => { vivo = false; clearTimeout(t) }
  }, [codigo])
  const caixaBloqueada = caixa ? (caixa.decisao === "recusada" ? `A caixa ${caixa.codigo} foi recusada no recebimento e não pode ser beneficiada.`
    : caixa.beneficiamento ? `A caixa ${caixa.codigo} já foi beneficiada (produção nº ${caixa.beneficiamento}).` : null) : null
  const nomeInsumo = new Map(insumos.map((i) => [i.id, i.nome]))
  const termo = busca.trim().toLocaleLowerCase("pt-BR")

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

    const pecas: Etapa[] = contas.flatMap((conta, j) => {
      const k = j + 1
      const secao = `Peça ${k} de ${n}`
      const tom = tomDif(conta.dif, conta.peso)
      return [
        {
          id: `p${k}_peso`, secao, titulo: "Quanto pesa esta peça?",
          dica: "Pese a peça inteira, antes de limpar.",
          conteudo: <CampoQuantidade name={`p${k}_peso`} rotulo={`Peça ${k}`} unidade="kg" inteiro={false} padrao={v[`p${k}_peso`]} />,
          valida: (x) => g(x[`p${k}_peso`]) > 0 ? null : "Informe o peso da peça.",
        },
        {
          id: `p${k}_limpeza`, secao, titulo: "Perda na limpeza",
          dica: "Gordura, nervo e osso que vão para o descarte.",
          conteudo: <CampoQuantidade name={`p${k}_limpeza`} rotulo="Descarte da limpeza" unidade="kg" inteiro={false}
            padrao={v[`p${k}_limpeza`]} atalho={{ rotulo: "Sem perda", valor: "0" }} />,
        },
        {
          id: `p${k}_aparas`, secao, titulo: "Aparas desta peça",
          dica: "Aparas aproveitáveis ainda sem destino. Elas ficam separadas, fora do estoque de porções.",
          conteudo: <CampoQuantidade name={`p${k}_aparas`} rotulo="Aparas" unidade="kg" inteiro={false}
            padrao={v[`p${k}_aparas`]} atalho={{ rotulo: "Sem aparas", valor: "0" }} />,
        },
        {
          id: `p${k}_cortes`, secao, titulo: "O que saiu desta peça?",
          dica: "Deixe em branco o corte que não saiu desta peça.",
          valida: (x) => {
            const algum = escolhidos.some((c) => (c.controle === "peso" ? g(x[`p${k}_q_${c.id}`]) : inteiro(x[`p${k}_q_${c.id}`])) > 0)
            if (!algum) return "Informe pelo menos um corte desta peça."
            const semPeso = escolhidos.find((c) => c.controle === "unidade" && !c.gramatura_g && inteiro(x[`p${k}_q_${c.id}`]) > 0 && !g(x[`p${k}_pt_${c.id}`]))
            return semPeso ? `Pese ${nomeCorte(semPeso)}: o cadastro não tem o peso por unidade.` : null
          },
          conteudo: (
            <div className="grid gap-3">
              {escolhidos.map((c) => (
                <div key={c.id} className="grid gap-2">
                  <CampoQuantidade name={`p${k}_q_${c.id}`} rotulo={nomeCorte(c)} unidade={c.controle === "peso" ? "kg" : c.controle === "unidade" ? "unid." : "porções"}
                    inteiro={c.controle !== "peso"} obrigatorio={false} padrao={v[`p${k}_q_${c.id}`]} />
                  {c.controle !== "peso" ? (
                    <label className="flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
                      {c.controle === "unidade" && !c.gramatura_g ? "Pesagem (kg, obrigatória)" : "Pesagem (kg, opcional)"}
                      <input name={`p${k}_pt_${c.id}`} inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,3})?" defaultValue={v[`p${k}_pt_${c.id}`]} placeholder="—"
                        className="h-11 w-28 rounded-lg border border-input bg-background px-2 text-center text-base text-foreground tabular-nums" />
                    </label>
                  ) : null}
                </div>
              ))}
            </div>
          ),
        },
        {
          id: `p${k}_rendimento`, secao, titulo: "Rendimento da peça",
          dica: "Confira se os pesos fecham. Se algo não bate, volte e corrija.",
          valida: (x) => {
            const c = contaPeca(escolhidos, x, k)
            if (tomDif(c.dif, c.peso) === "erro") return "Cortes, limpeza e aparas pesam mais que a peça. Volte e confira os pesos."
            return null
          },
          conteudo: (
            <div className="grid gap-3">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border p-3">
                  <p className="text-xs text-muted-foreground">Rendimento</p>
                  <p className="text-3xl font-semibold tabular-nums">{conta.peso ? pct(conta.cortes / conta.peso) : "—"}</p>
                </div>
                <div className={cn("rounded-xl border p-3", tom === "erro" && "border-alta bg-alta-fundo", tom === "atencao" && "border-amber-500/60 bg-amber-50 dark:bg-amber-950/30")}>
                  <p className="text-xs text-muted-foreground">Não explicado</p>
                  <p className={cn("text-3xl font-semibold tabular-nums", corTom[tom])}>{pesoD(conta.dif)}</p>
                </div>
              </div>
              <ul className="divide-y rounded-xl border">
                <LinhaRevisao rotulo="Peso da peça" valor={peso(conta.peso)} />
                <LinhaRevisao rotulo="Cortes" valor={`${peso(conta.cortes)}${conta.semPeso ? " + sem peso" : ""}`} tom="neutro" />
                <LinhaRevisao rotulo="Limpeza" valor={peso(conta.limpeza)} tom="neutro" />
                <LinhaRevisao rotulo="Aparas" valor={peso(conta.aparas)} tom="neutro" />
              </ul>
              {tom === "atencao" ? (
                <Campo rotulo={`Explique a diferença de ${peso(Math.abs(conta.dif))} (obrigatório)`}>
                  <AreaTexto name={`p${k}_obs`} required maxLength={300} defaultValue={v[`p${k}_obs`]}
                    placeholder="ex.: osso grande descartado sem pesar" className="min-h-20 text-base" />
                </Campo>
              ) : null}
            </div>
          ),
        },
      ]
    })

    return [
      {
        id: "caixa", titulo: "Qual é o código da caixa?",
        dica: "Está escrito na caixa pelo estoque, no recebimento (ex.: R12-3).",
        valida: () => procurando ? "Aguarde: procurando a caixa." : caixaBloqueada,
        conteudo: (
          <div className="grid gap-3">
            <Entrada name="codigo_caixa" required maxLength={60} autoCapitalize="characters" autoComplete="off" defaultValue={v.codigo_caixa}
              onChange={(e) => setCodigo(e.currentTarget.value)}
              placeholder="ex.: R12-3" className="h-16 text-center text-2xl font-semibold uppercase tracking-wide" />
            {procurando ? <p className="text-center text-sm text-muted-foreground">Procurando a caixa…</p>
              : caixaBloqueada ? <p className="rounded-xl bg-alta-fundo px-3 py-2.5 text-sm font-medium text-alta">{caixaBloqueada}</p>
              : caixa ? (
                <div className="grid gap-0.5 rounded-xl border border-queda/40 bg-queda-fundo px-3 py-2.5 text-sm">
                  <b className="text-queda">Caixa recebida em {dataCurta(caixa.recebido_em.slice(0, 10))} · NF {caixa.nota}</b>
                  <span>{caixa.insumo}{caixa.lote_fabricante ? ` · lote ${caixa.lote_fabricante}` : ""} · <b>{peso(caixa.peso_liquido_g)}</b> sem papelão</span>
                  {caixa.decisao === "ressalva" ? <span className="font-medium text-amber-700 dark:text-amber-400">Recebida com ressalva: confira a qualidade.</span> : null}
                </div>
              )
              : caixa === null ? <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-sm text-muted-foreground">Caixa sem recebimento registrado. Na próxima etapa você escolhe a proteína.</p>
              : null}
          </div>
        ),
      },
      {
        id: "proteina", titulo: "Confirme a proteína",
        conteudo: caixa && !caixaBloqueada ? (
          <div className="grid gap-3">
            <input type="hidden" name="insumo_id" value={caixa.insumo_id} />
            <input type="hidden" name="lote_origem" value={caixa.lote_fabricante ?? ""} />
            <ul className="divide-y rounded-xl border">
              <LinhaRevisao rotulo="Proteína" valor={caixa.insumo} />
              <LinhaRevisao rotulo="Lote do fabricante" valor={caixa.lote_fabricante ?? "—"} tom="neutro" />
              {caixa.validade_fabricante ? <LinhaRevisao rotulo="Validade do fabricante" valor={dataCurta(caixa.validade_fabricante)} tom="neutro" /> : null}
              <LinhaRevisao rotulo="Recebida sem papelão" valor={peso(caixa.peso_liquido_g)} tom="neutro" />
            </ul>
            <p className="text-sm text-muted-foreground">Vem do recebimento da caixa {caixa.codigo}. Se a proteína não for esta, volte e confira o código.</p>
          </div>
        ) : (
          <div className="grid gap-3">
            <Campo rotulo="Proteína">
              <Selecao name="insumo_id" required defaultValue={v.insumo_id ?? ""} className="h-14 text-base">
                <option value="" disabled>Escolha a proteína</option>
                {insumos.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
              </Selecao>
            </Campo>
            <Campo rotulo="Lote ou nota (opcional)">
              <Entrada name="lote_origem" maxLength={60} defaultValue={v.lote_origem} placeholder="ex.: NF 1285" className="h-14 text-base" />
            </Campo>
          </div>
        ),
      },
      {
        id: "retirada", titulo: "Pesagem da retirada",
        dica: "Pese a caixa como saiu do estoque, ainda com plástico, e fotografe o visor. As fotos não ficam no rascunho.",
        conteudo: (
          <div className="grid gap-3">
            <CampoQuantidade name="peso_retirada" rotulo="Peso na balança" unidade="kg" inteiro={false} padrao={v.peso_retirada} />
            <EntradaFotos rotulo="Foto da balança" obrigatoria="Fotografe a balança com a carne retirada." />
          </div>
        ),
        valida: (x) => g(x.peso_retirada) > 0 ? null : "Informe o peso da retirada.",
      },
      {
        id: "descongelamento", titulo: "Descongelamento",
        conteudo: (
          <div className="grid gap-3">
            <Opcoes name="descongelamento" opcoes={DESCONGELAMENTO} padrao={v.descongelamento} />
            {v.descongelamento && v.descongelamento !== "nao_precisou" ? (
              <CampoQuantidade name="descongelamento_horas" rotulo="Quantas horas descongelando? (opcional)" unidade="horas"
                obrigatorio={false} padrao={v.descongelamento_horas} />
            ) : null}
          </div>
        ),
      },
      {
        id: "plastico", titulo: "Plástico e líquido",
        dica: "Pese o plástico e o líquido que saíram da embalagem. Eles não entram no rendimento.",
        valida: (x) => g(x.plastico) + g(x.liquido) < g(x.peso_retirada) ? null : "Plástico e líquido não podem pesar mais que a retirada.",
        conteudo: (
          <div className="grid gap-3">
            <CampoQuantidade name="plastico" rotulo="Plástico" unidade="kg" inteiro={false} padrao={v.plastico} atalho={{ rotulo: "Sem plástico", valor: "0" }} />
            <CampoQuantidade name="liquido" rotulo="Líquido" unidade="kg" inteiro={false} padrao={v.liquido} atalho={{ rotulo: "Sem líquido", valor: "0" }} />
            <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-sm">Carne para beneficiar: <b className="text-lg tabular-nums">{peso(carne > 0 ? carne : 0)}</b></p>
          </div>
        ),
      },
      {
        id: "pecas", titulo: "Quantas peças vieram?",
        dica: "Depois você pesa e distribui cada uma.",
        valida: (x) => {
          const q = inteiro(x.pecas)
          return q >= 1 && q <= MAX_PECAS ? null : `Informe de 1 a ${MAX_PECAS} peças.`
        },
        conteudo: <CampoQuantidade name="pecas" rotulo="Peças" unidade="peças" padrao={v.pecas} />,
      },
      {
        id: "cortes", titulo: "Quais cortes vão sair?",
        dica: "Toque em todos os cortes que você vai tirar destas peças.",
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
        id: "validade", titulo: "Validade das porções",
        dica: "Vale para todos os cortes desta caixa.",
        conteudo: (
          <div className="grid gap-3">
            <div className="grid grid-cols-3 gap-2">
              {[2, 3, 5].map((d) => {
                const data = somarDias(hoje, d)
                return (
                  <label key={d} className="flex h-16 cursor-pointer flex-col items-center justify-center rounded-xl border has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:ring-2 has-[:checked]:ring-primary/30">
                    <input type="radio" name="validade_rapida" value={data} className="sr-only" checked={validade === data}
                      onChange={(e) => { const c = e.currentTarget.form?.elements.namedItem("validade") as HTMLInputElement | null; if (c) { c.value = data; c.dispatchEvent(new Event("input", { bubbles: true })) } }} />
                    <span className="text-lg font-semibold">+{d} dias</span>
                    <span className="text-xs text-muted-foreground">{dataCurta(data)}</span>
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
      ...pecas,
      {
        id: "fotos", titulo: "Fotos e observação",
        dica: "Fotografe os cortes prontos. As fotos não ficam no rascunho: tire-as agora, antes de enviar.",
        valida: (x) => {
          if (String(x.observacao ?? "").trim()) return null
          if (caixaFora) return "O peso das peças não bate com a carne retirada: explique na observação."
          return x.descongelamento === "outro" ? "Conte na observação como a carne foi descongelada." : null
        },
        conteudo: (
          <div className="grid gap-3">
            <EntradaFotos rotulo="Fotos dos cortes (opcional)" />
            {caixaFora ? (
              <p className="rounded-xl border border-amber-500/60 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                As peças somam {peso(somaPecas)}, mas a carne sem plástico e líquido pesou {peso(carne)} ({difCaixa > 0 ? "+" : "−"}{peso(Math.abs(difCaixa))}). Explique abaixo.
              </p>
            ) : null}
            <Campo rotulo={caixaFora || v.descongelamento === "outro" ? "Observação (obrigatória)" : "Observação (opcional)"}>
              <AreaTexto name="observacao" maxLength={500} required={caixaFora || v.descongelamento === "outro"} defaultValue={v.observacao} className="min-h-24 text-base" />
            </Campo>
          </div>
        ),
      },
      {
        id: "relatorio", titulo: "Relatório do beneficiamento",
        dica: "Confira antes de enviar. Depois, a nutrição confere as porções.",
        conteudo: <Relatorio v={v} escolhidos={escolhidos} contas={contas} carne={carne} retirada={retirada} plastico={plastico} liquido={liquido}
          validade={v.validade || validade} insumo={nomeInsumo.get(v.insumo_id ?? "")} />,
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
        <LinhaRevisao rotulo={`Caixa ${v.codigo_caixa ?? ""}`} valor={insumo ?? "—"} tom="neutro" />
        <LinhaRevisao rotulo="Retirada (com plástico)" valor={peso(retirada)} tom="neutro" />
        <LinhaRevisao rotulo="Plástico + líquido" valor={peso(plastico + liquido)} tom="neutro" />
        <LinhaRevisao rotulo="Carne para beneficiar" valor={peso(carne)} tom="neutro" />
        <LinhaRevisao rotulo={`${contas.length} peça(s)`} valor={peso(t.peso)} tom="neutro" />
        <LinhaRevisao rotulo="Limpeza" valor={peso(t.limpeza)} tom="neutro" />
        <LinhaRevisao rotulo="Aparas" valor={peso(t.aparas)} tom="neutro" />
        <LinhaRevisao rotulo="Validade" valor={dataCurta(validade)} tom="neutro" />
      </ul>
      <ul className="divide-y rounded-xl border text-sm">
        {contas.map((c, j) => (
          <li key={j} className="flex items-center justify-between gap-2 px-3 py-2">
            <span>Peça {j + 1} · {peso(c.peso)}</span>
            <span className="tabular-nums">{c.peso ? pct(c.cortes / c.peso) : "—"} · <span className={corTom[tomDif(c.dif, c.peso)]}>{pesoD(c.dif)}</span></span>
          </li>
        ))}
      </ul>
    </div>
  )
}
