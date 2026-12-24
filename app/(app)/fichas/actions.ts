"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { z } from "zod"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirCustos, exigirGerencia } from "@/lib/sessao"
import { traduzirErro } from "@/lib/erros"
import { decimal, opcional, texto } from "@/lib/esquemas"
import type { Estado } from "@/components/form-acao"

const esquemaPreco = z.object({
  preco: decimal.pipe(z.number().positive("Informe um preço maior que zero.")),
  motivo: texto(200).optional(),
})

// Novo preço de venda na casa atual. Se a ficha ainda não está no cardápio da casa, entra no "Cardápio".
// O registro do preço é feito pelo banco (aprovar_preco): histórico preservado, custo e CMV gravados.
export async function definirPreco(receitaId: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirGerencia()
  const v = esquemaPreco.safeParse({ preco: dados.get("preco"), motivo: opcional(dados.get("motivo")) })
  if (!v.success) return { erro: v.error.issues[0].message }
  const supabase = await createClient()

  const { data: itens } = await supabase
    .from("itens_cardapio")
    .select("id, ativo, criado_em, cardapios!inner(estabelecimento_id, status)")
    .eq("receita_id", receitaId)
    .eq("cardapios.estabelecimento_id", s.casa.id)
    .neq("cardapios.status", "arquivado")
  // A mesma ficha pode estar em mais de um cardápio da casa (ex.: duplicado desativado):
  // o preço vai para o item ativo; sem ativo, para o mais antigo
  const escolhido = ((itens ?? []) as { id: string; ativo: boolean; criado_em: string }[])
    .sort((a, b) => Number(b.ativo) - Number(a.ativo) || a.criado_em.localeCompare(b.criado_em) || a.id.localeCompare(b.id))[0]
  let itemId = escolhido?.id

  if (!itemId) {
    let { data: cardapio } = await supabase
      .from("cardapios").select("id").eq("estabelecimento_id", s.casa.id).eq("nome", "Cardápio").maybeSingle()
    if (!cardapio) {
      const novo = await supabase.from("cardapios")
        .insert({ estabelecimento_id: s.casa.id, nome: "Cardápio", status: "publicado" }).select("id").single()
      if (novo.error) return { erro: traduzirErro(novo.error) }
      cardapio = novo.data
    }
    const item = await supabase.from("itens_cardapio").insert({ cardapio_id: cardapio.id, receita_id: receitaId }).select("id").single()
    if (item.error) return { erro: traduzirErro(item.error) }
    itemId = item.data.id as string
  }

  const { error } = await supabase.rpc("aprovar_preco", { p_item: itemId, p_preco: v.data.preco, p_motivo: v.data.motivo ?? null })
  if (error) return { erro: traduzirErro(error) }
  // definir preço de um item desativado o devolve ao cardápio
  await supabase.from("itens_cardapio").update({ ativo: true }).eq("id", itemId).eq("ativo", false)
  revalidatePath("/cmv")
  revalidatePath(`/fichas/${receitaId}`, "layout")
  revalidatePath("/fichas")
  return { ok: "Preço de venda atualizado." }
}

// Excluir ficha = tirar de uso sem apagar nada: a ficha sai das listas e dos cardápios de todas as casas,
// mas versões aprovadas, preços e histórico continuam guardados (e ela pode ser restaurada).
export async function excluirFicha(receitaId: string): Promise<Estado> {
  const s = await exigirCustos()
  if (!s.admin) return { erro: "Só o administrador pode excluir uma ficha técnica (ela vale para todas as casas)." }
  const supabase = await createClient()
  const { data, error } = await supabase.from("receitas").update({ ativo: false }).eq("id", receitaId).eq("tipo", "final").select("id")
  if (error) return { erro: traduzirErro(error) }
  if (!data?.length) return { erro: "Ficha não encontrada." }
  const itens = await supabase.from("itens_cardapio").update({ ativo: false }).eq("receita_id", receitaId).eq("ativo", true)
  if (itens.error) return { erro: traduzirErro(itens.error) }
  revalidatePath("/fichas", "layout")
  revalidatePath("/cmv")
  redirect("/fichas")
}

// Volta a ficha para as listas. Os itens de cardápio continuam desativados: reative no Painel de CMV → Desativados.
export async function restaurarFicha(receitaId: string): Promise<Estado> {
  const s = await exigirCustos()
  if (!s.admin) return { erro: "Só o administrador pode restaurar uma ficha técnica." }
  const supabase = await createClient()
  const { data, error } = await supabase.from("receitas").update({ ativo: true }).eq("id", receitaId).eq("tipo", "final").select("id")
  if (error) return { erro: traduzirErro(error) }
  if (!data?.length) return { erro: "Ficha não encontrada." }
  revalidatePath("/fichas", "layout")
  revalidatePath("/cmv")
  return { ok: "Ficha restaurada. Para voltar ao cardápio, reative o item no Painel de CMV → Desativados." }
}

// Esconder (ou mostrar de novo) a ficha só na casa escolhida: as outras casas não mudam (0053)
async function ocultarNaCasa(receitaId: string, ocultar: boolean): Promise<Estado> {
  const s = await exigirCustos()
  if (!ehGestor(s)) return { erro: "Só o administrador ou o gestor da casa pode esconder uma ficha." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("ocultar_ficha", { p_receita: receitaId, p_estab: s.casa.id, p_ocultar: ocultar })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/fichas", "layout")
  revalidatePath("/alertas")
  revalidatePath("/inicio")
  return { ok: ocultar ? "Ficha escondida nesta casa." : "Ficha de volta à lista desta casa." }
}

export async function esconderFicha(receitaId: string): Promise<Estado> {
  const r = await ocultarNaCasa(receitaId, true)
  if (r?.erro) return r
  redirect("/fichas")
}

export async function mostrarFicha(receitaId: string): Promise<Estado> {
  return ocultarNaCasa(receitaId, false)
}

// ------------------------------------------------------------------ nova ficha (receita final + versão 1 em rascunho)
const esquemaNova = z.object({
  codigo: texto(30).optional(),
  nome: texto(120).min(2, "Informe o nome."),
  categoria_id: z.string().uuid().optional(),
  porcoes: decimal.pipe(z.number().positive("Informe quantas porções a ficha rende.")),
  porcao: texto(80).optional(),
})

export async function criarFicha(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirCustos()
  const v = esquemaNova.safeParse({
    codigo: opcional(dados.get("codigo")), nome: dados.get("nome"), categoria_id: opcional(dados.get("categoria_id")),
    porcoes: dados.get("porcoes"), porcao: opcional(dados.get("porcao")),
  })
  if (!v.success) return { erro: v.error.issues[0].message }
  const supabase = await createClient()
  // código em branco: próximo FT-NNN livre
  let codigo = v.data.codigo?.toUpperCase()
  if (!codigo) {
    const { data } = await supabase.from("receitas").select("codigo").like("codigo", "FT-%")
    const max = Math.max(0, ...((data ?? []) as { codigo: string }[]).map((r) => Number(/^FT-(\d+)$/.exec(r.codigo)?.[1] ?? 0)))
    codigo = `FT-${String(max + 1).padStart(3, "0")}`
  }
  const { data: receita, error } = await supabase.from("receitas").insert({
    codigo, nome: v.data.nome, tipo: "final", categoria_id: v.data.categoria_id ?? null, dimensao_saida: "contagem",
    estabelecimento_id: dados.get("exclusiva") === "on" ? s.casa.id : null,
  }).select("id").single()
  if (error) return { erro: error.code === "23505" ? "Já existe uma ficha com esse nome ou código." : traduzirErro(error) }
  const { error: e2 } = await supabase.from("versoes_receita").insert({
    receita_id: receita.id, numero: 1, rendimento_quantidade: v.data.porcoes, rendimento_unidade: "un",
    porcao_descricao: v.data.porcao ?? null,
  })
  if (e2) return { erro: traduzirErro(e2) }
  revalidatePath("/fichas")
  redirect(`/fichas/${receita.id}/editar`)
}
