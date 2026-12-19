import type { Metadata } from "next"
import { exigirFuncao } from "@/lib/sessao"
import { hojeSP } from "@/lib/formato"
import { lerRascunho } from "../../../rascunho"
import { cortesDaCasa } from "../../comum"
import { listarProteinas } from "@/lib/proteinas"
import { FluxoBeneficiamento } from "./fluxo-beneficiamento"

export const metadata: Metadata = { title: "Beneficiamento" }

export default async function NovoBeneficiamento({ searchParams }: { searchParams: Promise<{ nova?: string }> }) {
  const s = await exigirFuncao(["acougue"])
  const { nova } = await searchParams
  const [cortes, insumos, rascunho] = await Promise.all([
    cortesDaCasa(s.casa.id),
    listarProteinas(),
    nova ? null : lerRascunho(s.casa.id, "beneficiamento"),
  ])
  if (!cortes.length) {
    return <p className="mx-auto max-w-xl text-sm text-muted-foreground">Nenhum corte cadastrado para esta casa. Peça ao administrador ou ao proprietário para cadastrar os cortes.</p>
  }
  return (
    <FluxoBeneficiamento casa={s.casa.id} cortes={cortes} hoje={hojeSP()} rascunho={rascunho}
      insumos={insumos} />
  )
}
