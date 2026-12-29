"use client"

import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from "react"
import { useFormStatus } from "react-dom"
import Link from "next/link"
import { ArrowLeft, ArrowRight, Check, Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { Acao } from "@/components/form-acao"
import { salvarRascunho } from "@/app/(app)/rascunho"

// Valores do formulário: nome do campo → texto (fotos ficam de fora)
export type Valores = Record<string, string>

// Marca o desenho das etapas: rascunho de um desenho antigo reabre na primeira tela, com os dados guardados
const DESENHO = "2"

export type Etapa = {
  id: string
  titulo: string
  secao?: string  // ex.: "Peça 2 de 5", acima do título
  dica?: React.ReactNode
  conteudo: React.ReactNode
  // além dos campos obrigatórios: devolve a mensagem que impede avançar
  valida?: (v: Valores) => string | null
}

function lerValores(form: HTMLFormElement): Valores {
  const v: Valores = {}
  new FormData(form).forEach((valor, nome) => { if (typeof valor === "string") v[nome] = valor })
  return v
}

// Fluxo guiado: uma etapa por tela, barra de progresso, botões grandes, rascunho salvo a cada avanço.
// Todas as etapas ficam no mesmo <form> (as escondidas também vão no envio); a validação é por etapa.
export function Assistente({
  titulo, voltar, acao, etapas, rotuloFinal, enviando = "Enviando…", rascunho,
}: {
  titulo: string
  voltar: string
  acao: Acao
  etapas: (v: Valores) => Etapa[]
  rotuloFinal: string
  enviando?: string
  rascunho?: { casa: string; tipo: string; chave?: string; dados?: Valores; etapa?: number }
}) {
  const [estado, enviar] = useActionState(acao, null)
  const [valores, setValores] = useState<Valores>(rascunho?.dados ?? {})
  const lista = etapas(valores)
  const [atual, setAtual] = useState(() => rascunho?.dados?._desenho === DESENHO ? Math.min(rascunho.etapa ?? 0, Math.max(lista.length - 1, 0)) : 0)
  const [direcao, setDirecao] = useState<1 | -1>(1)
  const [aviso, setAviso] = useState<string | null>(null)
  const [salvo, setSalvo] = useState<string | null>(rascunho?.dados ? "Continuando de onde parou." : null)
  const [, iniciar] = useTransition()
  const form = useRef<HTMLFormElement>(null)
  const topo = useRef<HTMLDivElement>(null)
  const i = Math.min(atual, lista.length - 1)
  const ultima = i === lista.length - 1

  const atualizar = useCallback(() => {
    if (form.current) setValores(lerValores(form.current))
    setAviso(null)
  }, [])

  // rascunho também durante o preenchimento (cada tela junta vários campos): 2,5 s depois da última mudança
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pararEspera = useCallback(() => { if (espera.current) clearTimeout(espera.current); espera.current = null }, [])
  useEffect(() => pararEspera, [pararEspera])
  function guardar(etapa: number) {
    pararEspera()
    if (!rascunho || !form.current) return
    const dados = lerValores(form.current)
    iniciar(async () => {
      const r = await salvarRascunho(rascunho.casa, rascunho.tipo, rascunho.chave ?? "", dados, etapa)
      setSalvo(r ? null : "Rascunho salvo.")
    })
  }
  function mudou() {
    atualizar()
    pararEspera()
    espera.current = setTimeout(() => guardar(i), 2500)
  }

  // confere os campos de uma etapa; devolve false e mostra o problema se algo falta
  function conferir(indice: number): boolean {
    const f = form.current
    if (!f) return false
    const bloco = f.querySelector<HTMLElement>(`[data-etapa="${lista[indice].id}"]`)
    const campos = bloco ? [...bloco.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea")] : []
    for (const c of campos) {
      if (!c.checkValidity()) {
        setAtual(indice)
        setTimeout(() => c.reportValidity(), 0)
        return false
      }
    }
    const msg = lista[indice].valida?.(lerValores(f)) ?? null
    if (msg) { setAtual(indice); setAviso(msg); return false }
    return true
  }

  function ir(destino: number) {
    setAviso(null)
    setDirecao(destino > i ? 1 : -1)
    setAtual(destino)
    topo.current?.scrollIntoView({ block: "start", behavior: "smooth" })
  }

  function avancar() {
    if (!conferir(i)) return
    atualizar()  // inclui os campos que já vieram preenchidos e ninguém tocou
    guardar(i + 1)
    ir(i + 1)
  }

  function finalizar(e: React.FormEvent<HTMLFormElement>) {
    // antes de enviar, confere todas as etapas (a primeira com problema é aberta)
    for (let k = 0; k < lista.length; k++) {
      if (!conferir(k)) { e.preventDefault(); return }
    }
    pararEspera()  // enviado: não recria o rascunho que o servidor vai apagar
  }

  useEffect(() => { if (estado?.erro) setAviso(null) }, [estado])

  // modo foco: no celular, a barra de navegação inferior some enquanto a tarefa está aberta
  useEffect(() => {
    document.body.dataset.foco = "1"
    return () => { delete document.body.dataset.foco }
  }, [])

  // ao trocar de etapa, o cursor vai para o primeiro campo de digitar (não em listas de escolha)
  const montado = useRef(false)
  useEffect(() => {
    if (!montado.current) { montado.current = true; return }  // ao abrir a tela, não abre o teclado sozinho
    const bloco = form.current?.querySelector<HTMLElement>(`[data-etapa="${lista[i]?.id}"]`)
    const campo = bloco?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "textarea, input:not([type=radio]):not([type=checkbox]):not([type=search]):not([type=file]):not([type=date])")
    if (campo && !campo.value) campo.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i])

  return (
    <div ref={topo} className="mx-auto grid w-full max-w-xl scroll-mt-4 gap-4">
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <Link href={voltar} aria-label="Sair" className="-ml-2 inline-flex size-10 items-center justify-center rounded-full hover:bg-muted">
            <ArrowLeft className="size-5" />
          </Link>
          <span className="truncate text-sm font-semibold uppercase tracking-wide">{titulo}</span>
          <span className="w-10 text-right text-sm tabular-nums text-muted-foreground">{i + 1}/{lista.length}</span>
        </div>
        {lista.length <= 14 ? (
          <div className="flex gap-1" aria-hidden>
            {lista.map((e, k) => (
              <span key={e.id} className={cn("h-1.5 flex-1 rounded-full transition-colors", k <= i ? "bg-primary" : "bg-muted")} />
            ))}
          </div>
        ) : (
          // muitas etapas (ex.: peça a peça): barra contínua
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${((i + 1) / lista.length) * 100}%` }} />
          </div>
        )}
      </div>

      <form
        ref={form} action={enviar} noValidate onSubmit={finalizar} onInput={mudou} onChange={mudou}
        onKeyDown={(e) => {
          // Enter avança (não envia o formulário antes da hora)
          if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault()
            if (!ultima) avancar()
          }
        }}
        className="grid gap-4"
      >
        <input type="hidden" name="_desenho" value={DESENHO} />
        {lista.map((e, k) => (
          <section
            key={e.id} data-etapa={e.id} hidden={k !== i} aria-labelledby={`etapa-${e.id}`}
            className={cn("grid gap-4", k === i && "animate-in fade-in duration-200", k === i && (direcao > 0 ? "slide-in-from-right-6" : "slide-in-from-left-6"))}
          >
            <div className="grid gap-1">
              {e.secao ? <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{e.secao}</p> : null}
              <h1 id={`etapa-${e.id}`} className="text-2xl font-semibold leading-tight">{e.titulo}</h1>
              {e.dica ? <div className="text-sm text-muted-foreground">{e.dica}</div> : null}
            </div>
            {e.conteudo}
          </section>
        ))}

        {aviso ? <p role="alert" className="rounded-lg bg-alta-fundo px-3 py-2 text-sm font-medium text-alta">{aviso}</p> : null}
        {estado?.erro ? <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{estado.erro}</p> : null}

        <div className="sticky bottom-0 -mx-3 grid grid-cols-[auto_minmax(0,1fr)] gap-2 border-t bg-background/95 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-3 backdrop-blur">
          <Button type="button" variant="outline" className="h-14 px-4 text-base" disabled={i === 0} onClick={() => ir(i - 1)}>
            <ArrowLeft className="size-5" /> Voltar
          </Button>
          {ultima ? <BotaoFinal rotulo={rotuloFinal} enviando={enviando} />
            : <Button type="button" className="h-14 text-base" onClick={avancar}>Continuar <ArrowRight className="size-5" /></Button>}
        </div>
        {salvo ? <p className="-mt-2 text-center text-xs text-muted-foreground">{salvo}</p> : null}
      </form>
    </div>
  )
}

// fica dentro do form: useFormStatus acompanha o envio
function BotaoFinal({ rotulo, enviando }: { rotulo: string; enviando: string }) {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" className="h-14 bg-queda text-base text-white hover:bg-queda/90" disabled={pending}>
      {pending ? enviando : <><Check className="size-5" /> {rotulo}</>}
    </Button>
  )
}

// Número grande com − e + (porções e unidades); a peso, campo em kg sem botões
export function CampoQuantidade({
  name, rotulo, unidade, inteiro = true, obrigatorio = true, padrao, atalho, descricao,
}: {
  name: string
  rotulo: string
  unidade: string
  inteiro?: boolean
  obrigatorio?: boolean
  padrao?: string
  atalho?: { rotulo: string; valor: string }
  descricao?: React.ReactNode
}) {
  const ref = useRef<HTMLInputElement>(null)
  function definir(valor: string) {
    const c = ref.current
    if (!c) return
    c.value = valor
    c.dispatchEvent(new Event("input", { bubbles: true }))
  }
  function somar(d: number) {
    const atual = Number((ref.current?.value ?? "").replace(",", ".")) || 0
    definir(String(Math.max(0, Math.round(atual) + d)))
  }
  return (
    <div className="grid gap-2 rounded-xl border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold leading-tight">{rotulo}</p>
          {descricao ? <div className="text-xs text-muted-foreground">{descricao}</div> : null}
        </div>
        {atalho ? (
          <button type="button" onClick={() => definir(atalho.valor)}
            className="shrink-0 rounded-full border border-queda/40 bg-queda-fundo px-3 py-1.5 text-xs font-semibold text-queda active:scale-95">
            {atalho.rotulo}
          </button>
        ) : null}
      </div>
      <div className={cn("grid items-center gap-2", inteiro ? "grid-cols-[3.5rem_minmax(0,1fr)_3.5rem]" : "grid-cols-1")}>
        {inteiro ? (
          <button type="button" aria-label={`Menos 1: ${rotulo}`} onClick={() => somar(-1)}
            className="flex h-14 items-center justify-center rounded-xl border bg-muted/50 active:scale-95"><Minus className="size-5" /></button>
        ) : null}
        <label className="relative">
          <span className="sr-only">{rotulo} em {unidade}</span>
          <input
            ref={ref} name={name} required={obrigatorio} defaultValue={padrao}
            inputMode={inteiro ? "numeric" : "decimal"} pattern={inteiro ? "[0-9]*" : "[0-9]+([,.][0-9]{1,3})?"}
            autoComplete="off" placeholder="0"
            className="h-14 w-full rounded-xl border border-input bg-background px-3 pr-16 text-center text-2xl font-semibold tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">{unidade}</span>
        </label>
        {inteiro ? (
          <button type="button" aria-label={`Mais 1: ${rotulo}`} onClick={() => somar(1)}
            className="flex h-14 items-center justify-center rounded-xl border bg-muted/50 active:scale-95"><Plus className="size-5" /></button>
        ) : null}
      </div>
    </div>
  )
}

// Peso em uma linha: rótulo à esquerda, campo em kg à direita
export function CampoPeso({ name, rotulo, descricao, obrigatorio = true, padrao, atalho }: {
  name: string
  rotulo: string
  descricao?: React.ReactNode
  obrigatorio?: boolean
  padrao?: string
  atalho?: { rotulo: string; valor: string }
}) {
  const ref = useRef<HTMLInputElement>(null)
  function usarAtalho() {
    const c = ref.current
    if (!c || !atalho) return
    c.value = atalho.valor
    c.dispatchEvent(new Event("input", { bubbles: true }))
  }
  return (
    <div className="flex min-h-18 items-center justify-between gap-3 px-3 py-2">
      <div className="grid min-w-0 justify-items-start gap-1">
        <span className="font-semibold leading-tight">{rotulo}</span>
        {descricao ? <span className="text-xs leading-snug text-muted-foreground">{descricao}</span> : null}
        {atalho ? (
          <button type="button" onClick={usarAtalho} className="min-h-8 rounded-full border border-queda/40 bg-queda-fundo px-3 text-xs font-semibold text-queda active:scale-95">{atalho.rotulo}</button>
        ) : null}
      </div>
      <label className="relative w-36 shrink-0">
        <span className="sr-only">{rotulo} em kg</span>
        <input ref={ref} name={name} required={obrigatorio} defaultValue={padrao} inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,3})?" autoComplete="off" placeholder="0"
          className="h-14 w-full rounded-xl border border-input bg-background pl-3 pr-10 text-center text-xl font-semibold tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">kg</span>
      </label>
    </div>
  )
}

// Opções lado a lado (rádio), para telas com vários campos
export function OpcoesLado({ name, rotulo, opcoes, padrao }: {
  name: string
  rotulo: string
  opcoes: { valor: string; rotulo: string; tom?: "ok" | "alerta" }[]
  padrao?: string
}) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{rotulo}</legend>
      <div className={cn("grid gap-2", opcoes.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
        {opcoes.map((o) => (
          <label key={o.valor}
            className={cn("relative flex min-h-13 cursor-pointer items-center justify-center rounded-xl border px-2 text-center text-sm font-semibold leading-tight has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
              o.tom === "alerta" && "has-[:checked]:border-alta has-[:checked]:bg-alta-fundo has-[:checked]:text-alta",
              o.tom === "ok" && "has-[:checked]:border-queda has-[:checked]:bg-queda-fundo has-[:checked]:text-queda")}>
            <input type="radio" name={name} value={o.valor} defaultChecked={padrao === o.valor} required className="absolute inset-x-0 bottom-1 mx-auto size-1 opacity-0" />
            {o.rotulo}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// Opções em cartões grandes (rádio)
export function Opcoes({ name, opcoes, padrao, obrigatorio = true }: {
  name: string
  opcoes: { valor: string; rotulo: string; descricao?: string; tom?: "ok" | "alerta" }[]
  padrao?: string
  obrigatorio?: boolean
}) {
  return (
    <div className="grid gap-2" role="radiogroup">
      {opcoes.map((o) => (
        <label key={o.valor}
          className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:checked]:ring-2 has-[:checked]:ring-primary/30",
            o.tom === "alerta" && "has-[:checked]:border-alta has-[:checked]:bg-alta-fundo has-[:checked]:ring-alta/30",
            o.tom === "ok" && "has-[:checked]:border-queda has-[:checked]:bg-queda-fundo has-[:checked]:ring-queda/30")}>
          <input type="radio" name={name} value={o.valor} defaultChecked={padrao === o.valor} required={obrigatorio} className="size-5 accent-current" />
          <span className="grid">
            <span className="font-semibold">{o.rotulo}</span>
            {o.descricao ? <span className="text-xs text-muted-foreground">{o.descricao}</span> : null}
          </span>
        </label>
      ))}
    </div>
  )
}

// Linha de revisão: rótulo e valor em destaque
export function LinhaRevisao({ rotulo, valor, tom }: { rotulo: React.ReactNode; valor: React.ReactNode; tom?: "ok" | "alerta" | "neutro" }) {
  return (
    <li className={cn("flex items-center justify-between gap-3 px-3 py-2.5 text-sm",
      tom === "alerta" && "bg-alta-fundo text-alta", tom === "ok" && "text-queda", tom === "neutro" && "text-muted-foreground")}>
      <span className="min-w-0">{rotulo}</span>
      <span className="shrink-0 text-base font-semibold tabular-nums">{valor}</span>
    </li>
  )
}
