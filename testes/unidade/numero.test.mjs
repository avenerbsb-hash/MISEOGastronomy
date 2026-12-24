// node --test testes/unidade/numero.test.mjs
import { test } from "node:test"
import assert from "node:assert/strict"
import { lerNumero } from "../../lib/numero.ts"

const aceitos = [
  ["1500", 1500], ["1,5", 1.5], ["1.5", 1.5], ["19.4", 19.4], ["1.500,00", 1500], ["1.234,56", 1234.56], ["1.500.000", 1500000],
  ["0.125", 0.125], ["0,125", 0.125], ["1,035", 1.035], ["1500.75", 1500.75], ["1234.567", 1234.567], [" 12 ", 12], ["0", 0], [",5", 0.5], ["-3", -3],
]
for (const [t, n] of aceitos) test(`"${t}" = ${n}`, () => assert.equal(lerNumero(t).n, n))

for (const t of ["1.500", "12.000", "250.000"]) test(`"${t}" pede confirmação`, () => {
  assert.equal(lerNumero(t).n, undefined)
  assert.match(lerNumero(t).erro, /pode ser/)
})
for (const t of ["", "abc", "1e3", "R$ 10,00", "10 kg", "1,2,3", "1.23,4", ".", ",", "Infinity"]) test(`"${t}" é inválido`, () => assert.equal(lerNumero(t).n, undefined))
