import type { Controle } from "../formatos"

// Soma os beneficiamentos e as perdas do período (sem acesso ao banco)

export type Perda = { origem: "saida" | "inventario"; motivo: string; corte_id: string; corte: string; controle: Controle
  quantidade: number; peso_g: number | null; valor: number | null; referencia: string | null }
// valores em R$; null = nada daquela parte tem preço
export type ResumoPerdas = { total: number | null; acougue: number | null; saidas: number | null; faltas: number | null; semCusto: number }

export type Caixa = {
  producao_id: string; numero: number; produzido_em: string; status: string; insumo_id: string | null; proteina: string | null
  fornecedor: string | null; acougueiro: string | null; pecas: number; peso_g: number; cortes_g: number; limpeza_g: number
  aparas_g: number; nao_explicado_g: number; custo_g: number | null
}
export type Soma = {
  nome: string; caixas: number; peso: number; cortes: number; limpeza: number; aparas: number; naoExplicado: number
  valorNaoExplicado: number; valorLimpeza: number; semCusto: number
}

export function somar(nome: string, caixas: Caixa[]): Soma {
  const t: Soma = { nome, caixas: 0, peso: 0, cortes: 0, limpeza: 0, aparas: 0, naoExplicado: 0, valorNaoExplicado: 0, valorLimpeza: 0, semCusto: 0 }
  for (const c of caixas) {
    t.caixas += 1
    t.peso += Number(c.peso_g)
    t.cortes += Number(c.cortes_g)
    t.limpeza += Number(c.limpeza_g)
    t.aparas += Number(c.aparas_g)
    t.naoExplicado += Number(c.nao_explicado_g)
    if (c.custo_g == null) t.semCusto += 1
    else {
      t.valorNaoExplicado += Number(c.nao_explicado_g) * Number(c.custo_g)
      t.valorLimpeza += Number(c.limpeza_g) * Number(c.custo_g)
    }
  }
  return t
}

export function agrupar(caixas: Caixa[], chave: (c: Caixa) => string): Soma[] {
  const grupos = new Map<string, Caixa[]>()
  for (const c of caixas) grupos.set(chave(c), [...(grupos.get(chave(c)) ?? []), c])
  return [...grupos].map(([nome, lista]) => somar(nome, lista)).sort((a, b) => b.peso - a.peso)
}

// Mesmo limite de atenção do relatório do beneficiamento: 5% do peso das peças
export const FORA_DO_NORMAL = 0.05
export function foraDoNormal(c: Caixa): boolean {
  return Number(c.peso_g) > 0 && Math.abs(Number(c.nao_explicado_g)) > FORA_DO_NORMAL * Number(c.peso_g)
}

// O que saiu sem virar venda: sumiu nas peças + saídas registradas + faltou na contagem.
// Sobra (peça ou contagem) não desconta: ela não paga a falta de outra.
export function resumoPerdas(caixas: Caixa[], perdas: Perda[]): ResumoPerdas {
  const t = somar("Total", caixas)
  const saidas = perdas.filter((p) => p.origem === "saida")
  const faltas = perdas.filter((p) => p.origem === "inventario" && Number(p.quantidade) < 0)
  const valor = (l: Perda[]) => (l.length && l.every((p) => p.valor == null) ? null : Math.abs(l.reduce((a, p) => a + Number(p.valor ?? 0), 0)))
  const partes = {
    acougue: t.caixas > 0 && t.semCusto === t.caixas ? null : Math.max(0, t.valorNaoExplicado),
    saidas: valor(saidas), faltas: valor(faltas),
  }
  const lidas = [partes.acougue, partes.saidas, partes.faltas].filter((v): v is number => v != null)
  const semCusto = t.semCusto + [...saidas, ...faltas].filter((p) => p.valor == null).length
  const soma = lidas.reduce((a, v) => a + v, 0)
  return { ...partes, total: soma === 0 && semCusto > 0 ? null : soma, semCusto }
}
