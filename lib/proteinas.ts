import { createClient } from "@/lib/supabase/server"

// Proteínas (insumos em categoria de carne: Bovino, Suíno, Aves, Pescados…) para recebimento e beneficiamento (0043).
// Sem a migração 0043, cai na lista antiga (todos os insumos em peso).
export async function listarProteinas(): Promise<{ id: string; nome: string }[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("proteinas")
  if (!error) return (data ?? []) as { id: string; nome: string }[]
  const antiga = await supabase.from("insumos").select("id, nome").eq("dimensao", "massa").eq("ativo", true).order("nome").limit(1000)
  return (antiga.data ?? []) as { id: string; nome: string }[]
}
