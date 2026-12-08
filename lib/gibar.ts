// Cliente da API do GIBAR (só no servidor). O e-mail e a senha vêm das variáveis
// GIBAR_EMAIL e GIBAR_SENHA da Vercel; nunca vão para o navegador nem para o código.
import "server-only"

const API = process.env.GIBAR_API_URL || "https://api.gibar.com.br/api"
const TEMPO_LIMITE = 30_000

export type LojaGibar = { id: string; nome: string; ativa?: boolean }

// Linha "por dia e loja" da aba Produtos do Analytics do GIBAR
type LinhaGibar = {
  data: string; codigoProduto: string | null; produto: string; tipoProduto: string | null; modoVenda: string | null
  quantidade: number; vendas: number; semServico: number; lojaNome?: string
}

export type LinhaVenda = {
  data_inicio: string; codigo: string | null; produto: string; tipo: string | null; modo: string | null
  quantidade: number; valor: number; valor_sem_servico: number
}

const MODO: Record<string, string> = { mesa: "Salão", entrega: "Entrega", ficha: "Ficha", balcao: "Balcão" }

async function chamar<T>(caminho: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, ...resto } = init
  const r = await fetch(`${API}${caminho}`, {
    ...resto,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...resto.headers },
    signal: AbortSignal.timeout(TEMPO_LIMITE),
    cache: "no-store",
  })
  const texto = await r.text()
  let corpo: unknown = null
  try { corpo = texto ? JSON.parse(texto) : null } catch { /* resposta não é JSON */ }
  if (!r.ok) {
    const msg = (corpo as { message?: unknown } | null)?.message
    throw new Error(`GIBAR ${caminho.split("?")[0]} respondeu ${r.status}${msg ? `: ${String(msg)}` : ""}`)
  }
  return corpo as T
}

// Entra no GIBAR e devolve o token de acesso
export async function entrarGibar(email: string, senha: string): Promise<string> {
  const r = await chamar<{ access_token?: string; status?: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, senha }),
  })
  if (r?.status === "2fa_required") {
    throw new Error("O login do GIBAR pede verificação em 2 etapas (2FA). Desligue o 2FA desse usuário ou use outro usuário.")
  }
  if (!r?.access_token) throw new Error("O GIBAR não devolveu o token de acesso no login.")
  return r.access_token
}

export async function lojasGibar(token: string): Promise<LojaGibar[]> {
  const r = await chamar<LojaGibar[]>("/stores", { token })
  return (r ?? []).map((l) => ({ id: l.id, nome: String(l.nome ?? "").trim(), ativa: l.ativa }))
}

// Vendas por produto, por dia, de uma loja no período (datas AAAA-MM-DD)
export async function vendasGibar(token: string, lojaId: string, inicio: string, fim: string): Promise<LinhaVenda[]> {
  const q = new URLSearchParams({ inicio, fim, lojas: lojaId })
  const r = await chamar<{ porDiaELoja?: LinhaGibar[]; totalDeLinhas?: { porDiaELoja?: number } }>(`/analytics/products?${q}`, { token })
  const linhas = r?.porDiaELoja ?? []
  const total = r?.totalDeLinhas?.porDiaELoja
  if (typeof total === "number" && total > linhas.length) {
    throw new Error(`O GIBAR devolveu ${linhas.length} de ${total} linhas (${inicio} a ${fim}). Puxe um período menor.`)
  }
  return linhas
    .filter((l) => l.data && String(l.produto ?? "").trim())
    .map((l) => {
      const modo = String(l.modoVenda ?? "").trim()
      return {
        data_inicio: l.data.slice(0, 10),
        codigo: String(l.codigoProduto ?? "").trim() || null,
        produto: String(l.produto).trim(),
        tipo: String(l.tipoProduto ?? "").trim() || null,
        modo: modo ? MODO[modo.toLowerCase()] ?? modo : null,
        quantidade: Number(l.quantidade) || 0,
        valor: Math.round((Number(l.vendas) || 0) * 100) / 100,
        valor_sem_servico: Math.round((Number(l.semServico ?? l.vendas) || 0) * 100) / 100,
      }
    })
}
