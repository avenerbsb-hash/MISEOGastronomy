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
import { apagarRascunho } from "../rascunho"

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
    // "não contei" nos dois lugares: item fora desta contagem
    if (dados.get(`nc_dep_${m[1]}`) === "on" && dados.get(`nc_bar_${m[1]}`) === "on") continue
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
  await apagarRascunho(s.casa.id, "contagem_estoque")
  revalidatePath("/estoque", "layout")
  redirect(s.papel === "contagem" ? "/estoque/contagem?contagem=ok" : "/estoque?contagem=ok")
}

const esquemaItem = z.object({
  insumo_id: z.string().uuid("Escolha o insumo."),
  unidade_compra: z.string().trim().min(1, "Informe a unidade de compra (ex.: garrafa).").max(30),
  estoque_minimo: decimal.pipe(z.number().min(0, "O mínimo não pode ser negativo.")),
  conteudo: decimal.pipe(z.number().positive("O conteúdo deve ser maior que zero.")).optional(),
  pack: decimal.pipe(z.number().int("A caixa tem um número inteiro de itens.").min(1, "A caixa precisa ter pelo menos 1.").max(1000)).optional(),
})

// Inclui ou atualiza um item controlado (mínimo, unidade de compra, conteúdo)
export async function salvarItemEstoque(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirGerencia()
  const v = esquemaItem.safeParse({
    insumo_id: dados.get("insumo_id"), unidade_compra: dados.get("unidade_compra"),
    estoque_minimo: dados.get("estoque_minimo"), conteudo: opcional(dados.get("conteudo")), pack: opcional(dados.get("pack")),
  })
  if (!v.success) return { erro: v.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.from("estoque_itens").upsert({
    estabelecimento_id: s.casa.id, insumo_id: v.data.insumo_id, unidade_compra: v.data.unidade_compra,
    estoque_minimo: v.data.estoque_minimo, conteudo: v.data.conteudo ?? null, pack: v.data.pack ?? 1, ativo: true, atualizado_em: new Date().toISOString(),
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

// Emitir o pedido (0056): guarda os itens, avisa que estão a caminho e abre a página para imprimir e receber
export async function emitirPedido(): Promise<Estado> {
  const s = await exigirCasa()
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("emitir_pedido", { p_estab: s.casa.id })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/", "layout")
  redirect(`/estoque/pedidos/${data as string}?novo=1`)
}

// O que chegou agora (qtd_<insumo>); "encerrar": o que faltou não vem mais
export async function receberPedido(pedidoId: string, _: Estado, dados: FormData): Promise<Estado> {
  await exigirCasa()
  const itens: { insumo_id: string; quantidade: number }[] = []
  for (const [k, v] of dados.entries()) {
    const m = /^qtd_([0-9a-f-]{36})$/.exec(k)
    const t = String(v).trim()
    if (!m || !t) continue
    const r = lerNumero(t)
    if (r.erro !== undefined) return { erro: r.erro }
    if (r.n < 0) return { erro: "A quantidade não pode ser negativa." }
    if (r.n > 0) itens.push({ insumo_id: m[1], quantidade: r.n })
  }
  const encerrar = dados.get("acao") === "encerrar"
  if (!itens.length && !encerrar) return { erro: "Informe a quantidade que chegou de pelo menos um item." }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("receber_pedido", { p_pedido: pedidoId, p_itens: itens, p_encerrar: encerrar })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/estoque", "layout")
  return { ok: data === "recebido" ? "Tudo recebido. Pedido fechado." : data === "encerrado" ? "Pedido encerrado. O que faltou volta para o próximo pedido." : "Recebimento salvo. O resto continua a caminho." }
}

export async function cancelarPedido(pedidoId: string): Promise<Estado> {
  await exigirCasa()
  const supabase = await createClient()
  const { error } = await supabase.rpc("cancelar_pedido", { p_pedido: pedidoId })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/estoque", "layout")
  redirect("/estoque")
}
