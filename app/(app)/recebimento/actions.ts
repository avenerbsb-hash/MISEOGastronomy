"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirRecebimento } from "@/lib/sessao"
import { traduzirErro } from "@/lib/erros"
import { opcional, pesoKg } from "@/lib/esquemas"
import type { Estado } from "@/components/form-acao"
import { apagarRascunho } from "../rascunho"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const EXTENSAO: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }
export type FotoPedida = { tipo: "nf" | "etiqueta" | "balanca"; caixa: number | null; mime: string; tamanho: number }
export type Envio = { url: string; caminho: string; tipo: FotoPedida["tipo"]; caixa: number | null; indice: number }
export type Resultado = { erro: string } | { id: string; envios: Envio[] }

// "1,5" kg → 1500 g; vazio → null; inválido → NaN
function kgParaG(v: FormDataEntryValue | null): number | null {
  const t = opcional(v)
  if (t === undefined) return null
  const r = pesoKg.safeParse(t)
  return r.success && r.data >= 0 ? Math.round(r.data * 1000) : NaN
}

// Estoque: registra a nota e os produtos; devolve onde enviar cada foto (direto do aparelho ao armazenamento,
// sem passar pelo servidor, que aceita no máximo 4,5 MB por envio)
export async function registrarRecebimento(dados: FormData, fotos: FotoPedida[]): Promise<Resultado> {
  const s = await exigirRecebimento()
  const n = Number(String(dados.get("caixas") ?? ""))
  if (!Number.isInteger(n) || n < 1 || n > 60) return { erro: "Informe de 1 a 60 produtos." }
  // sem leitura automática: as fotos comprovam o que foi digitado (nota; etiqueta e balança de cada produto)
  const tem = (tipo: FotoPedida["tipo"], caixa: number | null) => fotos.some((f) => f.tipo === tipo && f.caixa === caixa)
  if (!tem("nf", null)) return { erro: "Fotografe a nota fiscal." }
  for (let k = 1; k <= n; k++) {
    if (!tem("etiqueta", k)) return { erro: `Produto ${k}: fotografe a etiqueta.` }
    if (!tem("balanca", k)) return { erro: `Produto ${k}: fotografe a balança.` }
  }
  if (fotos.some((f) => !EXTENSAO[f.mime])) return { erro: "Envie fotos em JPG, PNG ou WEBP." }
  if (fotos.some((f) => f.tamanho > 5 * 1024 * 1024)) return { erro: "Cada foto deve ter até 5 MB." }
  const caixas = []
  for (let k = 1; k <= n; k++) {
    const bruto = kgParaG(dados.get(`c${k}_peso`))
    const papelao = kgParaG(dados.get(`c${k}_papelao`))
    if (!bruto || Number.isNaN(bruto) || Number.isNaN(papelao)) return { erro: `Produto ${k}: confira os pesos (em kg, ex.: 20,5).` }
    const t = Number(String(dados.get(`c${k}_temp`) ?? "").replace(",", "."))
    if (!String(dados.get(`c${k}_temp`) ?? "").trim() || !Number.isFinite(t)) return { erro: `Produto ${k}: informe a temperatura.` }
    const conservacao = String(dados.get(`c${k}_conservacao`) ?? "")
    // congelado: a temperatura digitada é abaixo de zero; resfriado: só se marcar "abaixo de zero"
    const temperatura = conservacao === "congelado" || dados.get(`c${k}_negativa`) ? -Math.abs(t) : Math.abs(t)
    const validade = String(dados.get(`c${k}_validade`) ?? "")
    caixas.push({
      insumo_id: opcional(dados.get(`c${k}_insumo`)) ?? null,
      validade_fabricante: /^\d{4}-\d{2}-\d{2}$/.test(validade) ? validade : null,
      peso_bruto_g: bruto, papelao_g: papelao ?? 0, conservacao, temperatura_c: temperatura,
      decisao: opcional(dados.get(`c${k}_decisao`)) ?? null, observacao: opcional(dados.get(`c${k}_obs`)) ?? null,
    })
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("registrar_recebimento_proteina", {
    p_estab: s.casa.id,
    p_dados: {
      nota: opcional(dados.get("nota")) ?? null, fornecedor: opcional(dados.get("fornecedor")) ?? null,
      observacao: opcional(dados.get("observacao")) ?? null, caixas,
    },
  })
  // o banco ainda chama cada linha de "caixa"
  if (error) return { erro: traduzirErro(error).replace(/^Caixa (\d+):/, "Produto $1:") }
  const id = (data as { id: string }).id
  await apagarRascunho(s.casa.id, "recebimento")
  revalidatePath("/", "layout")

  const envios: Envio[] = []
  for (const [i, f] of fotos.slice(0, 200).entries()) {
    const ext = EXTENSAO[f.mime]
    if (!ext || f.tamanho > 5 * 1024 * 1024) continue
    const caminho = `${s.casa.id}/${id}/${Date.now()}-${i}.${ext}`
    const r = await supabase.storage.from("porcionados").createSignedUploadUrl(caminho)
    if (r.error || !r.data) break
    envios.push({ url: r.data.signedUrl, caminho, tipo: f.tipo, caixa: f.caixa, indice: i })
  }
  return { id, envios }
}

// Depois de enviadas, as fotos são registradas no recebimento
export async function confirmarFotos(recebimento: string, fotos: { caminho: string; tipo: FotoPedida["tipo"]; caixa: number | null }[]): Promise<string | null> {
  await exigirRecebimento()
  if (!UUID.test(recebimento)) return "Recebimento inválido."
  const supabase = await createClient()
  for (const f of fotos) {
    const { error } = await supabase.rpc("registrar_foto_recebimento", {
      p_recebimento: recebimento, p_caminho: f.caminho, p_tipo: f.tipo, p_caixa: f.caixa,
    })
    if (error) return traduzirErro(error)
  }
  revalidatePath(`/recebimento/${recebimento}`)
  return null
}

// Na tela do recebimento: pede onde enviar mais fotos
export async function pedirEnvioFotos(recebimento: string, fotos: FotoPedida[]): Promise<Resultado> {
  const s = await exigirRecebimento()
  if (!UUID.test(recebimento)) return { erro: "Recebimento inválido." }
  const supabase = await createClient()
  const envios: Envio[] = []
  for (const [i, f] of fotos.slice(0, 20).entries()) {
    const ext = EXTENSAO[f.mime]
    if (!ext) return { erro: "Envie fotos em JPG, PNG ou WEBP." }
    if (f.tamanho > 5 * 1024 * 1024) return { erro: "Cada foto deve ter até 5 MB." }
    const caminho = `${s.casa.id}/${recebimento}/${Date.now()}-${i}.${ext}`
    const r = await supabase.storage.from("porcionados").createSignedUploadUrl(caminho)
    if (r.error || !r.data) return { erro: r.error?.message.includes("Bucket not found") ? "O armazenamento de fotos ainda não está ativo." : "Não foi possível preparar o envio das fotos." }
    envios.push({ url: r.data.signedUrl, caminho, tipo: f.tipo, caixa: f.caixa, indice: i })
  }
  return { id: recebimento, envios }
}

// Estoque: saída de carne inteira (transferência, funcionários, perda) ou contagem do que há
export async function registrarMovimento(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirRecebimento()
  const insumo = String(dados.get("insumo_id") ?? "")
  if (!UUID.test(insumo)) return { erro: "Escolha o produto." }
  const peso = kgParaG(dados.get("peso"))
  if (peso === null || Number.isNaN(peso)) return { erro: "Informe o peso em kg (ex.: 12,5)." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("registrar_movimento_proteina", {
    p_estab: s.casa.id, p_insumo: insumo, p_tipo: String(dados.get("tipo") ?? ""), p_peso_g: peso, p_obs: opcional(dados.get("observacao")) ?? null,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/", "layout")
  redirect("/recebimento?salvo=1")
}
