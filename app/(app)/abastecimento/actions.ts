"use server"
import { obterSessao } from "@/lib/sessao"
import { createClient } from "@/lib/supabase/server"

export async function operar(casa: string, setor: string, acao: string, dados: Record<string, unknown> = {}) {
  const s = await obterSessao()
  if (!s.casa || s.casa.id !== casa) return { erro: "A casa mudou. Recarregue a página." }
  const db = await createClient()
  const { data, error } = await db.rpc("abastecer", { p_casa: casa, p_setor: setor, acao, dados })
  if (error) return { erro: error.code === "P0001" ? error.message : error.code === "PGRST202" ? "A migração 0045 ainda não foi aplicada." : "Não foi possível concluir. Confira os valores e atualize a página." }
  return { data }
}
