import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { hojeSP } from "@/lib/formato"
import { lerRascunho } from "../../../rascunho"
import { cortesDaCasa } from "../../comum"
import { FluxoBeneficiamento } from "./fluxo-beneficiamento"

export const metadata: Metadata = { title: "Beneficiamento" }

export default async function NovoBeneficiamento({ searchParams }: { searchParams: Promise<{ nova?: string }> }) {
  const s = await exigirFuncao(["acougue"])
  const { nova } = await searchParams
  const supabase = await createClient()
  const [cortes, insumos, rascunho] = await Promise.all([
    cortesDaCasa(s.casa.id),
    supabase.from("insumos").select("id, nome").eq("dimensao", "massa").eq("ativo", true).order("nome").limit(1000),
    nova ? null : lerRascunho(s.casa.id, "beneficiamento"),
  ])
  if (!cortes.length) {
    return <p className="mx-auto max-w-xl text-sm text-muted-foreground">Nenhum corte cadastrado para esta casa. Peça ao administrador ou ao proprietário para cadastrar os cortes.</p>
  }
  return (
    <FluxoBeneficiamento casa={s.casa.id} cortes={cortes} hoje={hojeSP()} rascunho={rascunho}
      insumos={(insumos.data ?? []) as { id: string; nome: string }[]} />
  )
}
