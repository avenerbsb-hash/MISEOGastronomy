"use server"

import { createClient } from "@/lib/supabase/server"

// Salva o rascunho de um fluxo em etapas (só a própria pessoa vê). Devolve a mensagem de erro, se houver.
export async function salvarRascunho(casa: string, tipo: string, chave: string, dados: Record<string, string>, etapa: number): Promise<string | null> {
  const supabase = await createClient()
  const { error } = await supabase.rpc("salvar_rascunho", { p_estab: casa, p_tipo: tipo, p_chave: chave, p_dados: dados, p_etapa: etapa })
  return error ? "Não foi possível salvar o rascunho." : null
}

export async function apagarRascunho(casa: string, tipo: string, chave = ""): Promise<void> {
  const supabase = await createClient()
  await supabase.rpc("apagar_rascunho", { p_estab: casa, p_tipo: tipo, p_chave: chave })
}

// Rascunho salvo (dados e etapa) para continuar o fluxo
export async function lerRascunho(casa: string, tipo: string, chave = ""): Promise<{ dados: Record<string, string>; etapa: number; atualizado_em: string } | null> {
  const supabase = await createClient()
  const { data } = await supabase.from("rascunhos").select("dados, etapa, atualizado_em")
    .eq("estabelecimento_id", casa).eq("tipo", tipo).eq("chave", chave).maybeSingle()
  return (data as { dados: Record<string, string>; etapa: number; atualizado_em: string } | null) ?? null
}
