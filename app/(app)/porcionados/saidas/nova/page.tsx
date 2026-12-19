import type { Metadata } from "next"
import { exigirFuncao } from "@/lib/sessao"
import { cortesDaCasa } from "../../comum"
import { FluxoSaida } from "./fluxo-saida"

export const metadata: Metadata = { title: "Registrar saída" }

export default async function NovaSaida() {
  const s = await exigirFuncao(["cozinha", "nutricao"])
  const cortes = await cortesDaCasa(s.casa.id)
  return <FluxoSaida cortes={cortes} />
}
