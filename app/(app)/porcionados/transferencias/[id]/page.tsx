import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Entrada } from "@/components/campos"
import { devolverTransferencia } from "../../actions"
import { cortesDaCasa, type Transferencia } from "../../comum"
import { FluxoRecebimento } from "./fluxo-recebimento"

export const metadata: Metadata = { title: "Receber transferência" }

export default async function ReceberTransferencia({ params }: { params: Promise<{ id: string }> }) {
  const s = await exigirFuncao(["nutricao"])
  const { id } = await params
  const supabase = await createClient()
  const [lista, cortes] = await Promise.all([
    supabase.rpc("transferencias_porcoes_lista", { p_estab: s.casa.id, p_dias: 30 }), cortesDaCasa(s.casa.id),
  ])
  const t = ((lista.data ?? []) as Transferencia[]).find((x) => x.id === id)
  if (!t || t.sentido !== "recebida" || t.status !== "enviada") redirect("/porcionados/transferencias")
  return (
    <div className="grid gap-6">
      <FluxoRecebimento t={t} cortes={cortes} />
      <details className="mx-auto w-full max-w-xl text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:underline">Recusar tudo (volta para {t.outra_casa})</summary>
        <FormAcao acao={devolverTransferencia.bind(null, t.id, "recusar")} className="mt-2 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <Entrada name="motivo" required minLength={3} maxLength={500} placeholder="Motivo da recusa" aria-label="Motivo da recusa" className="h-11" />
          <BotaoEnviar variant="destructive" className="h-11 px-3" enviando="Recusando…">Recusar</BotaoEnviar>
        </FormAcao>
      </details>
    </div>
  )
}
