import type { Metadata } from "next"
import { exigirRecebimento } from "@/lib/sessao"
import { hojeSP } from "@/lib/formato"
import { lerRascunho } from "../../rascunho"
import { listarProteinas } from "@/lib/proteinas"
import { FluxoRecebimento } from "./fluxo-recebimento"

export const metadata: Metadata = { title: "Novo recebimento" }

export default async function NovoRecebimento({ searchParams }: { searchParams: Promise<{ nova?: string }> }) {
  const s = await exigirRecebimento()
  const { nova } = await searchParams
  const [insumos, rascunho] = await Promise.all([
    listarProteinas(),
    nova ? null : lerRascunho(s.casa.id, "recebimento"),
  ])
  return (
    <FluxoRecebimento casa={s.casa.id} hoje={hojeSP()} rascunho={rascunho}
      insumos={insumos} />
  )
}
