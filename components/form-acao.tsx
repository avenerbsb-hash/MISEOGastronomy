"use client"

import { useActionState, useEffect, useRef } from "react"
import { useFormStatus } from "react-dom"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

// campo: "repetida" faz o formulário mostrar a confirmação de lançamento igual
export type Estado = { erro?: string; ok?: string; campo?: "repetida" } | null
export type Acao = (estado: Estado, dados: FormData) => Promise<Estado>

// Devolve aos campos o que foi enviado (arquivo não dá: o navegador não deixa)
function devolver(form: HTMLFormElement, enviado: FormData) {
  const vez: Record<string, number> = {}
  for (const c of form.elements) {
    if (!(c instanceof HTMLInputElement || c instanceof HTMLSelectElement || c instanceof HTMLTextAreaElement)) continue
    if (!c.name || c.disabled || ["file", "hidden", "submit", "button"].includes(c.type)) continue
    const valores = enviado.getAll(c.name)
    if (c instanceof HTMLInputElement && (c.type === "checkbox" || c.type === "radio")) { c.checked = valores.includes(c.value); continue }
    const v = valores[vez[c.name] ?? 0]
    vez[c.name] = (vez[c.name] ?? 0) + 1
    if (typeof v === "string" && c.value !== v) c.value = v
  }
}

// Formulário ligado a uma Server Action: mostra erro (em português) ou sucesso
export function FormAcao({
  acao, children, className, limparAoSalvar = true, textoRepetida = "É outra compra igual",
}: { acao: Acao; children: React.ReactNode; className?: string; limparAoSalvar?: boolean; textoRepetida?: string }) {
  const [estado, enviar] = useActionState(acao, null)
  const ref = useRef<HTMLFormElement>(null)
  const enviado = useRef<FormData | null>(null)
  useEffect(() => {
    if (estado?.ok && limparAoSalvar) ref.current?.reset()
    // o React limpa os campos depois do envio, também quando dá erro: devolve o que a pessoa digitou
    if (estado?.erro && ref.current && enviado.current) devolver(ref.current, enviado.current)
  }, [estado, limparAoSalvar])
  return (
    <form ref={ref} action={enviar} onSubmit={(e) => { enviado.current = new FormData(e.currentTarget) }} className={cn("grid gap-3", className)}>
      {children}
      {estado?.erro && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{estado.erro}</p>
      )}
      <ConfirmarRepetida estado={estado} texto={textoRepetida} />
      {estado?.ok && (
        <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">{estado.ok}</p>
      )}
    </form>
  )
}

// Aparece só depois que o servidor avisa que já existe um lançamento igual
export function ConfirmarRepetida({ estado, texto }: { estado: Estado; texto: string }) {
  if (estado?.campo !== "repetida") return null
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
      <input type="checkbox" name="repetida" className="size-5" /> {texto}
    </label>
  )
}

export function BotaoEnviar({
  children, variant, className, name, value, enviando = "Salvando…",
}: {
  children: React.ReactNode
  variant?: "default" | "outline" | "secondary" | "destructive" | "ghost"
  className?: string
  name?: string
  value?: string
  enviando?: string
}) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant={variant} disabled={pending} className={cn("h-10 px-4", className)} name={name} value={value}>
      {pending ? enviando : children}
    </Button>
  )
}
