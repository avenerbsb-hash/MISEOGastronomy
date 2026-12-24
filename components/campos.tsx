import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

// Campos de formulário simples e grandes o bastante para uso no celular
export const classeCampo =
  "h-10 w-full rounded-lg border border-input bg-transparent px-3 text-base md:text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"

// Tocar no rótulo abre o campo. "para": id do campo, quando o conteúdo tem botões dentro (busca de insumo):
// nesse caso o rótulo não pode envolver o conteúdo, senão o toque aciona o primeiro botão.
export function Campo({
  rotulo, dica, children, className, para,
}: { rotulo: string; dica?: string; children: React.ReactNode; className?: string; para?: string }) {
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      {para ? <><Label htmlFor={para} className="text-sm">{rotulo}</Label>{children}</> : (
        <label className="grid gap-1.5">
          <span className="text-sm font-medium leading-none">{rotulo}</span>
          {children}
        </label>
      )}
      {dica && <p className="text-xs text-muted-foreground">{dica}</p>}
    </div>
  )
}

export function Selecao({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(classeCampo, "pr-8", className)} {...props} />
}

export function Entrada({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(classeCampo, className)} {...props} />
}

export function AreaTexto({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea className={cn(classeCampo, "h-auto min-h-24 py-2", className)} {...props} />
}
