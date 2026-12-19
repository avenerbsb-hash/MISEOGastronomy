import Link from "next/link"
import { ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"

// Botão grande de tela inicial (uma ação por cartão), com contador opcional
export function AcaoGrande({ href, rotulo, descricao, contador, tom = "padrao", icone }: {
  href: string
  rotulo: string
  descricao?: string
  contador?: number
  tom?: "principal" | "padrao" | "alerta"
  icone?: React.ReactNode
}) {
  return (
    <Link href={href}
      className={cn("flex min-h-16 items-center gap-3 rounded-2xl border px-4 py-3 transition-colors active:scale-[0.99]",
        tom === "principal" && "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
        tom === "padrao" && "bg-background hover:bg-muted",
        tom === "alerta" && "border-alta/40 bg-alta-fundo text-alta hover:bg-alta-fundo/80")}>
      {icone ? <span className="shrink-0 [&_svg]:size-6">{icone}</span> : null}
      <span className="grid min-w-0 flex-1">
        <span className="text-base font-semibold leading-tight">{rotulo}</span>
        {descricao ? <span className={cn("text-xs", tom === "principal" ? "text-primary-foreground/80" : "text-muted-foreground")}>{descricao}</span> : null}
      </span>
      {contador ? (
        <span className={cn("rounded-full px-2.5 py-0.5 text-sm font-bold tabular-nums",
          tom === "principal" ? "bg-primary-foreground text-primary" : "bg-alta text-white")}>{contador}</span>
      ) : null}
      <ChevronRight className="size-5 shrink-0 opacity-60" />
    </Link>
  )
}

export function GrupoAcoes({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid gap-2", className)}>{children}</div>
}
