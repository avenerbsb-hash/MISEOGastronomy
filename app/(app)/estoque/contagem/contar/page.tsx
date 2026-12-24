import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirCasa } from "@/lib/sessao"
import { lerRascunho } from "../../../rascunho"
import { FluxoContagem } from "./fluxo-contagem"

export const metadata: Metadata = { title: "Contagem de estoque" }

export default async function Contar({ searchParams }: { searchParams: Promise<{ nova?: string }> }) {
  const s = await exigirCasa()
  const { nova } = await searchParams
  const supabase = await createClient()
  const [itens, rascunho] = await Promise.all([
    supabase.rpc("pedido_semanal", { p_estab: s.casa.id }),
    nova ? null : lerRascunho(s.casa.id, "contagem_estoque"),
  ])
  if (itens.error) throw new Error("Não foi possível abrir os itens do estoque.")
  const lista = (itens.data ?? []) as { insumo_id: string; insumo: string; grupo: string; unidade_compra: string; atual: number | null }[]
  if (!lista.length) redirect("/estoque/contagem")
  return <FluxoContagem casa={s.casa.id} rascunho={rascunho}
    itens={lista.map((l) => ({ insumo_id: l.insumo_id, nome: l.insumo, categoria: l.grupo, unidade: l.unidade_compra, anterior: l.atual }))} />
}
