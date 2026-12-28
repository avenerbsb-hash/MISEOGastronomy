// Compras (bebidas, copos e CEASA): regras de cálculo e textos do pedido.
// Migrado do jf-vinhos — especificação em docs/migracao-compras/compras-logica.md.
// O banco (pedido_compras, itens_da_contagem — migração 0045) faz as mesmas contas;
// aqui elas se repetem para a tela calcular na hora, enquanto a pessoa digita.
//
// Regras:
// • bebidas e copos: pedir = máx(0, mínimo − (estoque + bar)), em unidades de compra.
//   Estoque e bar em branco = NÃO CONTADO (não é zero): não entra no pedido e,
//   numa bebida com mínimo, bloqueia a contagem até ganhar um número.
//   Basta um dos dois: o outro vale 0.
// • CEASA: a quantidade a pedir é digitada direto.
// • Zerado: contado, mínimo > 0 e total 0. Excesso ("confira"): total ≥ 3× o mínimo e
//   pelo menos 4 acima (pode ser erro de digitação, 240 em vez de 24). Só avisa.
// • Contagem com mais de 2 dias (fuso de São Paulo): o pedido sai, com aviso.

import { FUSO, numero } from "./formato"

export type Grupo = "bebidas" | "copos" | "ceasa"

export const GRUPOS: { k: Grupo; nome: string; curto: string; direto: boolean }[] = [
  { k: "bebidas", nome: "Bebidas", curto: "BEBIDAS", direto: false },
  { k: "copos", nome: "Copos e taças", curto: "COPOS E TAÇAS", direto: false },
  { k: "ceasa", nome: "CEASA, mercearia e folhagens", curto: "CEASA / MERCEARIA", direto: true },
]
export const grupoInfo = (g: Grupo) => GRUPOS.find((x) => x.k === g) ?? GRUPOS[0]

/** O que foi digitado para um item (null = em branco) */
export type Valores = { deposito: number | null; bar: number | null; pedir: number | null }

export type Calc = {
  contado: boolean; total: number | null; minimo: number; pedir: number; zerado: boolean; excesso: boolean
}

const n0 = (v: number | null | undefined) => (v == null || Number.isNaN(Number(v)) ? 0 : Number(v))

/** Conta de um item. Mesma regra do pedido_compras() no banco. */
export function calc(grupo: Grupo, minimo: number | null | undefined, v: Valores | null | undefined): Calc {
  const mn = n0(minimo)
  if (grupo === "ceasa") {
    const contado = v?.pedir != null
    return { contado, total: null, minimo: mn, pedir: contado ? n0(v?.pedir) : 0, zerado: false, excesso: false }
  }
  const contado = v != null && (v.deposito != null || v.bar != null)
  if (!contado) return { contado: false, total: null, minimo: mn, pedir: 0, zerado: false, excesso: false }
  const total = n0(v.deposito) + n0(v.bar)
  return {
    contado, total, minimo: mn,
    pedir: Math.max(0, mn - total),
    zerado: mn > 0 && total === 0,
    excesso: mn > 0 && total >= mn * 3 && total - mn >= 4,
  }
}

/** Conversão só informativa: o pedido é sempre em unidades de compra. "2 cx + 3", "menos de 1 cx" ou "" */
export function conversaoCaixa(qtd: number, pack: number | null | undefined, unidade = ""): string {
  const p = Math.round(n0(pack))
  if (p <= 1 || !(qtd > 0)) return ""
  const rot = /^(pac|pct)/i.test(unidade.trim()) ? "pct" : "cx"
  const cx = Math.floor(qtd / p), resto = Math.round((qtd - cx * p) * 1000) / 1000
  if (!cx) return `menos de 1 ${rot}`
  return `${cx} ${rot}${resto ? ` + ${numero(resto)}` : ""}`
}

/** Linha do pedido como o banco devolve (pedido_compras) */
export type LinhaPedido = {
  insumo_id: string; codigo: string | null; insumo: string; grupo: Grupo; categoria: string; ordem: number
  unidade_compra: string; pack: number; uso: string | null; conteudo: number | null; estoque_minimo: number
  contagem_id: string | null; data_contagem: string | null; origem: string | null
  contado: boolean; deposito: number | null; bar: number | null; total: number | null; pedir_direto: number | null
  pedir: number; zerado: boolean; excesso: boolean; preco_unidade: number | null; valor_estimado: number | null
}

/** Só o que tem quantidade a pedir, na ordem do banco (grupo › categoria › ordem › nome) */
export const linhasAPedir = (linhas: LinhaPedido[]) => linhas.filter((l) => Number(l.pedir) > 0)

/** Bebidas ativas com mínimo > 0 ainda em branco: bloqueiam a contagem e o pedido. Copos e CEASA não. */
export function emBranco<T extends { grupo: Grupo; estoque_minimo: number; contado: boolean }>(itens: T[]): T[] {
  return itens.filter((i) => i.grupo === "bebidas" && n0(i.estoque_minimo) > 0 && !i.contado)
}

/** Bebidas contadas com 3× o mínimo ou mais (e 4 acima): só avisa */
export function excessos(linhas: LinhaPedido[]): LinhaPedido[] {
  return linhas.filter((l) => l.grupo === "bebidas" && l.excesso)
}

/** Os 4 indicadores da contagem e do pedido */
export function indicadores(linhas: LinhaPedido[]) {
  let pedir = 0, zerados = 0, valor = 0, comPreco = 0, precificaveis = 0, contados = 0, contaveis = 0, excesso = 0
  for (const l of linhas) {
    const p = Number(l.pedir)
    if (l.grupo === "ceasa") { if (p > 0) pedir++; continue }
    contaveis++
    if (l.contado) contados++
    if (p > 0) {
      pedir++; precificaveis++
      if (l.valor_estimado != null) { valor += Number(l.valor_estimado); comPreco++ }
    }
    if (l.zerado) zerados++
    if (l.excesso) excesso++
  }
  return { pedir, zerados, valor: Math.round(valor * 100) / 100, comPreco, precificaveis, contados, contaveis, excesso }
}

// ------------------------------------------------------------ datas

/** Dias inteiros (calendário de São Paulo) entre a contagem e hoje; null se não há data */
export function diasDesde(iso: string | null | undefined, hoje = new Date()): number | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(+d)) return null
  const dia = (x: Date) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(x))
  return Math.max(0, Math.round((dia(hoje) - dia(d)) / 86_400_000))
}

export const CONTAGEM_VELHA_DIAS = 2

/** "" se a contagem é recente; senão o aviso que vai na tela, no PDF e no WhatsApp */
export function avisoContagemVelha(iso: string | null | undefined, hoje = new Date()): string {
  const n = diasDesde(iso, hoje)
  if (n == null) return "Data da contagem não informada"
  if (n <= CONTAGEM_VELHA_DIAS) return ""
  const d = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit" }).format(new Date(iso!))
  return `Contagem de ${d}, há ${n} dias`
}

/** Origem da contagem para o cabeçalho: a anotação (ex.: Notion) ou "Contagem de dd/mm/aaaa hh:mm" */
export function origemContagem(origem: string | null | undefined, dataIso: string | null | undefined): string {
  if (origem?.trim()) return origem.trim()
  if (!dataIso) return "Data da contagem não informada"
  const d = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(dataIso))
  return `Contagem de ${d.replace(", ", " ")}`
}

// ------------------------------------------------------------ textos

/** Quantidade como aparece no pedido: "10 garrafa (1 cx + 4)" ou, no CEASA, "4 kg" */
export function quantidadeTexto(l: Pick<LinhaPedido, "pedir" | "unidade_compra" | "pack" | "grupo">): string {
  const base = `${numero(Number(l.pedir))} ${l.unidade_compra || ""}`.trim()
  if (l.grupo === "ceasa") return base
  const cv = conversaoCaixa(Number(l.pedir), l.pack, l.unidade_compra)
  return cv ? `${base} (${cv})` : base
}

/** Último trecho da categoria ("Destilados › Gin" → "Gin") */
export const categoriaCurta = (c: string) => c.split(" › ").at(-1) ?? c

/**
 * Mensagem de WhatsApp do pedido (formato do jf-vinhos):
 * *PEDIDO DE COMPRA — CASA* / data / _origem_ / alerta / *GRUPO* / _Categoria_ / • item — qtd
 * melhor: opcional, nome do melhor fornecedor por insumo.
 */
export function textoPedido(p: {
  casa: string; linhas: LinhaPedido[]; origem: string; quando?: Date; alerta?: string
  melhor?: Map<string, string>
}): string {
  const d = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO }).format(p.quando ?? new Date())
  const ls = linhasAPedir(p.linhas)
  let t = `*PEDIDO DE COMPRA — ${p.casa.toUpperCase()}*\n${d}\n_${p.origem}_\n`
  if (p.alerta?.trim()) t += `\n${p.alerta.trim()}\n`
  let ultG: Grupo | null = null, ultC: string | null = null
  for (const l of ls) {
    if (l.grupo !== ultG) { t += `\n*${grupoInfo(l.grupo).curto}*\n`; ultG = l.grupo; ultC = null }
    if (l.categoria !== ultC) { t += `_${categoriaCurta(l.categoria)}_\n`; ultC = l.categoria }
    const m = p.melhor?.get(l.insumo_id)
    t += `• ${l.insumo} — ${quantidadeTexto(l)}${m ? ` (melhor: ${m})` : ""}\n`
  }
  if (!ls.length) t += "\nNada a pedir."
  return t.trim()
}

const csvCel = (c: string | number | null | undefined) => `"${String(c ?? "").replace(/"/g, '""')}"`
const csvNum = (v: number | null | undefined) => (v == null ? "" : (Math.round(Number(v) * 100) / 100).toFixed(2).replace(".", ","))

/** Planilha do pedido: separador ";", vírgula decimal e BOM (abre certo no Excel) */
export function csvPedido(casa: string, linhas: LinhaPedido[]): string {
  const rows: (string | number | null)[][] = [
    ["Casa", "Grupo", "Categoria", "Item", "Código", "Pedido", "Quantidade", "Unidade", "Preço unit. (R$)", "Total estimado (R$)"],
  ]
  for (const l of linhasAPedir(linhas)) {
    rows.push([
      casa, grupoInfo(l.grupo).nome, l.categoria, l.insumo, l.codigo, quantidadeTexto(l),
      String(Number(l.pedir)).replace(".", ","), l.unidade_compra, csvNum(l.preco_unidade), csvNum(l.valor_estimado),
    ])
  }
  return "\uFEFF" + rows.map((r) => r.map(csvCel).join(";")).join("\n")
}
