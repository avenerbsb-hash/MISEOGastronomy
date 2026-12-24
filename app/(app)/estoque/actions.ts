"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { exigirCasa, exigirGerencia } from "@/lib/sessao"
import { traduzirErro } from "@/lib/erros"
import { decimal, opcional } from "@/lib/esquemas"
import { lerNumero } from "@/lib/numero"
import type { Estado } from "@/components/form-acao"

// Contagem: um par depósito/bar por item; os dois em branco = item não contado.
// Só um preenchido não é aceito: o outro não vira zero sozinho (se não tem nada, a pessoa digita 0).
export async function registrarContagem(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirCasa()
  const itens: { insumo_id: string; deposito: number; bar: number }[] = []
  const faltas: { insumo_id: string; lugar: "o depósito" | "o bar" }[] = []
  const errados: { insumo_id: string; motivo: string }[] = []
  for (const [k, v] of dados.entries()) {
    const m = /^dep_([0-9a-f-]{36})$/.exec(k)
    if (!m) continue
    const dep = String(v).trim(), bar = String(dados.get(`bar_${m[1]}`) ?? "").trim()
    if (!dep && !bar) continue
    const [d, b] = [dep, bar].map((t) => (t ? lerNumero(t) : null))
    const motivo = d?.erro ?? b?.erro ?? ((d?.n ?? 0) < 0 || (b?.n ?? 0) < 0 ? "a contagem não pode ser negativa." : null)
    if (motivo) errados.push({ insumo_id: m[1], motivo: motivo === "Número inválido." ? "use só números (ex.: 3 ou 1,5)." : motivo })
    else if (d?.n === undefined || b?.n === undefined) faltas.push({ insumo_id: m[1], lugar: d ? "o bar" : "o depósito" })
    else itens.push({ insumo_id: m[1], deposito: d.n, bar: b.n })
  }
  if (!itens.length && !faltas.length && !errados.length) return { erro: "Preencha a contagem de pelo menos um item." }
  const supabase = await createClient()
  if (errados.length || faltas.length) {
    const mostrar = 6
    const { data } = await supabase.from("insumos").select("id, nome").in("id", [...errados, ...faltas].map((x) => x.insumo_id).slice(0, mostrar))
    const nome = new Map(((data ?? []) as { id: string; nome: string }[]).map((i) => [i.id, i.nome]))
    const doItem = (id: string) => nome.get(id) ?? "Item"
    if (errados.length) return { erro: `${doItem(errados[0].insumo_id)}: ${errados[0].motivo}` }
    const lista = faltas.slice(0, mostrar).map((f) => `${doItem(f.insumo_id)} (${f.lugar})`).join(", ")
    const resto = faltas.length > mostrar ? ` e mais ${faltas.length - mostrar}` : ""
    return { erro: `Falta contar: ${lista}${resto}. Se não tem nada no lugar, digite 0.` }
  }
  const { error } = await supabase.rpc("registrar_contagem", {
    p_estab: s.casa.id, p_itens: itens, p_obs: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/estoque", "layout")
  redirect("/estoque?contagem=ok")
}

const esquemaItem = z.object({
  insumo_id: z.string().uuid("Escolha o insumo."),
  unidade_compra: z.string().trim().min(1, "Informe a unidade de compra (ex.: garrafa).").max(30),
  estoque_minimo: decimal.pipe(z.number().min(0, "O mínimo não pode ser negativo.")),
  conteudo: decimal.pipe(z.number().positive("O conteúdo deve ser maior que zero.")).optional(),
})

// Inclui ou atualiza um item controlado (mínimo, unidade de compra, conteúdo)
export async function salvarItemEstoque(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirGerencia()
  const v = esquemaItem.safeParse({
    insumo_id: dados.get("insumo_id"), unidade_compra: dados.get("unidade_compra"),
    estoque_minimo: dados.get("estoque_minimo"), conteudo: opcional(dados.get("conteudo")),
  })
  if (!v.success) return { erro: v.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.from("estoque_itens").upsert({
    estabelecimento_id: s.casa.id, insumo_id: v.data.insumo_id, unidade_compra: v.data.unidade_compra,
    estoque_minimo: v.data.estoque_minimo, conteudo: v.data.conteudo ?? null, ativo: true, atualizado_em: new Date().toISOString(),
  }, { onConflict: "estabelecimento_id,insumo_id" })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/estoque", "layout")
  return { ok: "Item salvo." }
}

// Tira (ou volta) um item do controle; as contagens antigas ficam guardadas
export async function alternarItemEstoque(id: string, ativo: boolean): Promise<Estado> {
  await exigirGerencia()
  const supabase = await createClient()
  const { error } = await supabase.from("estoque_itens").update({ ativo, atualizado_em: new Date().toISOString() }).eq("id", id)
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/estoque", "layout")
  return { ok: ativo ? "Item de volta ao controle." : "Item fora do controle." }
}

// Emitir PDF do pedido (0027): grava quem e quando; o aviso do menu Estoque some
export async function marcarPedidoEmitido(contagemId: string): Promise<void> {
  const s = await exigirCasa()
  if (s.papel === "contagem") return
  const supabase = await createClient()
  const { error } = await supabase.rpc("marcar_pedido_emitido", { p_estab: s.casa.id, p_contagem: contagemId })
  if (error) throw new Error(traduzirErro(error))
  revalidatePath("/", "layout")
}
