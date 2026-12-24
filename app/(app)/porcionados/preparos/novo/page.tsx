import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import type { Preparo } from "../../formatos"
import { FluxoPreparo } from "./fluxo-preparo"

export const metadata: Metadata = { title: "Registrar lote" }

export default async function NovoLote() {
  const s = await exigirFuncao(["nutricao"])
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("preparos_porcionados_lista", { p_estab: s.casa.id, p_so_ativos: true })
  if (error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const preparos = (data ?? []) as Preparo[]
  if (!preparos.length) {
    return (
      <div className="mx-auto grid w-full max-w-xl gap-3">
        <h1 className="text-xl font-semibold">Registrar lote</h1>
        <p className="text-sm text-muted-foreground">Nenhuma receita cadastrada. Cadastre primeiro quanto de cada corte entra em 1 receita.</p>
        <Link href="/porcionados/preparos/receitas" className="text-sm font-medium underline underline-offset-4">Cadastrar receita</Link>
      </div>
    )
  }
  return <FluxoPreparo preparos={preparos} />
}
