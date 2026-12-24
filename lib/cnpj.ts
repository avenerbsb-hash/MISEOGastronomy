// CNPJ: 14 posições. Desde 2026 as 12 primeiras podem ter letras; os 2 dígitos finais são sempre números.
export const limparDocumento = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "")

export function cnpjValido(texto: string): boolean {
  const c = limparDocumento(texto)
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(.)\1{13}$/.test(c)) return false
  const digito = (base: string) => {
    let peso = 2, soma = 0
    for (let i = base.length - 1; i >= 0; i--) { soma += (base.charCodeAt(i) - 48) * peso; peso = peso === 9 ? 2 : peso + 1 }
    const r = soma % 11
    return r < 2 ? 0 : 11 - r
  }
  const d1 = digito(c.slice(0, 12))
  return c.endsWith(`${d1}${digito(c.slice(0, 12) + d1)}`)
}

export const formatarCnpj = (s: string | null | undefined) => {
  const c = limparDocumento(s)
  return c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c
}
