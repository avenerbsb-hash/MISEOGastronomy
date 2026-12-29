import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirRecebimento } from "@/lib/sessao"
import { listarProteinas } from "@/lib/proteinas"
import { FormMovimento } from "./form-movimento"

export const metadata: Metadata = { title: "Saída ou contagem de carne" }

// Estoque: uma tela só — produto, quilos e, na saída, o motivo
export default async function Movimento({ searchParams }: { searchParams: Promise<{ tipo?: string }> }) {
  const s = await exigirRecebimento()
  const contagem = (await searchParams).tipo === "contagem"
  const supabase = await createClient()
  const [produtos, saldos] = await Promise.all([listarProteinas(), supabase.rpc("saldo_proteinas", { p_estab: s.casa.id })])
  return (
    <div className="mx-auto grid w-full max-w-xl gap-4">
      <div>
        <Link href="/recebimento" className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:underline">← Carnes em quilos</Link>
        <h1 className="text-xl font-semibold">{contagem ? "Contar um produto" : "Registrar saída"}</h1>
        <p className="text-sm text-muted-foreground">{contagem ? "Pese tudo o que há deste produto. O saldo passa a ser esse peso." : "Carne que saiu do estoque sem passar pelo açougue."}</p>
      </div>
      <FormMovimento key={contagem ? "contagem" : "saida"} contagem={contagem} produtos={produtos} saldos={(saldos.data ?? []) as { insumo_id: string; saldo_g: number }[]} />
    </div>
  )
}
