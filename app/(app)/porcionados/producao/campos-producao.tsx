"use client"

import { useState } from "react"
import { Search } from "lucide-react"
import type { Valores } from "@/components/assistente"
import { Campo, Entrada } from "@/components/campos"
import { dataCurta } from "@/lib/formato"
import { nomeCorte, type Corte } from "../formatos"

export function somarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

function Botoes({ cortes, v, termo = "" }: { cortes: Corte[]; v: Valores; termo?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {cortes.map((c) => (
        <label key={c.id} hidden={!!termo && !c.nome.toLocaleLowerCase("pt-BR").includes(termo)}
          className="relative flex min-h-14 cursor-pointer items-center rounded-xl border px-3 py-2 text-sm font-medium has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
          <input type="checkbox" name={`sel_${c.id}`} value="1" defaultChecked={!!v[`sel_${c.id}`]} className="sr-only" />
          {nomeCorte(c)}
        </label>
      ))}
    </div>
  )
}

// Cortes da proteína escolhida primeiro; os demais ficam em "Outros cortes"
export function EscolhaCortes({ cortes, v, insumo }: { cortes: Corte[]; v: Valores; insumo?: string }) {
  const [busca, setBusca] = useState("")
  const termo = busca.trim().toLocaleLowerCase("pt-BR")
  const daProteina = insumo ? cortes.filter((c) => c.insumo_id === insumo) : []
  const outros = daProteina.length ? cortes.filter((c) => c.insumo_id !== insumo) : cortes
  const marcados = outros.filter((c) => v[`sel_${c.id}`]).length
  const lista = (
    <div className="grid gap-2">
      {outros.length > 8 ? (
        <label className="relative">
          <span className="sr-only">Procurar corte</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Procurar corte"
            className="h-12 w-full rounded-xl border border-input bg-background pl-10 pr-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
      ) : null}
      <Botoes cortes={outros} v={v} termo={termo} />
    </div>
  )
  if (!daProteina.length) return lista
  return (
    <div className="grid gap-2">
      <Botoes cortes={daProteina} v={v} />
      {outros.length ? (
        <details className="rounded-xl border px-3">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">Outros cortes{marcados ? ` (${marcados} ${marcados === 1 ? "escolhido" : "escolhidos"})` : ""}</summary>
          <div className="pb-3">{lista}</div>
        </details>
      ) : null}
    </div>
  )
}

// Validade das porções: atalhos de dias ou data
export function EscolhaValidade({ hoje, validade }: { hoje: string; validade: string }) {
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">Validade das porções</p>
      <div className="grid grid-cols-3 gap-2">
        {[2, 3, 5].map((n) => {
          const d = somarDias(hoje, n)
          return (
            <label key={n} className="relative flex h-14 cursor-pointer flex-col items-center justify-center rounded-xl border has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
              <input type="radio" name="validade_rapida" value={d} className="sr-only" checked={validade === d}
                onChange={(e) => { const c = e.currentTarget.form?.elements.namedItem("validade") as HTMLInputElement | null; if (c) { c.value = d; c.dispatchEvent(new Event("input", { bubbles: true })) } }} />
              <span className="font-semibold leading-tight">+{n} dias</span>
              <span className="text-xs opacity-75">{dataCurta(d)}</span>
            </label>
          )
        })}
      </div>
      <Campo rotulo="Ou escolha a data">
        <Entrada type="date" name="validade" required min={hoje} defaultValue={validade} className="h-14 text-base" />
      </Campo>
    </div>
  )
}
