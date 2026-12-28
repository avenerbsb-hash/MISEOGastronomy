// Contas de Compras (lib/compras.ts): mesmas regras do jf-vinhos e do pedido_compras() no banco.
import { test } from "node:test"
import assert from "node:assert/strict"
import {
  avisoContagemVelha, calc, conversaoCaixa, csvPedido, diasDesde, emBranco, excessos, indicadores,
  linhasAPedir, origemContagem, quantidadeTexto, textoPedido, type LinhaPedido,
} from "@/lib/compras"

const v = (deposito: number | null, bar: number | null, pedir: number | null = null) => ({ deposito, bar, pedir })

test("pedir = mínimo − (estoque + bar)", () => {
  assert.equal(calc("bebidas", 6, v(3, 1)).pedir, 2)
  assert.equal(calc("bebidas", 6, v(3, 1)).total, 4)
})

test("nunca negativo: contagem acima do mínimo pede 0", () => {
  assert.equal(calc("bebidas", 6, v(10, 0)).pedir, 0)
  assert.equal(calc("bebidas", 6, v(6, 0)).pedir, 0)
})

test("em branco não é zero: estoque e bar em branco = não contado, não pede", () => {
  const c = calc("bebidas", 6, v(null, null))
  assert.equal(c.contado, false)
  assert.equal(c.pedir, 0)
  assert.equal(c.total, null)
  assert.equal(calc("bebidas", 6, null).contado, false)
})

test("basta estoque ou bar: o outro vale 0", () => {
  assert.deepEqual([calc("bebidas", 6, v(3, null)).total, calc("bebidas", 6, v(null, 2)).total], [3, 2])
  assert.equal(calc("bebidas", 6, v(null, 2)).pedir, 4)
})

test("zerado: contado, mínimo > 0 e total 0", () => {
  assert.equal(calc("bebidas", 2, v(0, 0)).zerado, true)
  assert.equal(calc("bebidas", 2, v(0, 0)).pedir, 2)
  assert.equal(calc("bebidas", 0, v(0, 0)).zerado, false)
  assert.equal(calc("bebidas", 2, v(null, null)).zerado, false)
})

test("excesso: ≥ 3× o mínimo e pelo menos 4 acima", () => {
  assert.equal(calc("bebidas", 10, v(40, 0)).excesso, true)
  assert.equal(calc("bebidas", 10, v(30, 0)).excesso, true)
  assert.equal(calc("bebidas", 10, v(29, 0)).excesso, false)
  assert.equal(calc("bebidas", 1, v(4, 0)).excesso, false) // 3× mas só 3 acima
  assert.equal(calc("bebidas", 1, v(5, 0)).excesso, true)
  assert.equal(calc("bebidas", 0, v(50, 0)).excesso, false)
})

test("contagem fracionada (garrafa aberta)", () => {
  assert.equal(calc("bebidas", 2, v(0.5, 0)).pedir, 1.5)
})

test("CEASA: a quantidade é digitada direto; em branco = não pede", () => {
  assert.deepEqual(calc("ceasa", 0, v(null, null, 4)), { contado: true, total: null, minimo: 0, pedir: 4, zerado: false, excesso: false })
  assert.equal(calc("ceasa", 0, v(null, null, null)).pedir, 0)
  assert.equal(calc("ceasa", 0, v(null, null, null)).contado, false)
})

test("conversão em caixas é só informativa", () => {
  assert.equal(conversaoCaixa(10, 6, "garrafa"), "1 cx + 4")
  assert.equal(conversaoCaixa(12, 6, "garrafa"), "2 cx")
  assert.equal(conversaoCaixa(4, 6, "garrafa"), "menos de 1 cx")
  assert.equal(conversaoCaixa(30, 12, "pacote"), "2 pct + 6")
  assert.equal(conversaoCaixa(10, 1, "garrafa"), "")
  assert.equal(conversaoCaixa(0, 6, "garrafa"), "")
})

// ------------------------------------------------------------ linhas do banco
const linha = (o: Partial<LinhaPedido>): LinhaPedido => ({
  insumo_id: o.insumo ?? "x", codigo: null, insumo: "Item", grupo: "bebidas", categoria: "Destilados › Gin", ordem: 0,
  unidade_compra: "garrafa", pack: 1, uso: null, conteudo: null, estoque_minimo: 0,
  contagem_id: "c1", data_contagem: null, origem: null,
  contado: true, deposito: 0, bar: 0, total: 0, pedir_direto: null,
  pedir: 0, zerado: false, excesso: false, preco_unidade: null, valor_estimado: null, ...o,
})

const pedido: LinhaPedido[] = [
  linha({ insumo: "Gin Gordon's", codigo: "BEB-001", estoque_minimo: 42, total: 32, deposito: 20, bar: 12, pedir: 10, pack: 6, preco_unidade: 46.74, valor_estimado: 467.4 }),
  linha({ insumo: "Gin Tanqueray", estoque_minimo: 6, total: 0, pedir: 6, zerado: true }),
  linha({ insumo: "Gin Bombay", estoque_minimo: 4, total: 20, pedir: 0, excesso: true }),
  linha({ insumo: "Vodka Smirnoff", categoria: "Destilados › Vodka", estoque_minimo: 8, contado: false, deposito: null, bar: null, total: null }),
  linha({ insumo: "Rum Bacardi", categoria: "Destilados › Rum", estoque_minimo: 0, contado: false, deposito: null, bar: null, total: null }),
  linha({ insumo: "Taça de vinho", grupo: "copos", categoria: "Copos e taças", unidade_compra: "unidade", estoque_minimo: 24, total: 10, pedir: 14, pack: 24 }),
  linha({ insumo: "Limão taiti", grupo: "ceasa", categoria: "CEASA › Frutas", unidade_compra: "kg", deposito: null, bar: null, total: null, pedir_direto: 4, pedir: 4 }),
  linha({ insumo: "Hortelã", grupo: "ceasa", categoria: "CEASA › Folhagens", unidade_compra: "maço", contado: false, deposito: null, bar: null, total: null }),
]

test("em branco que bloqueia: só bebida com mínimo (copos, CEASA e mínimo 0 não)", () => {
  assert.deepEqual(emBranco(pedido).map((l) => l.insumo), ["Vodka Smirnoff"])
})

test("excessos: só bebidas marcadas", () => {
  assert.deepEqual(excessos(pedido).map((l) => l.insumo), ["Gin Bombay"])
})

test("linhas a pedir mantêm a ordem do banco", () => {
  assert.deepEqual(linhasAPedir(pedido).map((l) => l.insumo), ["Gin Gordon's", "Gin Tanqueray", "Taça de vinho", "Limão taiti"])
})

test("4 indicadores: a pedir, zerados, valor (X de Y com preço), contados", () => {
  assert.deepEqual(indicadores(pedido), {
    pedir: 4, zerados: 1, valor: 467.4, comPreco: 1, precificaveis: 3, contados: 4, contaveis: 6, excesso: 1,
  })
})

test("quantidade no pedido: unidade de compra e caixas; CEASA sem caixa", () => {
  assert.equal(quantidadeTexto(pedido[0]), "10 garrafa (1 cx + 4)")
  assert.equal(quantidadeTexto(pedido[1]), "6 garrafa")
  assert.equal(quantidadeTexto(pedido[6]), "4 kg")
})

// ------------------------------------------------------------ datas
const hoje = new Date("2026-12-19T15:00:00-03:00")

test("dias desde a contagem pelo calendário de São Paulo", () => {
  assert.equal(diasDesde("2026-12-19T08:00:00-03:00", hoje), 0)
  assert.equal(diasDesde("2026-12-18T23:30:00-03:00", hoje), 1)
  assert.equal(diasDesde("2026-12-19T01:30:00Z", hoje), 1) // 18/12 22:30 em SP
  assert.equal(diasDesde(null, hoje), null)
  assert.equal(diasDesde("lixo", hoje), null)
})

test("contagem velha: mais de 2 dias avisa; sem data também", () => {
  assert.equal(avisoContagemVelha("2026-12-17T12:00:00-03:00", hoje), "")
  assert.equal(avisoContagemVelha("2026-12-16T12:00:00-03:00", hoje), "Contagem de 16/12, há 3 dias")
  assert.equal(avisoContagemVelha(null, hoje), "Data da contagem não informada")
})

test("origem da contagem: anotação do Notion ou data e hora", () => {
  assert.equal(origemContagem("Contagem do Notion: Destilados 17/12/2026", null), "Contagem do Notion: Destilados 17/12/2026")
  assert.equal(origemContagem(null, "2026-12-17T12:25:00-03:00"), "Contagem de 17/12/2026 12:25")
  assert.equal(origemContagem("  ", null), "Data da contagem não informada")
})

// ------------------------------------------------------------ textos
test("mensagem do WhatsApp no formato do jf-vinhos", () => {
  const t = textoPedido({
    casa: "Alma Boutique Bar", linhas: pedido, origem: "Contagem de 17/12/2026 12:25", quando: hoje,
    alerta: "⚠️ *Contagem de 16/12, há 3 dias*", melhor: new Map([["Gin Gordon's", "JC Distribuição"]]),
  })
  assert.equal(t, [
    "*PEDIDO DE COMPRA — ALMA BOUTIQUE BAR*",
    "19/12/2026",
    "_Contagem de 17/12/2026 12:25_",
    "",
    "⚠️ *Contagem de 16/12, há 3 dias*",
    "",
    "*BEBIDAS*",
    "_Gin_",
    "• Gin Gordon's — 10 garrafa (1 cx + 4) (melhor: JC Distribuição)",
    "• Gin Tanqueray — 6 garrafa",
    "",
    "*COPOS E TAÇAS*",
    "_Copos e taças_",
    "• Taça de vinho — 14 unidade (menos de 1 cx)",
    "",
    "*CEASA / MERCEARIA*",
    "_Frutas_",
    "• Limão taiti — 4 kg",
  ].join("\n"))
})

test("sem nada a pedir: 'Nada a pedir.'", () => {
  assert.match(textoPedido({ casa: "Giuli", linhas: [], origem: "x", quando: hoje }), /Nada a pedir\.$/)
})

test("planilha: BOM, ';', vírgula decimal, só o que pedir", () => {
  const csv = csvPedido("Alma", pedido)
  assert.ok(csv.startsWith("\uFEFF\"Casa\";\"Grupo\""))
  const linhas = csv.split("\n")
  assert.equal(linhas.length, 5)
  assert.equal(linhas[1], '"Alma";"Bebidas";"Destilados › Gin";"Gin Gordon\'s";"BEB-001";"10 garrafa (1 cx + 4)";"10";"garrafa";"46,74";"467,40"')
  assert.equal(linhas[4], '"Alma";"CEASA, mercearia e folhagens";"CEASA › Frutas";"Limão taiti";"";"4 kg";"4";"kg";"";""')
})
