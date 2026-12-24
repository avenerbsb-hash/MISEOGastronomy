import type { Nota } from "./nfe.ts"
import { formatarCnpj, limparDocumento } from "./cnpj.ts"

// O que impede a nota de entrar sem a confirmação de alguém ("bloqueios") e o que é só aviso
export function conferirNota(nota: Nota, casa: { nome: string; cnpj: string | null }): { bloqueios: string[]; avisos: string[] } {
  const bloqueios: string[] = []
  const avisos: string[] = []
  if (nota.autorizada === false) bloqueios.push("O XML indica que a nota não está autorizada pela SEFAZ (pode ter sido cancelada ou negada).")
  if (nota.autorizada === null) avisos.push("O XML não traz a autorização da SEFAZ. Prefira o arquivo completo enviado pelo fornecedor.")
  const destino = limparDocumento(nota.destinatario.documento)
  if (!casa.cnpj) avisos.push(`${casa.nome} está sem CNPJ em Dados da casa: não deu para conferir se a nota é dela.`)
  else if (destino !== casa.cnpj) {
    bloqueios.push(`A nota é para ${nota.destinatario.nome ?? "outro destinatário"} (${destino ? `CNPJ ou CPF ${formatarCnpj(destino)}` : "sem CNPJ"}), e o CNPJ de ${casa.nome} é ${formatarCnpj(casa.cnpj)}.`)
  }
  if (nota.valorNota > 0 && Math.abs(nota.somaItens - nota.valorNota) > 0.05) {
    const v = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    avisos.push(`A soma dos itens (${v(nota.somaItens)}) não fecha com o total da nota (${v(nota.valorNota)}). Confira impostos e descontos.`)
  }
  return { bloqueios, avisos }
}
