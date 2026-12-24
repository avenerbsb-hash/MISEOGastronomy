import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { dataHora } from "@/lib/formato"
import { cortesDaCasa } from "../../comum"
import { FluxoSaida } from "./fluxo-saida"

export const metadata: Metadata = { title: "Registrar saída" }

export default async function NovaSaida() {
  const s = await exigirFuncao(["nutricao"])
  const supabase = await createClient()
  const [cortes, saidas] = await Promise.all([cortesDaCasa(s.casa.id), supabase.rpc("saidas_porcionados_lista", { p_estab: s.casa.id, p_dias: 1 })])
  // saídas das últimas 2 horas: a tela avisa se a nova for igual (o banco também confere)
  const limite = Date.now() - 2 * 3600 * 1000
  const recentes = ((saidas.data ?? []) as { corte_id: string; quantidade: number; motivo: string; registrado_em: string; registrado_por: string | null; cancelada_em: string | null }[])
    .filter((x) => !x.cancelada_em && new Date(x.registrado_em).getTime() > limite)
    .map((x) => ({ corte: x.corte_id, quantidade: Number(x.quantidade), motivo: x.motivo, quando: dataHora(x.registrado_em), quem: x.registrado_por ?? "outra pessoa" }))
  return <FluxoSaida cortes={cortes} recentes={recentes} />
}
