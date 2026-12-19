import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, podeVerCustos, temFuncao } from "@/lib/sessao"
import { Central } from "./central"

export const metadata: Metadata = { title: "Proteínas" }

export default async function CentralProteinas() {
  const s = await exigirFuncao(["acougue", "nutricao", "cozinha", "inventario"], true)
  const supabase = await createClient()
  const [aguardando, devolvidas] = await Promise.all([
    temFuncao(s, "nutricao") || podeVerCustos(s)
      ? supabase.from("producoes_porcionados").select("id", { count: "exact", head: true }).eq("estabelecimento_id", s.casa.id).eq("status", "aguardando")
      : null,
    temFuncao(s, "acougue")
      ? supabase.from("producoes_porcionados").select("id", { count: "exact", head: true })
          .eq("estabelecimento_id", s.casa.id).eq("status", "reconferencia").eq("produzido_por", s.userId)
      : null,
  ])
  return <Central s={s} nAguardando={aguardando?.count ?? 0} nDevolvidas={devolvidas?.count ?? 0} />
}
