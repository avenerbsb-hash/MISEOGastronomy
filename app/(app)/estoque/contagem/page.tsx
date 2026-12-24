import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirCasa, podeVerCustos } from "@/lib/sessao"
import { dataCurta, dataHora } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { buttonVariants } from "@/components/ui/button"
import { lerRascunho } from "../../rascunho"

export const metadata: Metadata = { title: "Contagem de estoque" }

// Entrada da contagem (em etapas, em /contar) e histórico
export default async function Contagem() {
  const s = await exigirCasa()
  const supabase = await createClient()
  const [pedido, historico, comResponsavel, emissoes, rascunho] = await Promise.all([
    supabase.rpc("pedido_semanal", { p_estab: s.casa.id }),
    supabase.from("contagens_estoque").select("id, data, observacao, criado_em, contagem_itens(count)")
      .eq("estabelecimento_id", s.casa.id).order("data", { ascending: false }).order("criado_em", { ascending: false }).limit(10),
    // com responsável e hora (0023); sem a migração, só data e itens
    supabase.rpc("ultimas_contagens", { p_estab: s.casa.id, p_limite: 10 }),
    // pedido emitido (0027); sem a migração, sem a situação
    supabase.from("contagens_estoque").select("id, pedido_emitido_em").eq("estabelecimento_id", s.casa.id)
      .order("data", { ascending: false }).order("criado_em", { ascending: false }).limit(10),
    lerRascunho(s.casa.id, "contagem_estoque"),
  ])
  const emitidoEm = emissoes.error ? null : new Map(((emissoes.data ?? []) as { id: string; pedido_emitido_em: string | null }[]).map((e) => [e.id, e.pedido_emitido_em]))
  if (pedido.error) throw new Error("Não foi possível abrir o estoque.")
  const linhas = (pedido.data ?? []) as { insumo_id: string }[]
  if (!linhas.length) {
    return (
      <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
        Nenhum item controlado nesta casa.{podeVerCustos(s) ? <> <Link href="/estoque/itens" className="underline">Cadastre os itens</Link> para contar.</> : null}
      </p>
    )
  }
  type Hist = { id: string; data: string; feita_em: string | null; responsavel: string | null; observacao: string | null; itens: number }
  const contagens: Hist[] = !comResponsavel.error
    ? ((comResponsavel.data ?? []) as { contagem_id: string; data: string; feita_em: string; responsavel: string; observacao: string | null; itens: number }[])
        .map((c) => ({ id: c.contagem_id, data: c.data, feita_em: c.feita_em, responsavel: c.responsavel, observacao: c.observacao, itens: c.itens }))
    : ((historico.data ?? []) as unknown as { id: string; data: string; observacao: string | null; contagem_itens: { count: number }[] }[])
        .map((c) => ({ id: c.id, data: c.data, feita_em: null, responsavel: null, observacao: c.observacao, itens: c.contagem_itens?.[0]?.count ?? 0 }))

  return (
    <div className="grid gap-4">
      <div className="grid gap-3 rounded-xl border p-4">
        <p className="text-sm text-muted-foreground">
          Uma tela por vez: primeiro o depósito, depois o bar. O app guarda o que você já contou, então dá para sair e continuar depois.
        </p>
        <div className="flex flex-wrap gap-2">
          <Link href="/estoque/contagem/contar" className={buttonVariants({ className: "h-14 flex-1 px-5 text-base sm:flex-none" })}>
            {rascunho ? "Continuar contagem" : "Contar agora"}
          </Link>
          {rascunho ? <Link href="/estoque/contagem/contar?nova=1" className={buttonVariants({ variant: "outline", className: "h-14 px-4" })}>Começar do zero</Link> : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {linhas.length} itens{rascunho ? ` · parada em ${dataHora(rascunho.atualizado_em).replace(", ", " às ")}` : ""}
        </p>
      </div>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Contagens anteriores</h2>
        {contagens.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma contagem ainda.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {contagens.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span>
                  {c.feita_em ? dataHora(c.feita_em).replace(", ", " às ") : dataCurta(c.data)}
                  {c.responsavel ? <> · <b>{c.responsavel}</b></> : null}
                  {c.observacao ? <span className="text-muted-foreground"> · {c.observacao}</span> : null}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {c.itens} itens contados
                  {emitidoEm && emitidoEm.has(c.id) ? (
                    <span className={cn("rounded-full px-2 py-0.5 font-semibold", emitidoEm.get(c.id) ? "bg-queda-fundo text-queda" : "bg-aviso-fundo text-aviso")}>
                      {emitidoEm.get(c.id) ? "pedido emitido" : "pedido pendente"}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
