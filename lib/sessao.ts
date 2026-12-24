import "server-only"
import { cache } from "react"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"

export type Papel = "admin" | "gestor" | "gerente" | "producao" | "estoquista" | "contagem" | "setor"
// Funções por setor (0037): não hierárquicas, somam-se ao nível. "setor" = só funções, sem nível na casa.
export type Funcao = "acougue" | "nutricao" | "cozinha" | "inventario"
export const FUNCOES: Funcao[] = ["acougue", "nutricao", "cozinha", "inventario"]
export type Casa = { id: string; nome: string; papel: Papel; logo: string | null }
export type Sessao = {
  userId: string
  email: string
  nome: string
  admin: boolean
  casas: Casa[]
  casa: Casa | null        // casa selecionada no topo
  papel: Papel | null      // papel na casa selecionada
  funcoes: Funcao[]        // funções por setor na casa selecionada (administrador: todas)
  trocarSenha: boolean     // senha provisória: pede uma nova antes de abrir o app (0055)
}

export const COOKIE_CASA = "miseo_casa"

// Lê usuário, perfil e acessos uma vez por requisição
export const obterSessao = cache(async (): Promise<Sessao> => {
  const supabase = await createClient()
  // token conferido pela assinatura (sem ida ao servidor de login quando as chaves são assimétricas)
  const { data: auth } = await supabase.auth.getClaims()
  const claims = auth?.claims
  if (!claims?.sub) redirect("/login")
  const user = { id: claims.sub, email: claims.email }

  // banco fora do ar não é "sem acesso": a falha vai para a tela de erro
  const falhou = (e: { message: string } | null) => { if (e) throw new Error(`Não foi possível ler o seu acesso: ${e.message}`) }
  const { data: perfil, error: erroPerfil } = await supabase
    .from("perfis").select("*").eq("user_id", user.id).maybeSingle()

  falhou(erroPerfil)
  const admin = !!(perfil?.admin && perfil?.ativo)
  let casas: Casa[] = []
  if (perfil?.ativo) {
    if (admin) {
      // "*": a logo (0021) vem junto quando a coluna existe
      const { data, error } = await supabase.from("estabelecimentos").select("*").eq("ativo", true).order("nome")
      falhou(error)
      casas = (data ?? []).map((c) => ({ id: c.id as string, nome: c.nome as string, papel: "admin" as const, logo: (c.logo_url as string | null) ?? null }))
    } else {
      const { data, error } = await supabase
        .from("acessos_estabelecimento")
        .select("papel, estabelecimentos(*)")
        .eq("user_id", user.id)
      falhou(error)
      casas = (data ?? [])
        .map((a) => {
          const e = a.estabelecimentos as unknown as { id: string; nome: string; logo_url?: string | null } | null
          return e ? { id: e.id, nome: e.nome, papel: a.papel as Papel, logo: e.logo_url ?? null } : null
        })
        .filter((c): c is Casa => c !== null)
        .sort((x, y) => x.nome.localeCompare(y.nome, "pt-BR"))
    }
  }

  const escolhida = (await cookies()).get(COOKIE_CASA)?.value
  const casa = casas.find((c) => c.id === escolhida) ?? casas[0] ?? null

  // funções por setor na casa (0037); sem a migração, nenhuma
  let funcoes: Funcao[] = []
  if (casa && admin) funcoes = [...FUNCOES]
  else if (casa) {
    const { data, error } = await supabase.from("funcoes_usuario").select("funcao").eq("user_id", user.id).eq("estabelecimento_id", casa.id)
    if (!error) funcoes = (data ?? []).map((f) => f.funcao as Funcao).filter((f) => FUNCOES.includes(f))
  }

  return {
    userId: user.id,
    email: user.email ?? "",
    nome: (perfil?.nome as string | undefined) ?? user.email ?? "",
    admin,
    casas,
    casa,
    papel: casa?.papel ?? null,
    funcoes,
    trocarSenha: perfil?.trocar_senha === true,
  }
})

// Vê valores em R$ (nível 3 Gerência e acima)
export function podeVerCustos(s: Sessao): boolean {
  return s.papel === "admin" || s.papel === "gestor" || s.papel === "gerente"
}

// Acesso completo à casa (nível 4 Proprietário e administrador)
export function ehGestor(s: Sessao): boolean {
  return s.papel === "admin" || s.papel === "gestor"
}

// Nível 3 Gerência e acima: painel de CMV, preço de venda das fichas e estoque mínimo
export async function exigirGerencia(): Promise<Sessao & { casa: Casa }> {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!podeVerCustos(s)) redirect(inicioDoPapel(s))
  return s as Sessao & { casa: Casa }
}

// Áreas completas (insumos, compras, alertas, preparos, início): nível 4 Proprietário e administrador
export async function exigirCustos(): Promise<Sessao & { casa: Casa }> {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!ehGestor(s)) redirect(inicioDoPapel(s))
  return s as Sessao & { casa: Casa }
}

// Tela inicial de cada papel: contagem só conta; estoquista vê o pedido e conta
export function inicioDoPapel(s: Sessao): string {
  if (s.papel === "setor") return s.funcoes.length ? "/porcionados/inicio" : "/sem-acesso"
  if (s.papel === "contagem") return "/estoque/contagem"
  if (s.papel === "estoquista") return "/estoque"
  if (s.papel === "gerente") return "/cmv"
  return ehGestor(s) ? "/inicio" : "/subprodutos"
}

// Fichas e preparos: quem é só do estoque volta para a sua tela
export async function exigirProducao(): Promise<Sessao & { casa: Casa }> {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (s.papel === "contagem" || s.papel === "estoquista" || s.papel === "setor") redirect(inicioDoPapel(s))
  return s as Sessao & { casa: Casa }
}

// Acesso geral da casa (qualquer nível); quem é só de um setor volta para a sua tela
export async function exigirCasa(): Promise<Sessao & { casa: Casa }> {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (s.papel === "setor") redirect(inicioDoPapel(s))
  return s as Sessao & { casa: Casa }
}

// Recebimento de proteínas (0041): estoque (nível 2), gerência e proprietário; sem R$
export function podeReceber(s: Sessao): boolean {
  return podeVerCustos(s) || s.papel === "estoquista"
}
export async function exigirRecebimento(): Promise<Sessao & { casa: Casa }> {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!podeReceber(s)) redirect(inicioDoPapel(s))
  return s as Sessao & { casa: Casa }
}

export function temFuncao(s: Sessao, ...funcoes: Funcao[]): boolean {
  return funcoes.some((f) => s.funcoes.includes(f))
}

// Telas de um setor: entra quem tem uma das funções (com gerencia = true, também nível 3 Gerência e acima)
export async function exigirFuncao(funcoes: Funcao[], gerencia = false): Promise<Sessao & { casa: Casa }> {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!temFuncao(s, ...funcoes) && !(gerencia && podeVerCustos(s))) redirect(inicioDoPapel(s))
  return s as Sessao & { casa: Casa }
}
