"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { obterSessao } from "@/lib/sessao"
import { traduzirErro } from "@/lib/erros"
import type { Estado } from "@/components/form-acao"

// Abre ou encerra a pesquisa de clima (0047); id vazio = todas as casas
export async function definirPesquisa(_: Estado, dados: FormData): Promise<Estado> {
  const s = await obterSessao()
  if (!s.admin) return { erro: "Só o administrador abre ou encerra a pesquisa." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("clima_jf_definir", {
    p_unidade: String(dados.get("id") ?? "") || null, p_aberta: dados.get("abrir") === "1",
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/pesquisa-clima")
  return null
}
