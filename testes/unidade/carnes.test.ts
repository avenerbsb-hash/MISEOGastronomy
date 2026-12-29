// Contas do painel de carnes (app/(app)/proteinas/resumo.ts) e das perdas (aproveitamento/calculo.ts)
import { test } from "node:test"
import assert from "node:assert/strict"
import { pendencias, totalEstoque, type Dados } from "@/app/(app)/proteinas/resumo"
import { resumoPerdas, type Caixa, type Perda } from "@/app/(app)/porcionados/aproveitamento/calculo"

const linha = (corte: string, quantidade: number, vencidas = 0, controle: "porcao" | "peso" | "unidade" = "porcao") => ({ corte, controle, gramatura_g: 200, quantidade, vencidas, peso_g: quantidade * 200 })
const vazio: Dados = { estoque: [], situacao: { baixa_desde: "2026-12-29", vendas_ate: "2026-12-28", produtos_sem_ligacao: 0 }, contagem: undefined, aConferir: 0, aReceber: 0, aCorrigir: 0, aparasG: 0 }
const todos = { nutricao: true, gestor: true }
const chaves = (d: Partial<Dados>) => pendencias({ ...vazio, ...d }, todos).map((p) => p.chave)

test("nada pendente: lista vazia", () => assert.deepEqual(chaves({}), []))

test("o mais grave vem primeiro", () => {
  assert.deepEqual(chaves({ aConferir: 2, aparasG: 1500, estoque: [linha("Filé", -3), linha("Ancho", 5, 2)] }), ["vencidos", "negativos", "conferir", "aparas"])
})

test("sem nenhuma contagem, negativo é falta de contagem e não erro", () => {
  assert.deepEqual(chaves({ contagem: null, estoque: [linha("Filé", -3)] }), ["primeira"])
  assert.deepEqual(chaves({ contagem: null, estoque: [linha("Filé", 3)] }), [])
  const [p] = pendencias({ ...vazio, estoque: [linha("Ancho", -1), linha("Filé", -2)] }, todos)
  assert.match(p.detalhe, /^Ancho 200 g, Filé 200 g\./)
})

test("contagem só cobra depois que as vendas chegam", () => {
  const c = { id: "x", numero: 4, contado_em: "2026-12-29T02:00:00Z", divergencias: 3, vendas_chegaram: true }
  const [p] = pendencias({ ...vazio, contagem: c }, todos)
  assert.equal(p.titulo, "3 diferenças na última contagem")
  assert.match(p.detalhe, /28\/12\/2026/) // 23h de São Paulo ainda é dia 28
  assert.deepEqual(chaves({ contagem: { ...c, vendas_chegaram: false, divergencias: null } }), [])
  assert.deepEqual(chaves({ contagem: { ...c, divergencias: 0 } }), [])
})

test("sem início da baixa, pede o dia e não cobra as ligações", () => {
  assert.deepEqual(chaves({ situacao: { baixa_desde: null, vendas_ate: null, produtos_sem_ligacao: 9 } }), ["inicio"])
  assert.deepEqual(chaves({ situacao: { ...vazio.situacao!, produtos_sem_ligacao: 9 } }), ["ligacao"])
})

test("quem não resolve só vê", () => {
  const p = pendencias({ ...vazio, aConferir: 1, aReceber: 1 }, { nutricao: false, gestor: false })
  assert.deepEqual(p.map((x) => x.acao), ["Ver", "Ver"])
  assert.equal(p[0].titulo, "1 produção do açougue para conferir")
})

test("total do estoque soma porções só dos cortes em porção", () => {
  assert.deepEqual(totalEstoque([linha("Filé", 10), { ...linha("Aparas", 3000, 0, "peso"), peso_g: 3000 }]), { porcoes: 10, pesoG: 5000 })
})

const caixa = (nao: number, custo: number | null) => ({ peso_g: 10000, cortes_g: 8000, limpeza_g: 1000, aparas_g: 500, nao_explicado_g: nao, custo_g: custo }) as Caixa
const perda = (origem: "saida" | "inventario", quantidade: number, valor: number | null) => ({ origem, quantidade, valor }) as Perda

test("perdas: soma as três partes e sobra não abate falta", () => {
  const r = resumoPerdas([caixa(500, 0.1)], [perda("saida", 2, 40), perda("inventario", -1, -30), perda("inventario", 4, 99)])
  assert.deepEqual(r, { acougue: 50, saidas: 40, faltas: 30, total: 120, semCusto: 0 })
  assert.equal(resumoPerdas([caixa(-500, 0.1)], []).total, 0)
})

test("perdas sem preço não viram zero", () => {
  assert.equal(resumoPerdas([], [perda("saida", 2, null)]).total, null)
  assert.deepEqual(resumoPerdas([], [perda("saida", 2, null), perda("saida", 1, 10)]), { acougue: 0, saidas: 10, faltas: 0, total: 10, semCusto: 1 })
})
