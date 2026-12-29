import { numero } from "@/lib/formato"

// Formatos de porcionados usados no servidor e no navegador (sem acesso ao banco)

// gramas → "4,8 kg" (ou "600 g" abaixo de 1 kg)
export function peso(g: number | null | undefined): string {
  if (g == null) return "—"
  return Math.abs(Number(g)) >= 1000 ? `${numero(Number(g) / 1000)} kg` : `${numero(Number(g))} g`
}

// gramas → valor em kg para preencher campo ("4,8")
export function kgCampo(g: number | null | undefined): string {
  return g == null ? "" : String(Number(g) / 1000).replace(".", ",")
}

// porcao: porções de gramatura fixa · peso: gramas · unidade: unidades (gramatura = peso médio, opcional)
export type Controle = "porcao" | "peso" | "unidade"
export type Corte = { id: string; nome: string; controle: Controle; gramatura_g: number | null; insumo_id: string | null; estabelecimento_id: string | null; ativo: boolean }

export function nomeCorte(c: { nome: string; gramatura_g: number | null; controle?: Controle }): string {
  if (c.controle === "peso") return `${c.nome} (a peso)`
  if (c.controle === "unidade") return `${c.nome} (unidade)`
  return `${c.nome} ${numero(c.gramatura_g)} g`
}

// Quantidade na unidade do corte: "24 porções", "1,85 kg", "40 un."
export function qtd(q: number | null | undefined, controle: Controle | undefined): string {
  if (q == null) return "—"
  if (controle === "peso") return peso(q)
  if (controle === "unidade") return `${numero(q)} un.`
  return `${numero(q)} ${Number(q) === 1 ? "porção" : "porções"}`
}

// Rótulo e dica do campo de quantidade
export function campoQtd(controle: Controle): { rotulo: string; dica: string; modo: "numeric" | "decimal" } {
  if (controle === "peso") return { rotulo: "kg", dica: "ex.: 1,85", modo: "decimal" }
  if (controle === "unidade") return { rotulo: "unid.", dica: "0", modo: "numeric" }
  return { rotulo: "porções", dica: "0", modo: "numeric" }
}

// Valor guardado → valor do campo (peso em kg)
export function qtdCampo(q: number | null | undefined, controle: Controle): string {
  if (q == null) return ""
  return controle === "peso" ? kgCampo(q) : String(q)
}


// Receita de massa ou recheio (0051): cortes por receita, com o saldo atual de cada um
export type Preparo = { id: string; nome: string; rendimento_g: number | null; ativo: boolean
  itens: { corte_id: string; nome: string; controle: Controle; gramatura_g: number | null; quantidade: number; saldo: number }[] }

// Transferência entre casas (0052): uma linha por corte e validade
export type StatusTransferencia = "enviada" | "recebida" | "recebida_com_divergencia" | "recusada" | "cancelada"
export type Transferencia = { id: string; numero: number; sentido: "enviada" | "recebida"; outra_casa: string; status: StatusTransferencia
  observacao: string | null; enviado_em: string; enviado_por: string | null
  encerrado_em: string | null; encerrado_por: string | null; observacao_encerramento: string | null
  itens: { id: string; nome: string; controle: Controle; gramatura_g: number | null; quantidade: number; recebida: number | null
    validade: string; corte_destino: string | null }[] }
