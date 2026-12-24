import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { FluxoEnvio, type Disponivel } from "./fluxo-envio"

export const metadata: Metadata = { title: "Enviar para outra casa" }

export default async function NovaTransferencia() {
  const s = await exigirFuncao(["nutricao"])
  const supabase = await createClient()
  const [casas, estoque] = await Promise.all([
    supabase.rpc("casas_para_transferencia", { p_estab: s.casa.id }), supabase.rpc("estoque_porcoes", { p_estab: s.casa.id }),
  ])
  if (casas.error || estoque.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const disponiveis = ((estoque.data ?? []) as Disponivel[]).filter((c) => Number(c.quantidade) > 0)
  if (!disponiveis.length) {
    return (
      <div className="mx-auto grid w-full max-w-xl gap-3">
        <h1 className="text-xl font-semibold">Enviar para outra casa</h1>
        <p className="text-sm text-muted-foreground">Não há porções em estoque nesta casa para enviar.</p>
        <Link href="/porcionados/transferencias" className="text-sm font-medium underline underline-offset-4">Voltar</Link>
      </div>
    )
  }
  return <FluxoEnvio casas={(casas.data ?? []) as { id: string; nome: string }[]} cortes={disponiveis} />
}
