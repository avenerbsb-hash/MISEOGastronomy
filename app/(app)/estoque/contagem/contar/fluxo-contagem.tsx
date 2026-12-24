"use client"

import { useRef } from "react"
import { Minus, Plus } from "lucide-react"
import { Assistente, LinhaRevisao, type Etapa, type Valores } from "@/components/assistente"
import { AreaTexto, Campo } from "@/components/campos"
import { numero } from "@/lib/formato"
import { lerNumero } from "@/lib/numero"
import { cn } from "@/lib/utils"
import { registrarContagem } from "../../actions"

export type ItemContagem = { insumo_id: string; nome: string; categoria: string; unidade: string; anterior: number | null }
type Lugar = "dep" | "bar"
const NOME: Record<Lugar, string> = { dep: "Depósito", bar: "Bar" }
const POR_TELA = 6

// Uma categoria por vez, até 6 itens por tela
function telasDe(itens: ItemContagem[]): ItemContagem[][] {
  const telas: ItemContagem[][] = []
  for (const i of itens) {
    const t = telas[telas.length - 1]
    if (t && t.length < POR_TELA && t[0].categoria === i.categoria) t.push(i)
    else telas.push([i])
  }
  return telas
}

const texto = (v: Valores, l: Lugar, id: string) => String(v[`${l}_${id}`] ?? "").trim()
const naoContei = (v: Valores, l: Lugar, id: string) => v[`nc_${l}_${id}`] === "on"

// Mensagem que impede avançar: cada item precisa de número, zero ou "não contei"
function problema(v: Valores, itens: ItemContagem[], lugar: Lugar): string | null {
  const vazios: string[] = []
  for (const i of itens) {
    if (naoContei(v, lugar, i.insumo_id)) continue
    const t = texto(v, lugar, i.insumo_id)
    if (!t) { vazios.push(i.nome); continue }
    const r = lerNumero(t)
    if (r.erro !== undefined) return `${i.nome}: ${r.erro}`
    if (r.n < 0) return `${i.nome}: a contagem não pode ser negativa.`
  }
  if (vazios.length) return `Falta: ${vazios.slice(0, 4).join(", ")}${vazios.length > 4 ? ` e mais ${vazios.length - 4}` : ""}. Digite 0 se não tem nada, ou marque “não contei”.`
  if (lugar === "bar") {
    const meio = itens.find((i) => naoContei(v, "dep", i.insumo_id) !== naoContei(v, "bar", i.insumo_id))
    if (meio) {
      return naoContei(v, "bar", meio.insumo_id)
        ? `${meio.nome}: você contou o depósito. Conte também o bar (0 se não tem nada).`
        : `${meio.nome}: no depósito ficou “não contei”. Volte e conte, ou marque “não contei” aqui também.`
    }
  }
  return null
}

function Linha({ item, lugar, v }: { item: ItemContagem; lugar: Lugar; v: Valores }) {
  const campo = useRef<HTMLInputElement>(null)
  const caixa = useRef<HTMLInputElement>(null)
  const nome = `${lugar}_${item.insumo_id}`
  const fora = naoContei(v, lugar, item.insumo_id)
  function definir(valor: string) {
    if (caixa.current) caixa.current.checked = false
    if (!campo.current) return
    campo.current.value = valor
    campo.current.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const somar = (d: number) => definir(String(Math.max(0, Math.round((Number((campo.current?.value ?? "").replace(",", ".")) || 0) + d))))
  const botao = "flex h-14 items-center justify-center rounded-xl border bg-muted/50 active:scale-95"
  return (
    <div data-item className={cn("grid gap-2 rounded-xl border p-3", fora && "bg-muted/40")}>
      <div className="flex items-start justify-between gap-2">
        <label htmlFor={nome} className="min-w-0">
          <span className="block font-semibold leading-tight">{item.nome}</span>
          <span className="text-xs text-muted-foreground">{item.unidade}</span>
        </label>
        <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3 text-xs has-[:checked]:border-foreground has-[:checked]:bg-foreground has-[:checked]:text-background">
          <input ref={caixa} data-nc type="checkbox" name={`nc_${nome}`} defaultChecked={fora} className="size-4"
            onChange={(e) => { if (e.currentTarget.checked && campo.current) campo.current.value = "" }} />
          não contei
        </label>
      </div>
      <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_3.5rem] items-center gap-2">
        <button type="button" aria-label={`Menos 1: ${item.nome}`} onClick={() => somar(-1)} className={botao}><Minus className="size-5" /></button>
        <input ref={campo} id={nome} name={nome} defaultValue={v[nome]} inputMode="decimal" autoComplete="off" placeholder="—"
          onInput={() => { if (caixa.current && campo.current?.value) caixa.current.checked = false }}
          className="h-14 w-full rounded-xl border border-input bg-background px-3 text-center text-2xl font-semibold tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
        <button type="button" aria-label={`Mais 1: ${item.nome}`} onClick={() => somar(1)} className={botao}><Plus className="size-5" /></button>
      </div>
    </div>
  )
}

function Tela({ itens, lugar, v }: { itens: ItemContagem[]; lugar: Lugar; v: Valores }) {
  const ref = useRef<HTMLDivElement>(null)
  function vazios(marcar: "zero" | "nao") {
    let ultimo: HTMLInputElement | null = null
    for (const linha of ref.current?.querySelectorAll<HTMLElement>("[data-item]") ?? []) {
      const campo = linha.querySelector<HTMLInputElement>("input[inputmode]")
      const nc = linha.querySelector<HTMLInputElement>("input[data-nc]")
      if (!campo || !nc || campo.value.trim() || nc.checked) continue
      if (marcar === "zero") campo.value = "0"
      else nc.checked = true
      ultimo = campo
    }
    ultimo?.dispatchEvent(new Event("change", { bubbles: true }))
  }
  return (
    <div ref={ref} className="grid gap-3">
      {itens.map((i) => <Linha key={i.insumo_id} item={i} lugar={lugar} v={v} />)}
      <div className="grid grid-cols-2 gap-2 text-sm">
        <button type="button" onClick={() => vazios("zero")} className="min-h-11 rounded-xl border px-3 hover:bg-muted">Vazios são zero</button>
        <button type="button" onClick={() => vazios("nao")} className="min-h-11 rounded-xl border px-3 hover:bg-muted">Não contei os vazios</button>
      </div>
    </div>
  )
}

// Contagem geral em etapas: depósito, depois bar, depois revisão. Rascunho salvo a cada tela.
export function FluxoContagem({ casa, itens, rascunho }: { casa: string; itens: ItemContagem[]; rascunho?: { dados: Valores; etapa: number } | null }) {
  const telas = telasDe(itens)
  function etapas(v: Valores): Etapa[] {
    const contados = itens.filter((i) => !naoContei(v, "dep", i.insumo_id) && !naoContei(v, "bar", i.insumo_id))
    const fora = itens.filter((i) => !contados.includes(i))
    const total = (i: ItemContagem) => (lerNumero(texto(v, "dep", i.insumo_id)).n ?? 0) + (lerNumero(texto(v, "bar", i.insumo_id)).n ?? 0)
    // mudou muito desde a última contagem: metade ou o dobro, com pelo menos 3 de diferença
    const estranho = (i: ItemContagem) => i.anterior != null && Math.abs(total(i) - i.anterior) >= 3
      && (total(i) <= i.anterior / 2 || total(i) >= i.anterior * 2)
    const ordenados = [...contados].sort((a, b) => Number(estranho(b)) - Number(estranho(a)))
    return [
      ...(["dep", "bar"] as const).flatMap((lugar) => telas.map((t, k): Etapa => ({
        id: `${lugar}${k}`, secao: `${NOME[lugar]} · ${k + 1} de ${telas.length}`, titulo: t[0].categoria.split(" › ").at(-1) ?? "Itens",
        dica: k === 0 ? `Conte só o que está no ${NOME[lugar].toLowerCase()}. Se não tem nada, digite 0.` : undefined,
        conteudo: <Tela itens={t} lugar={lugar} v={v} />,
        valida: (x) => problema(x, t, lugar),
      }))),
      {
        id: "revisao", titulo: "Revise a contagem",
        dica: `${contados.length} ${contados.length === 1 ? "item contado" : "itens contados"}${fora.length ? ` · ${fora.length} não ${fora.length === 1 ? "contado" : "contados"} (vale a contagem anterior)` : ""}. Depois de enviada, não dá para alterar.`,
        valida: () => (contados.length ? null : "Conte pelo menos um item."),
        conteudo: (
          <div className="grid gap-3">
            <ul className="divide-y overflow-hidden rounded-xl border">
              {ordenados.map((i) => (
                <LinhaRevisao key={i.insumo_id} tom={estranho(i) ? "alerta" : undefined}
                  rotulo={<>{i.nome}{estranho(i) ? <span className="block text-xs">na última contagem eram {numero(i.anterior)}: confira</span> : null}</>}
                  valor={`${numero(total(i))} ${i.unidade}`} />
              ))}
            </ul>
            {fora.length ? <p className="text-sm text-muted-foreground"><b>Não contados:</b> {fora.map((i) => i.nome).join(", ")}</p> : null}
            <Campo rotulo="Observação (opcional)"><AreaTexto name="observacao" maxLength={300} defaultValue={v.observacao} className="min-h-20 text-base" /></Campo>
          </div>
        ),
      },
    ]
  }
  return (
    <Assistente titulo="Contagem de estoque" voltar="/estoque/contagem" acao={registrarContagem} etapas={etapas} rotuloFinal="Enviar contagem"
      rascunho={{ casa, tipo: "contagem_estoque", dados: rascunho?.dados, etapa: rascunho?.etapa }} />
  )
}
