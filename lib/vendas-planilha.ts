// Leitura da planilha de vendas por produto exportada do GMR (XLSX).
// Formatos aceitos (pelo cabeçalho, sem depender da ordem das colunas):
//  • "produto_por_dia": Data | Loja | Cod Prod | Produto | Tipo Produto | Modo Venda | Quantidade | Vendas | Serviço | Sem Serviço
//  • "produto_detalhado": Ano | Mes Nome | Cod Prod | Produto | … (um mês inteiro por linha)
//  • tela Produtos do GMR: Produto | Loja | Grupo | Modalidade | Preço médio | Vendas (R$) | Qtd. Vendida
//    (sem data: o período vem do formulário)
// Aqui só se lê e organiza; nenhum custo é calculado (isso é no banco).
import JSZip from "jszip"

export type LinhaVenda = {
  data_inicio: string
  data_fim: string
  codigo: string | null
  produto: string
  tipo: string | null
  modo: string | null
  quantidade: number
  valor: number
  valor_sem_servico: number
  loja: string | null
}

export type Leitura = { linhas: LinhaVenda[]; lojas: string[]; formato: "dia" | "mes" | "periodo" }

const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]

export const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "")
const norm = (s: unknown) => semAcento(String(s ?? "")).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

const xmlTexto = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&")

function colunaIndice(ref: string): number {
  let n = 0
  for (const c of ref) n = n * 26 + (c.charCodeAt(0) - 64)
  return n - 1
}

// Lê a primeira aba como matriz de células (texto ou número)
async function lerAba(arquivo: ArrayBuffer): Promise<(string | number | null)[][]> {
  const zip = await JSZip.loadAsync(arquivo)
  const shared: string[] = []
  const ss = zip.file("xl/sharedStrings.xml")
  if (ss) {
    for (const m of (await ss.async("string")).matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(xmlTexto([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")))
    }
  }
  const abas = Object.keys(zip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]))
  if (!abas.length) throw new Error("A planilha não tem nenhuma aba.")
  const xml = await zip.file(abas[0])!.async("string")
  const linhas: (string | number | null)[][] = []
  for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const linha: (string | number | null)[] = []
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1]
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1]
      const tipo = /\bt="(\w+)"/.exec(attrs)?.[1]
      const corpo = c[2] ?? ""
      const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1]
      let valor: string | number | null = null
      if (tipo === "s" && v != null) valor = shared[Number(v)] ?? null
      else if (tipo === "inlineStr") valor = xmlTexto([...corpo.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""))
      else if (tipo === "str" && v != null) valor = xmlTexto(v)
      else if (v != null) valor = Number.isFinite(Number(v)) ? Number(v) : xmlTexto(v)
      linha[ref ? colunaIndice(ref) : linha.length] = valor
    }
    linhas.push(linha)
  }
  return linhas
}

// número da planilha ou texto "1.234,56" / "R$ 1.234,56"
function numeroBR(v: unknown): number | null {
  if (v == null || v === "") return null
  if (typeof v === "number") return v
  let s = String(v).replace(/R\$|\s/g, "")
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".")
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

// data serial do Excel (46340) ou "dd/mm/aaaa" ou "aaaa-mm-dd" → "aaaa-mm-dd"
function dataISO(v: unknown): string | null {
  if (v == null || v === "") return null
  if (typeof v === "number") {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000)
    return d.toISOString().slice(0, 10)
  }
  const s = String(v).trim()
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

const ultimoDia = (ano: number, mes: number) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10)

// Acha a coluna pelo nome (primeira que bater)
function achar(cab: string[], ...nomes: string[]): number {
  for (const n of nomes) {
    const i = cab.findIndex((c) => c === n)
    if (i >= 0) return i
  }
  for (const n of nomes) {
    const i = cab.findIndex((c) => c.startsWith(n))
    if (i >= 0) return i
  }
  return -1
}

export async function lerPlanilhaVendas(arquivo: ArrayBuffer, periodo?: { inicio: string; fim: string }): Promise<Leitura> {
  const matriz = await lerAba(arquivo)
  // cabeçalho = primeira linha que tem "produto" e alguma coluna de quantidade
  const iCab = matriz.findIndex((l) => {
    const c = l.map(norm)
    return c.includes("produto") && c.some((x) => x.startsWith("quantidade") || x.startsWith("qtd"))
  })
  if (iCab < 0) throw new Error("Não achei o cabeçalho da planilha (colunas Produto e Quantidade). Use o relatório de vendas por produto do GMR.")
  const cab = Array.from(matriz[iCab], (c) => norm(c))
  const col = {
    data: achar(cab, "data"),
    ano: achar(cab, "ano"),
    mes: achar(cab, "mes nome", "mes"),
    loja: achar(cab, "loja"),
    codigo: achar(cab, "cod prod", "codigo", "cod"),
    produto: achar(cab, "produto"),
    tipo: achar(cab, "tipo produto", "grupo", "tipo"),
    modo: achar(cab, "modo venda", "modalidade", "tipo de venda"),
    qtd: achar(cab, "quantidade", "qtd vendida", "qtd"),
    valor: achar(cab, "vendas r", "vendas", "valor", "total"),
    semServico: achar(cab, "sem servico"),
  }
  if (col.qtd < 0 || col.valor < 0) throw new Error("A planilha precisa das colunas de quantidade e de vendas (R$).")
  const formato: Leitura["formato"] = col.data >= 0 ? "dia" : col.ano >= 0 && col.mes >= 0 ? "mes" : "periodo"
  if (formato === "periodo" && !periodo) throw new Error("Esta planilha não tem data. Informe o período (de / até) que ela cobre.")

  const linhas: LinhaVenda[] = []
  const lojas = new Set<string>()
  for (const l of matriz.slice(iCab + 1)) {
    const produto = String(l[col.produto] ?? "").trim()
    const quantidade = numeroBR(l[col.qtd])
    const valor = numeroBR(l[col.valor])
    if (!produto || quantidade == null || valor == null) continue
    if (/^total/i.test(semAcento(produto))) continue
    let inicio: string | null = null
    let fim: string | null = null
    if (formato === "dia") {
      inicio = fim = dataISO(l[col.data])
    } else if (formato === "mes") {
      const ano = numeroBR(l[col.ano])
      const nm = norm(l[col.mes])
      const mes = /^\d+$/.test(nm) ? Number(nm) : MESES.indexOf(nm) + 1
      if (ano && mes >= 1 && mes <= 12) {
        inicio = `${ano}-${String(mes).padStart(2, "0")}-01`
        fim = ultimoDia(ano, mes)
      }
    } else {
      inicio = periodo!.inicio
      fim = periodo!.fim
    }
    if (!inicio || !fim) throw new Error(`Não entendi a data da linha do produto "${produto}".`)
    const loja = col.loja >= 0 ? String(l[col.loja] ?? "").trim() || null : null
    if (loja) lojas.add(loja)
    const semServico = col.semServico >= 0 ? numeroBR(l[col.semServico]) : null
    const cod = col.codigo >= 0 && l[col.codigo] != null ? String(l[col.codigo]).trim() : ""
    linhas.push({
      data_inicio: inicio, data_fim: fim, codigo: cod || null, produto,
      tipo: col.tipo >= 0 ? String(l[col.tipo] ?? "").trim() || null : null,
      modo: col.modo >= 0 ? String(l[col.modo] ?? "").trim() || null : null,
      quantidade, valor, valor_sem_servico: semServico ?? valor, loja,
    })
  }
  if (!linhas.length) throw new Error("Não achei nenhuma linha de venda na planilha.")
  return { linhas, lojas: [...lojas].sort(), formato }
}

// Loja do GIBAR de uma casa: pelo código guardado; sem código, pelo nome, e só se uma única loja
// combina com a casa e essa loja não combina com nenhuma outra casa
export function lojaDaCasa<L extends { id: string; nome: string }>(
  casa: { id: string; nome: string; loja_gibar?: string | null }, lojas: L[], casas: { id: string; nome: string; loja_gibar?: string | null }[],
): { loja?: L; erro?: string } {
  if (casa.loja_gibar) {
    const loja = lojas.find((l) => l.id === casa.loja_gibar)
    return loja ? { loja } : { erro: `A loja ${casa.loja_gibar} não apareceu no GIBAR. Confira o código em Dados da casa.` }
  }
  const livres = lojas.filter((l) => !casas.some((c) => c.loja_gibar === l.id))
  const parecidas = livres.filter((l) => lojaEhDaCasa(l.nome, casa.nome))
  if (!parecidas.length) return {}
  const outras = casas.filter((c) => c.id !== casa.id && !c.loja_gibar && lojaEhDaCasa(parecidas[0].nome, c.nome))
  if (parecidas.length > 1 || outras.length) {
    return { erro: `Não sei qual loja do GIBAR é esta casa (${parecidas.map((l) => `${l.nome}: ${l.id}`).join(", ")}). Grave o código em Dados da casa.` }
  }
  return { loja: parecidas[0] }
}

// Lojas da planilha que são a casa escolhida: "MERCEARIA" ↔ "Mercearia Original", "ALMA BOUTIQUE" ↔ "Alma"
export function lojaEhDaCasa(loja: string, casa: string): boolean {
  const ignorar = new Set(["bar", "restaurante", "e", "de", "do", "da", "the"])
  const palavras = (s: string) => norm(s).split(" ").filter((p) => p.length > 1 && !ignorar.has(p))
  const a = palavras(loja)
  const b = palavras(casa)
  if (!a.length || !b.length) return false
  return a[0] === b[0] || norm(casa).includes(norm(loja)) || norm(loja).includes(norm(casa))
}
