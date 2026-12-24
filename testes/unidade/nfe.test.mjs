// node --test testes/unidade/
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { lerNfe } from "../../lib/nfe.ts"
import { conferirNota } from "../../lib/conferir-nota.ts"
import { cnpjValido, limparDocumento } from "../../lib/cnpj.ts"

const xml = readFileSync(new URL("../nfe/nota_exemplo.xml", import.meta.url), "utf8")
const casa = { nome: "Alma", cnpj: "98765432000110" }

test("nota de exemplo: soma dos itens = total", () => {
  const n = lerNfe(xml)
  assert.equal(n.itens.length, 4)
  assert.equal(n.itens[1].valorTotal, 281.8)
  assert.equal(n.somaItens, n.valorNota)
  assert.deepEqual(conferirNota(n, casa), { bloqueios: [], avisos: [] })
})
test("FCP-ST entra no custo do item", () => {
  const n = lerNfe(xml.replace("<vICMSST>12.30</vICMSST>", "<vICMSST>12.30</vICMSST><vFCPST>2.00</vFCPST>").replace("<vNF>1412.80", "<vNF>1414.80"))
  assert.equal(n.itens[1].valorTotal, 283.8)
  assert.equal(n.somaItens, 1414.8)
})
test("soma que não fecha gera aviso", () => assert.match(conferirNota(lerNfe(xml.replace("<vNF>1412.80", "<vNF>1500.00")), casa).avisos[0], /não fecha/))
test("nota de outro CNPJ é barrada", () => assert.match(conferirNota(lerNfe(xml), { nome: "Giuli", cnpj: "11222333000181" }).bloqueios[0], /CNPJ de Giuli/))
test("casa sem CNPJ só avisa", () => {
  const r = conferirNota(lerNfe(xml), { nome: "Giuli", cnpj: null })
  assert.equal(r.bloqueios.length, 0)
  assert.match(r.avisos[0], /sem CNPJ/)
})
test("nota não autorizada é barrada", () => assert.match(conferirNota(lerNfe(xml.replace("<cStat>100", "<cStat>101")), casa).bloqueios[0], /não está autorizada/))
test("CNPJ: dígitos verificadores, inclusive com letras", () => {
  assert.equal(cnpjValido("11.222.333/0001-81"), true)
  assert.equal(cnpjValido("12.ABC.345/01DE-35"), true)
  assert.equal(cnpjValido("11.222.333/0001-82"), false)
  assert.equal(cnpjValido("00000000000000"), false)
  assert.equal(limparDocumento("12.abc.345/01de-35"), "12ABC34501DE35")
})
