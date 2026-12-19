import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { hojeSP } from "@/lib/formato"
import { lerRascunho } from "../../../rascunho"
import { FluxoInventario, type CorteContagem } from "./fluxo-inventario"

export const metadata: Metadata = { title: "Contagem de porções" }

function diaAntes(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

export default async function ContarInventario({ searchParams }: { searchParams: Promise<{ nova?: string }> }) {
  const s = await exigirFuncao(["inventario"])
  const { nova } = await searchParams
  const supabase = await createClient()
  const [cortes, rascunho] = await Promise.all([
    supabase.rpc("cortes_para_inventario", { p_estab: s.casa.id }),
    nova ? null : lerRascunho(s.casa.id, "inventario"),
  ])
  const lista = (cortes.data ?? []) as CorteContagem[]
  if (cortes.error || !lista.length) {
    return <p className="mx-auto max-w-xl text-sm text-muted-foreground">Nenhum corte para contar nesta casa.</p>
  }
  const hoje = hojeSP()
  const ontem = diaAntes(hoje, 1)
  const hora = Number(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }))
  return <FluxoInventario casa={s.casa.id} cortes={lista} hoje={hoje} ontem={ontem} padrao={hora < 15 ? ontem : hoje} rascunho={rascunho} />
}
