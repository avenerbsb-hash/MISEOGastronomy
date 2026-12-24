import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirProducao, podeVerCustos } from "@/lib/sessao"
import { Abas } from "@/components/abas"
import { buttonVariants } from "@/components/ui/button"
import { FileDown, MoreHorizontal } from "lucide-react"
import { EsconderFicha, ExcluirFicha, FichaEscondida, FichaExcluida } from "@/components/excluir-ficha"
import { esconderFicha, excluirFicha, mostrarFicha, restaurarFicha } from "../actions"
import { fichasOcultas } from "../dados"
import { visivelNaCasa } from "@/lib/dados"

export default async function LayoutFicha({
  children, params,
}: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const s = await exigirProducao()
  const { id } = await params
  const supabase = await createClient()
  const { data: r } = await supabase.from("receitas").select("codigo, nome, tipo, ativo, estabelecimento_id").eq("id", id).maybeSingle()
  if (!r || r.tipo !== "final" || !visivelNaCasa(r.estabelecimento_id, s.casa.id)) notFound()

  const escondida = r.ativo && (await fichasOcultas(s.casa.id)).has(id)

  const custos = podeVerCustos(s)
  // Gestão (custo, preço, CMV e composição) e Preparo (ingredientes e etapas, sem R$)
  const abas = custos
    ? [
        { href: `/fichas/${id}`, rotulo: "Gestão" },
        { href: `/fichas/${id}/preparo`, rotulo: "Preparo" },
        { href: `/fichas/${id}/preco`, rotulo: "Preço de venda" },
        ...(ehGestor(s) ? [{ href: `/fichas/${id}/versoes`, rotulo: "Versões" }] : []),
      ]
    : [{ href: `/fichas/${id}`, rotulo: "Preparo" }]

  return (
    <div>
      <div className="mb-2 text-sm print:hidden"><Link href="/fichas" className="text-muted-foreground hover:underline">← Fichas técnicas</Link></div>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2 print:hidden">
        <div>
          <h1 className="text-xl font-semibold">{r.nome}</h1>
          <p className="text-sm text-muted-foreground">{r.codigo}</p>
        </div>
        <div className="flex items-start gap-2">
          <Link href={`/fichas/${id}/pdf`} className={buttonVariants({ variant: "outline", className: "h-11 px-4" })}>
            <FileDown className="size-4" aria-hidden /> PDF
          </Link>
          {ehGestor(s) ? (
            <>
              <Link href={`/fichas/${id}/editar`} className={buttonVariants({ className: "h-11 px-4" })}>Editar ficha</Link>
              {r.ativo && (s.admin || !escondida) ? (
                <details className="relative">
                  <summary className="flex min-h-11 min-w-11 cursor-pointer list-none items-center justify-center rounded-lg border hover:bg-muted" aria-label="Mais ações">
                    <MoreHorizontal className="size-5" aria-hidden />
                  </summary>
                  <div className="absolute right-0 z-20 mt-1 w-72 rounded-lg border bg-background p-2 shadow-lg">
                    <div className="grid justify-items-start gap-2">
                      {escondida ? null : <EsconderFicha acao={esconderFicha.bind(null, id)} casa={s.casa.nome} />}
                      {s.admin ? <ExcluirFicha acao={excluirFicha.bind(null, id)} nome={r.nome} /> : null}
                    </div>
                  </div>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      {r.ativo ? null : <div className="print:hidden"><FichaExcluida acao={restaurarFicha.bind(null, id)} podeRestaurar={s.admin} /></div>}
      {escondida ? <div className="print:hidden"><FichaEscondida acao={mostrarFicha.bind(null, id)} casa={s.casa.nome} podeMostrar={ehGestor(s)} /></div> : null}
      <Abas itens={abas} />
      {children}
    </div>
  )
}
