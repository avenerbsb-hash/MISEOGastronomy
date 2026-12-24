// Número digitado em pt-BR. Aceita "1500", "1.500,00", "1.500.000", "19,4", "19.4" e "0.125".
// "1.500" (um ponto e três casas, sem vírgula) tanto pode ser 1500 quanto 1,5: não adivinha, devolve o motivo.
export type Leitura = { n: number; erro?: undefined } | { n?: undefined; erro: string }

const COM_VIRGULA = /^-?(\d+|\d{1,3}(\.\d{3})+)?,\d*$/
const MILHARES = /^-?[1-9]\d{0,2}(\.\d{3}){2,}$/
const AMBIGUO = /^-?[1-9]\d{0,2}\.\d{3}$/
const SIMPLES = /^-?(\d+\.?\d*|\.\d+)$/

export function lerNumero(texto: string): Leitura {
  const t = texto.trim()
  if (/\d/.test(t)) {
    if (AMBIGUO.test(t)) {
      const semPonto = t.replace(".", ""), decimal = String(Number(t)).replace(".", ",")
      return { erro: `"${t}" pode ser ${semPonto} ou ${decimal}. Digite ${semPonto} (sem o ponto) ou ${decimal} (com vírgula).` }
    }
    if (COM_VIRGULA.test(t)) return { n: Number(t.replace(/\./g, "").replace(",", ".")) }
    if (MILHARES.test(t)) return { n: Number(t.replace(/\./g, "")) }
    if (SIMPLES.test(t)) return { n: Number(t) }
  }
  return { erro: "Número inválido." }
}
