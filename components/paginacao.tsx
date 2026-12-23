import Link from "next/link"
import { numero } from "@/lib/formato"

// Página pedida na URL, dentro do que existe (1 = primeira)
export function paginaValida(pedida: string | undefined, total: number, porPagina: number): number {
  const n = /^\d{1,6}$/.test(pedida ?? "") ? Number(pedida) : 1
  return Math.min(Math.max(1, n), Math.max(1, Math.ceil(total / porPagina)))
}

export function Paginacao({ pagina, total, porPagina, href }: { pagina: number; total: number; porPagina: number; href: (pagina: number) => string }) {
  if (total <= porPagina) return null
  const ultima = Math.ceil(total / porPagina)
  const classe = "inline-flex min-h-11 items-center rounded-lg border px-4 text-sm"
  return (
    <nav aria-label="Páginas" className="flex flex-wrap items-center justify-between gap-2">
      {pagina > 1 ? <Link href={href(pagina - 1)} className={`${classe} hover:bg-muted`}>← Anterior</Link> : <span aria-hidden className={`${classe} opacity-40`}>← Anterior</span>}
      <span className="text-sm tabular-nums text-muted-foreground">
        {numero((pagina - 1) * porPagina + 1)} a {numero(Math.min(total, pagina * porPagina))} de {numero(total)}
      </span>
      {pagina < ultima ? <Link href={href(pagina + 1)} className={`${classe} hover:bg-muted`}>Próxima →</Link> : <span aria-hidden className={`${classe} opacity-40`}>Próxima →</span>}
    </nav>
  )
}
