import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { exigirRecebimento } from "@/lib/sessao"
import { hojeSP } from "@/lib/formato"
import { lerRascunho } from "../../rascunho"
import { FluxoRecebimento } from "./fluxo-recebimento"

export const metadata: Metadata = { title: "Novo recebimento" }

export default async function NovoRecebimento({ searchParams }: { searchParams: Promise<{ nova?: string }> }) {
  const s = await exigirRecebimento()
  const { nova } = await searchParams
  const supabase = await createClient()
  const [insumos, rascunho] = await Promise.all([
    supabase.from("insumos").select("id, nome").eq("dimensao", "massa").eq("ativo", true).order("nome").limit(1000),
    nova ? null : lerRascunho(s.casa.id, "recebimento"),
  ])
  return (
    <FluxoRecebimento casa={s.casa.id} hoje={hojeSP()} rascunho={rascunho}
      insumos={(insumos.data ?? []) as { id: string; nome: string }[]} />
  )
}
