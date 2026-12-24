"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao, obterSessao, temFuncao } from "@/lib/sessao"
import { traduzirErro } from "@/lib/erros"
import { decimal, opcional, pesoKg } from "@/lib/esquemas"
import type { Estado } from "@/components/form-acao"
import { apagarRascunho } from "../rascunho"
import type { Transferencia } from "./formatos"

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
const LIMITE_FOTO = 5 * 1024 * 1024
const TIPOS_FOTO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }

// "1,5" kg → 1500 g; vazio → null; inválido → NaN
function kgParaG(v: FormDataEntryValue | null): number | null {
  const t = opcional(v)
  if (t === undefined) return null
  const r = pesoKg.safeParse(t)
  return r.success && r.data >= 0 ? Math.round(r.data * 1000) : NaN
}

function inteiro(v: FormDataEntryValue | null): number | null {
  const t = String(v ?? "").trim()
  if (!t) return null
  return /^\d+$/.test(t) ? Number(t) : NaN
}

// Tipo de controle de cada corte (porção, peso ou unidade)
async function controles(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const supabase = await createClient()
  const { data } = await supabase.from("cortes_porcionados").select("id, controle").in("id", ids)
  return new Map(((data ?? []) as { id: string; controle: string }[]).map((c) => [c.id, c.controle]))
}

// Valor digitado → quantidade guardada: peso em kg vira gramas; porção e unidade são inteiras
function lerQtd(v: FormDataEntryValue | null, controle: string | undefined): number | null {
  if (controle === "peso") return kgParaG(v)
  return inteiro(v)
}

// Quantidade e pesagem por corte: qtd_<corte> e peso_<corte> (kg). Em branco = não produzido.
async function lerItensProducao(dados: FormData): Promise<{ itens: { corte_id: string; quantidade: number; peso_total_g: number | null }[]; erro?: string }> {
  const itens: { corte_id: string; quantidade: number; peso_total_g: number | null }[] = []
  const ids = [...dados.keys()].map((k) => new RegExp(`^qtd_(${UUID})$`).exec(k)?.[1]).filter((x): x is string => !!x)
  const tipo = await controles(ids)
  for (const id of ids) {
    const quantidade = lerQtd(dados.get(`qtd_${id}`), tipo.get(id))
    if (quantidade === null || quantidade === 0) continue
    if (Number.isNaN(quantidade)) {
      return { itens, erro: tipo.get(id) === "peso" ? "Peso: use números em kg (ex.: 1,85)." : "Porções e unidades: use números inteiros (ex.: 25)." }
    }
    const peso = tipo.get(id) === "peso" ? null : kgParaG(dados.get(`peso_${id}`))
    if (Number.isNaN(peso)) return { itens, erro: "Pesagem: use números em kg (ex.: 5 ou 4,8)." }
    itens.push({ corte_id: id, quantidade, peso_total_g: peso || null })
  }
  if (!itens.length) return { itens, erro: "Informe a quantidade de pelo menos um corte." }
  return { itens }
}

// Envia as fotos escolhidas para <casa>/<produção>/ e registra cada uma
async function enviarFotosDoForm(casa: string, producao: string, dados: FormData): Promise<string | null> {
  const fotos = dados.getAll("fotos").filter((f): f is File => f instanceof File && f.size > 0)
  if (!fotos.length) return null
  const supabase = await createClient()
  for (const [i, f] of fotos.entries()) {
    const ext = TIPOS_FOTO[f.type]
    if (!ext) return `${f.name}: envie foto em JPG, PNG ou WEBP.`
    if (f.size > LIMITE_FOTO) return `${f.name}: a foto deve ter até 5 MB.`
    const caminho = `${casa}/${producao}/${Date.now()}-${i}.${ext}`
    const { error } = await supabase.storage.from("porcionados").upload(caminho, f, { contentType: f.type, upsert: false })
    if (error) return error.message.includes("Bucket not found") ? "O armazenamento de fotos não está disponível. Avise o administrador." : `Não foi possível enviar a foto: ${error.message}`
    const r = await supabase.rpc("registrar_foto_porcionados", { p_producao: producao, p_caminho: caminho })
    if (r.error) return traduzirErro(r.error)
  }
  return null
}

// Açougue: registra o beneficiamento finalizado (vai para a conferência da nutrição)
export async function registrarProducao(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["acougue"])
  const { itens, erro } = await lerItensProducao(dados)
  if (erro) return { erro }
  const validade = String(dados.get("validade") ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validade)) return { erro: "Informe a validade." }
  const pesoBruto = kgParaG(dados.get("peso_bruto"))
  const aparas = kgParaG(dados.get("aparas"))
  if (Number.isNaN(pesoBruto) || Number.isNaN(aparas)) return { erro: "Pesos: use números em kg (ex.: 12 ou 0,8)." }
  const insumo = opcional(dados.get("insumo_id"))
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("registrar_producao_porcionados", {
    p_estab: s.casa.id, p_insumo: insumo ?? null, p_lote_origem: opcional(dados.get("lote_origem")) ?? null,
    p_peso_bruto_g: pesoBruto, p_validade: validade, p_aparas_g: aparas ?? 0, p_itens: itens,
    p_obs: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  const erroFoto = await enviarFotosDoForm(s.casa.id, data as string, dados)
  revalidatePath("/", "layout")
  await apagarRascunho(s.casa.id, "producao")
  if (erroFoto) return { erro: `Produção registrada, mas a foto não foi: ${erroFoto}` }
  redirect("/porcionados/producao?registrada=1")
}

// Açougue: beneficiamento peça a peça (caixa → peças → cortes de cada peça)
export async function registrarBeneficiamento(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["acougue"])
  if (!dados.getAll("fotos").some((f) => f instanceof File && f.size > 0)) return { erro: "Fotografe a balança com a carne retirada." }
  const validade = String(dados.get("validade") ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validade)) return { erro: "Informe a validade." }
  const n = inteiro(dados.get("pecas"))
  if (!n || Number.isNaN(n) || n > 30) return { erro: "Informe de 1 a 30 peças." }
  const retirada = kgParaG(dados.get("peso_retirada"))
  const plastico = kgParaG(dados.get("plastico"))
  const liquido = kgParaG(dados.get("liquido"))
  if ([retirada, plastico, liquido].some((x) => Number.isNaN(x))) return { erro: "Pesos: use números em kg (ex.: 12 ou 0,8)." }
  const horas = inteiro(dados.get("descongelamento_horas"))
  const ids = [...dados.keys()].map((k) => new RegExp(`^sel_(${UUID})$`).exec(k)?.[1]).filter((x): x is string => !!x)
  const tipo = await controles(ids)
  const pecas = []
  for (let k = 1; k <= n; k++) {
    const pesoPeca = kgParaG(dados.get(`p${k}_peso`))
    const limpeza = kgParaG(dados.get(`p${k}_limpeza`))
    const aparas = kgParaG(dados.get(`p${k}_aparas`))
    if (!pesoPeca || [pesoPeca, limpeza, aparas].some((x) => Number.isNaN(x))) return { erro: `Peça ${k}: confira os pesos (em kg, ex.: 4,8).` }
    const cortes = []
    for (const id of ids) {
      const q = lerQtd(dados.get(`p${k}_q_${id}`), tipo.get(id))
      if (q === null || q === 0) continue
      if (Number.isNaN(q)) return { erro: `Peça ${k}: ${tipo.get(id) === "peso" ? "cortes a peso em kg (ex.: 1,85)" : "porções e unidades em números inteiros"}.` }
      const pt = tipo.get(id) === "peso" ? null : kgParaG(dados.get(`p${k}_pt_${id}`))
      if (Number.isNaN(pt)) return { erro: `Peça ${k}: pesagem em kg (ex.: 4,8).` }
      cortes.push({ corte_id: id, quantidade: q, peso_total_g: pt || null })
    }
    pecas.push({ peso_g: pesoPeca, limpeza_g: limpeza ?? 0, aparas_g: aparas ?? 0, observacao: opcional(dados.get(`p${k}_obs`)) ?? null, cortes })
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("registrar_beneficiamento_porcionados", {
    p_estab: s.casa.id,
    p_dados: {
      codigo_caixa: opcional(dados.get("codigo_caixa")) ?? null, insumo_id: opcional(dados.get("insumo_id")) ?? null,
      lote_origem: opcional(dados.get("lote_origem")) ?? null, peso_retirada_g: retirada,
      descongelamento: opcional(dados.get("descongelamento")) ?? null,
      descongelamento_horas: horas && !Number.isNaN(horas) ? horas : null,
      plastico_g: plastico ?? 0, liquido_g: liquido ?? 0, validade,
      observacao: opcional(dados.get("observacao")) ?? null, pecas,
    },
  })
  if (error) return { erro: traduzirErro(error) }
  const id = data as string
  const erroFoto = await enviarFotosDoForm(s.casa.id, id, dados)
  revalidatePath("/", "layout")
  await apagarRascunho(s.casa.id, "beneficiamento")
  if (erroFoto) return { erro: `Beneficiamento registrado, mas a foto não foi: ${erroFoto}` }
  redirect(`/porcionados/producao/${id}?registrada=1`)
}

// Açougue: corrige a própria produção quando a nutrição pede reconferência
export async function corrigirProducao(producao: string, _: Estado, dados: FormData): Promise<Estado> {
  await exigirFuncao(["acougue"])
  const { itens, erro } = await lerItensProducao(dados)
  if (erro) return { erro }
  const aparas = kgParaG(dados.get("aparas"))
  if (Number.isNaN(aparas)) return { erro: "Aparas: use números em kg (ex.: 0,8)." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("corrigir_producao_porcionados", {
    p_producao: producao, p_itens: itens, p_aparas_g: aparas ?? 0, p_obs: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/", "layout")
  redirect("/porcionados/producao?corrigida=1")
}

// Nutrição: confere item a item (rec_<item>, nc_<item>), aparas recebidas e parecer
export async function conferirProducao(producao: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["nutricao"])
  const supabase = await createClient()
  // tipo de controle de cada item da produção (peso é digitado em kg)
  const { data: linhas } = await supabase.from("producao_porcionados_itens").select("id, cortes_porcionados(controle)").eq("producao_id", producao)
  const tipo = new Map(((linhas ?? []) as unknown as { id: string; cortes_porcionados: { controle: string } | null }[])
    .map((l) => [l.id, l.cortes_porcionados?.controle]))
  const itens: { item_id: string; recebida: number; nao_conformidade: string | null }[] = []
  for (const k of [...dados.keys()]) {
    const m = new RegExp(`^rec_(${UUID})$`).exec(k)
    if (!m) continue
    const n = lerQtd(dados.get(k), tipo.get(m[1]))
    if (n === null) return { erro: "Informe a quantidade recebida de todos os cortes (0 se não recebeu)." }
    if (Number.isNaN(n)) return { erro: tipo.get(m[1]) === "peso" ? "Recebido: use números em kg (ex.: 1,85)." : "Recebido: use números inteiros." }
    itens.push({ item_id: m[1], recebida: n, nao_conformidade: opcional(dados.get(`nc_${m[1]}`)) ?? null })
  }
  const aparas = kgParaG(dados.get("aparas_recebidas"))
  if (Number.isNaN(aparas)) return { erro: "Aparas: use números em kg (ex.: 0,8)." }
  const erroFoto = await enviarFotosDoForm(s.casa.id, producao, dados)
  if (erroFoto) return { erro: erroFoto }
  const { error } = await supabase.rpc("conferir_producao_porcionados", {
    p_producao: producao, p_itens: itens, p_aparas_recebidas_g: aparas, p_parecer: opcional(dados.get("parecer")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  await apagarRascunho(s.casa.id, "conferencia", producao)
  revalidatePath("/", "layout")
  redirect("/porcionados/conferencia?conferida=1")
}

export async function pedirReconferencia(producao: string, _: Estado, dados: FormData): Promise<Estado> {
  await exigirFuncao(["nutricao"])
  const motivo = opcional(dados.get("motivo"))
  if (!motivo) return { erro: "Diga o que precisa ser reconferido." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("solicitar_reconferencia_porcionados", { p_producao: producao, p_motivo: motivo })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/", "layout")
  redirect("/porcionados/conferencia?reconferencia=1")
}

export async function recusarProducao(producao: string, _: Estado, dados: FormData): Promise<Estado> {
  await exigirFuncao(["nutricao"])
  const motivo = opcional(dados.get("motivo"))
  if (!motivo) return { erro: "Informe o motivo da recusa." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("recusar_producao_porcionados", { p_producao: producao, p_motivo: motivo })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/", "layout")
  redirect("/porcionados/conferencia?recusada=1")
}

// Fotos avulsas (açougue na própria produção; nutrição em qualquer produção da casa)
export async function anexarFotos(producao: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["acougue", "nutricao"])
  const erro = await enviarFotosDoForm(s.casa.id, producao, dados)
  if (erro) return { erro }
  revalidatePath(`/porcionados/conferencia/${producao}`)
  revalidatePath(`/porcionados/producao/${producao}`)
  return { ok: "Fotos anexadas." }
}

// Cortes: administrador (todas as casas ou uma) e proprietário (só a casa dele)
export async function salvarCorte(_: Estado, dados: FormData): Promise<Estado> {
  const s = await obterSessao()
  if (!s.casa || !ehGestor(s)) return { erro: "Só o administrador ou o proprietário cadastra cortes." }
  const nome = opcional(dados.get("nome"))
  if (!nome) return { erro: "Informe o nome do corte (ex.: Bife de filé)." }
  const controle = String(dados.get("controle") ?? "porcao")
  if (!["porcao", "peso", "unidade"].includes(controle)) return { erro: "Escolha como o corte é controlado." }
  const textoG = opcional(dados.get("gramatura"))
  const g = textoG && controle !== "peso" ? decimal.safeParse(textoG) : null
  if (g && (!g.success || g.data <= 0)) return { erro: `Gramatura: ${g.success ? "use números em gramas (ex.: 200)." : g.error.issues[0].message}` }
  if (controle === "porcao" && !g) return { erro: "Informe a gramatura da porção em gramas (ex.: 200)." }
  const gramatura = g?.success ? g.data : null
  const escopo = String(dados.get("escopo") ?? "casa")
  if (escopo === "todas" && !s.admin) return { erro: "Só o administrador cadastra cortes para todas as casas." }
  const id = opcional(dados.get("id"))
  const supabase = await createClient()
  const { error } = await supabase.rpc("salvar_corte", {
    p_id: id ?? null, p_nome: nome, p_gramatura_g: gramatura, p_insumo: opcional(dados.get("insumo_id")) ?? null,
    p_estab: escopo === "todas" ? null : s.casa.id, p_ativo: dados.get("ativo") !== "nao", p_controle: controle,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: id ? "Corte atualizado." : "Corte cadastrado." }
}

// ---------------- Fatia 2: baixa pelas vendas, saídas e inventário cego ----------------

// Proprietário: a partir de que dia as vendas do Gibar baixam o estoque de porções
export async function salvarInicioBaixa(_: Estado, dados: FormData): Promise<Estado> {
  const s = await obterSessao()
  if (!s.casa || !ehGestor(s)) return { erro: "Só o administrador ou o proprietário define o início da baixa." }
  const data = String(dados.get("baixa_desde") ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return { erro: "Informe a data de início." }
  const supabase = await createClient()
  const { data: ligados, error } = await supabase.rpc("definir_inicio_baixa_porcionados", { p_estab: s.casa.id, p_data: data })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  const n = Number(ligados ?? 0)
  return { ok: n ? `Início salvo. ${n} produto(s) ligado(s) pelo nome.` : "Início salvo." }
}

// Proprietário: produto do Gibar → prato ("" desfaz, "ignorar" = sem proteína)
export async function vincularVenda(chave: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await obterSessao()
  if (!s.casa || !ehGestor(s)) return { erro: "Só o administrador ou o proprietário liga produtos a pratos." }
  const v = String(dados.get("prato") ?? "")
  if (v && v !== "ignorar" && !new RegExp(`^${UUID}$`).test(v)) return { erro: "Escolha um prato." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("vincular_venda_prato", {
    p_estab: s.casa.id, p_chave: chave, p_prato: v && v !== "ignorar" ? v : null, p_ignorar: v === "ignorar",
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: v === "ignorar" ? "Marcado como sem proteína." : v ? "Ligado." : "Ligação desfeita." }
}

// Proprietário: aceita a diferença do inventário e o saldo passa a ser o contado (0057)
export async function aceitarDiferenca(inventario: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await obterSessao()
  if (!s.casa || !ehGestor(s)) return { erro: "Só o administrador ou o proprietário aceita a diferença." }
  const cortes = dados.getAll("corte").map(String).filter((c) => new RegExp(`^${UUID}$`).test(c))
  if (!cortes.length) return { erro: "Marque pelo menos um corte." }
  const motivo = opcional(dados.get("motivo"))
  if (!motivo || motivo.length < 3) return { erro: "Explique o que houve." }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("aceitar_diferenca_inventario", { p_inventario: inventario, p_cortes: cortes, p_motivo: motivo })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: Number(data) === 1 ? "Diferença aceita. Saldo acertado." : `${Number(data)} diferenças aceitas. Saldo acertado.` }
}

// Proprietário: prato vendido e quanto sai de cada corte (corte_<n> e qtd_<n>)
export async function salvarPrato(_: Estado, dados: FormData): Promise<Estado> {
  const s = await obterSessao()
  if (!s.casa || !ehGestor(s)) return { erro: "Só o administrador ou o proprietário monta os pratos." }
  const nome = opcional(dados.get("nome"))
  if (!nome || nome.length < 2) return { erro: "Informe o nome do prato, igual ao do Gibar." }
  const linhas = [...dados.keys()].filter((k) => /^corte_\d+$/.test(k)).map((k) => ({ corte: String(dados.get(k) ?? ""), valor: dados.get(k.replace("corte_", "qtd_")) }))
    .filter((l) => l.corte || opcional(l.valor))
  if (!linhas.length) return { erro: "Escolha pelo menos um corte." }
  if (linhas.some((l) => !new RegExp(`^${UUID}$`).test(l.corte))) return { erro: "Há uma quantidade sem corte escolhido." }
  if (new Set(linhas.map((l) => l.corte)).size !== linhas.length) return { erro: "O mesmo corte aparece duas vezes. Junte em uma linha só." }
  const tipo = await controles(linhas.map((l) => l.corte))
  const itens: { corte_id: string; quantidade: number }[] = []
  for (const l of linhas) {
    const quantidade = lerQtd(l.valor, tipo.get(l.corte))
    if (!quantidade || Number.isNaN(quantidade)) {
      return { erro: tipo.get(l.corte) === "peso" ? "Quantidade a peso: use kg (ex.: 0,4)." : "Quantidade em porções ou unidades: use números inteiros (ex.: 2)." }
    }
    itens.push({ corte_id: l.corte, quantidade })
  }
  const id = opcional(dados.get("id"))
  const supabase = await createClient()
  const { error } = await supabase.rpc("salvar_prato_porcionados", {
    p_id: id ?? null, p_estab: s.casa.id, p_nome: nome, p_executivo: dados.get("executivo") === "on", p_itens: itens, p_ativo: dados.get("ativo") !== "nao",
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: id ? "Prato atualizado. A baixa das vendas já usa a nova composição." : "Prato cadastrado." }
}

// Nutrição: saída extraordinária (a cozinha não registra: as vendas do Gibar baixam sozinhas)
export async function registrarSaida(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["nutricao"])
  const corte = String(dados.get("corte") ?? "")
  if (!new RegExp(`^${UUID}$`).test(corte)) return { erro: "Escolha o corte." }
  const tipo = await controles([corte])
  const quantidade = lerQtd(dados.get("quantidade"), tipo.get(corte))
  if (!quantidade || Number.isNaN(quantidade)) {
    return { erro: tipo.get(corte) === "peso" ? "Quantidade: use números em kg (ex.: 0,4)." : "Quantidade: use números inteiros (ex.: 2)." }
  }
  const motivo = String(dados.get("motivo") ?? "")
  const observacao = opcional(dados.get("observacao"))
  if (!observacao || observacao.length < 3) return { erro: "Explique a saída (o que houve, quem autorizou)." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("registrar_saida_porcionados", {
    p_estab: s.casa.id, p_corte: corte, p_quantidade: quantidade, p_motivo: motivo, p_observacao: observacao,
    p_confirmar: dados.get("confirmar") === "on",
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  redirect("/porcionados/saidas?registrada=1")
}

// Nutrição ou proprietário: cancela uma saída lançada por engano (fica registrada)
export async function cancelarSaida(saida: string, _: Estado, dados: FormData): Promise<Estado> {
  const motivo = opcional(dados.get("motivo"))
  if (!motivo || motivo.length < 3) return { erro: "Informe o motivo do cancelamento." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("cancelar_saida_porcionados", { p_saida: saida, p_motivo: motivo })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: "Saída cancelada." }
}

// Destino das aparas recebidas (0050): uma vez só; as do hambúrguer entram no estoque
export async function destinarAparas(aparas: string, _: Estado, dados: FormData): Promise<Estado> {
  const destino = String(dados.get("destino") ?? "")
  const observacao = opcional(dados.get("observacao")) ?? null
  if (!destino) return { erro: "Escolha o destino das aparas." }
  if (destino === "descarte" && (!observacao || observacao.length < 3)) return { erro: "Diga por que as aparas foram descartadas." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("destinar_aparas_porcionados", { p_aparas: aparas, p_destino: destino, p_observacao: observacao })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: "Destino salvo." }
}

// Nutrição ou proprietário: receita de massa ou recheio (0051). Linhas corte_<n> e qtd_<n>
export async function salvarPreparo(_: Estado, dados: FormData): Promise<Estado> {
  const s = await obterSessao()
  if (!s.casa || !(temFuncao(s, "nutricao") || ehGestor(s))) return { erro: "Só a nutrição ou o proprietário cadastra os preparos." }
  const nome = opcional(dados.get("nome"))
  if (!nome) return { erro: "Informe o nome do preparo (ex.: Massa de coxinha)." }
  const rendimento = kgParaG(dados.get("rendimento"))
  if (Number.isNaN(rendimento) || rendimento === 0) return { erro: "Rendimento: use números em kg (ex.: 23,5) ou deixe em branco." }
  const linhas = [...dados.keys()].map((k) => /^corte_(\d+)$/.exec(k)?.[1]).filter((n): n is string => !!n)
    .map((n) => ({ corte: String(dados.get(`corte_${n}`) ?? ""), qtd: dados.get(`qtd_${n}`) }))
    .filter((l) => l.corte || String(l.qtd ?? "").trim())
  if (!linhas.length) return { erro: "Informe pelo menos um corte." }
  if (linhas.some((l) => !new RegExp(`^${UUID}$`).test(l.corte))) return { erro: "Há uma quantidade sem corte escolhido." }
  if (new Set(linhas.map((l) => l.corte)).size !== linhas.length) return { erro: "O mesmo corte aparece duas vezes na receita." }
  const tipo = await controles(linhas.map((l) => l.corte))
  const itens = linhas.map((l) => ({ corte_id: l.corte, quantidade: lerQtd(l.qtd, tipo.get(l.corte)) }))
  if (itens.some((i) => !i.quantidade || Number.isNaN(i.quantidade))) {
    return { erro: "Informe a quantidade de cada corte: kg nos cortes a peso (ex.: 1,5), número inteiro nos demais." }
  }
  const id = opcional(dados.get("id"))
  const supabase = await createClient()
  const { error } = await supabase.rpc("salvar_preparo_porcionados", {
    p_id: id ?? null, p_estab: s.casa.id, p_nome: nome, p_rendimento_g: rendimento, p_itens: itens, p_ativo: dados.get("ativo") !== "nao",
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: id ? "Receita atualizada." : "Receita cadastrada." }
}

// Nutrição: lote de massa ou recheio; a carne usada (qtd_<corte>) baixa na hora
export async function registrarLotePreparo(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["nutricao"])
  const preparo = String(dados.get("preparo") ?? "")
  if (!new RegExp(`^${UUID}$`).test(preparo)) return { erro: "Escolha o preparo." }
  const lotes = decimal.safeParse(opcional(dados.get("lotes")) ?? "")
  if (!lotes.success || lotes.data <= 0) return { erro: "Informe quantas receitas foram feitas (ex.: 1 ou 0,5)." }
  const pronto = kgParaG(dados.get("peso_pronto"))
  if (Number.isNaN(pronto)) return { erro: "Peso pronto: use números em kg (ex.: 23,5)." }
  const ids = [...dados.keys()].map((k) => new RegExp(`^qtd_(${UUID})$`).exec(k)?.[1]).filter((x): x is string => !!x)
  const tipo = await controles(ids)
  const itens = ids.map((id) => ({ corte_id: id, quantidade: lerQtd(dados.get(`qtd_${id}`), tipo.get(id)) }))
  if (itens.some((i) => i.quantidade === null || Number.isNaN(i.quantidade))) {
    return { erro: "Informe quanto foi usado de cada corte (0 se não usou): kg nos cortes a peso, número inteiro nos demais." }
  }
  const supabase = await createClient()
  const { error } = await supabase.rpc("registrar_lote_preparo", {
    p_estab: s.casa.id, p_preparo: preparo, p_lotes: lotes.data, p_peso_pronto_g: pronto || null, p_itens: itens,
    p_observacao: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  redirect("/porcionados/preparos?registrado=1")
}

// Nutrição ou proprietário: cancela o lote inteiro e devolve a carne ao estoque
export async function cancelarLotePreparo(lote: string, _: Estado, dados: FormData): Promise<Estado> {
  const motivo = opcional(dados.get("motivo"))
  if (!motivo || motivo.length < 3) return { erro: "Informe o motivo do cancelamento." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("cancelar_lote_preparo", { p_lote: lote, p_motivo: motivo })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: "Lote cancelado. A carne voltou ao estoque." }
}

// Nutrição: envia porções para outra casa (0052). sel_<corte> marcado e qtd_<corte>
export async function enviarTransferencia(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["nutricao"])
  const destino = String(dados.get("destino") ?? "")
  if (!new RegExp(`^${UUID}$`).test(destino)) return { erro: "Escolha a casa de destino." }
  const ids = [...dados.keys()].map((k) => new RegExp(`^sel_(${UUID})$`).exec(k)?.[1]).filter((x): x is string => !!x)
  if (!ids.length) return { erro: "Marque pelo menos um corte." }
  const tipo = await controles(ids)
  const itens = ids.map((id) => ({ corte_id: id, quantidade: lerQtd(dados.get(`qtd_${id}`), tipo.get(id)) }))
  if (itens.some((i) => !i.quantidade || Number.isNaN(i.quantidade))) {
    return { erro: "Informe a quantidade de cada corte: kg nos cortes a peso (ex.: 1,5), número inteiro nos demais." }
  }
  const supabase = await createClient()
  const { error } = await supabase.rpc("enviar_transferencia_porcoes", {
    p_origem: s.casa.id, p_destino: destino, p_itens: itens, p_observacao: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  redirect("/porcionados/transferencias?enviada=1")
}

// Nutrição da casa de destino: o que chegou, qtd_<item>, e o corte daqui quando não há um de mesmo nome (corte_<item>)
export async function receberTransferencia(transferencia: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["nutricao"])
  const supabase = await createClient()
  const lista = await supabase.rpc("transferencias_porcoes_lista", { p_estab: s.casa.id, p_dias: 30 })
  if (lista.error) return { erro: traduzirErro(lista.error) }
  const t = ((lista.data ?? []) as Transferencia[]).find((x) => x.id === transferencia)
  if (!t || t.status !== "enviada") return { erro: "Esta transferência já foi encerrada." }
  const itens = t.itens.map((i) => ({
    item_id: i.id, recebida: lerQtd(dados.get(`qtd_${i.id}`), i.controle), corte_id: opcional(dados.get(`corte_${i.id}`)) ?? null,
  }))
  if (itens.some((i) => i.recebida === null || Number.isNaN(i.recebida))) {
    return { erro: "Informe quanto chegou de cada item (0 se não veio): kg nos cortes a peso, número inteiro nos demais." }
  }
  const { error } = await supabase.rpc("receber_transferencia_porcoes", {
    p_transferencia: transferencia, p_itens: itens, p_observacao: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  redirect("/porcionados/transferencias?recebida=1")
}

// Recusa (destino) ou cancelamento (origem) antes do recebimento: volta ao estoque de quem enviou
export async function devolverTransferencia(transferencia: string, acao: "recusar" | "cancelar", _: Estado, dados: FormData): Promise<Estado> {
  const motivo = opcional(dados.get("motivo"))
  if (!motivo || motivo.length < 3) return { erro: "Informe o motivo." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("devolver_transferencia_porcoes", { p_transferencia: transferencia, p_acao: acao, p_motivo: motivo })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/porcionados", "layout")
  return { ok: acao === "recusar" ? "Recusada. Voltou para a casa que enviou." : "Envio cancelado. Voltou ao estoque." }
}

// Inventário cego: todos os cortes, qtd_<corte> (kg nos cortes a peso)
export async function registrarInventario(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirFuncao(["inventario"])
  const vendasAte = String(dados.get("vendas_ate") ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vendasAte)) return { erro: "Diga até que dia de vendas esta contagem considera." }
  const ids = [...dados.keys()].map((k) => new RegExp(`^qtd_(${UUID})$`).exec(k)?.[1]).filter((x): x is string => !!x)
  const tipo = await controles(ids)
  const itens: { corte_id: string; quantidade: number }[] = []
  for (const id of ids) {
    const q = lerQtd(dados.get(`qtd_${id}`), tipo.get(id))
    if (q === null) return { erro: "Conte todos os cortes. Se não houver nenhum, digite 0." }
    if (Number.isNaN(q)) return { erro: tipo.get(id) === "peso" ? "Cortes a peso: use kg (ex.: 1,85)." : "Porções e unidades: use números inteiros." }
    itens.push({ corte_id: id, quantidade: q })
  }
  const supabase = await createClient()
  const { error } = await supabase.rpc("registrar_inventario_porcionados", {
    p_estab: s.casa.id, p_vendas_ate: vendasAte, p_itens: itens, p_observacao: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  await apagarRascunho(s.casa.id, "inventario")
  revalidatePath("/porcionados", "layout")
  redirect("/porcionados/inventario?enviado=1")
}

// Açougue: acha a caixa recebida pelo código escrito nela (0041). null = sem recebimento registrado.
export type CaixaRecebida = {
  id: string; codigo: string; insumo_id: string; insumo: string; lote_fabricante: string | null; validade_fabricante: string | null
  peso_liquido_g: number; recebido_em: string; nota: string; decisao: "aceita" | "ressalva" | "recusada"; beneficiamento: number | null
}
export async function buscarCaixa(codigo: string): Promise<CaixaRecebida | null> {
  const s = await exigirFuncao(["acougue"])
  const c = String(codigo ?? "").trim()
  if (!c || c.length > 60) return null
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("caixa_recebida", { p_estab: s.casa.id, p_codigo: c })
  if (error || !data) return null
  return data as CaixaRecebida
}
