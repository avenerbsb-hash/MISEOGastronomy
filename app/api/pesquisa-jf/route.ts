import { createClient } from "@supabase/supabase-js"
import { supabaseKey, supabaseUrl } from "@/lib/supabase/env"

// Pesquisa de clima: sem login. Usa um cliente SEM sessão de propósito: mesmo que a pessoa
// esteja logada no MISEO neste aparelho, o envio não vai ligado à conta dela.
// O banco confere o código do link (migração 0046).
export const dynamic = "force-dynamic"

const banco = () => createClient(supabaseUrl(), supabaseKey(), { auth: { persistSession: false, autoRefreshToken: false } })
const responder = (corpo: object, status = 200) => Response.json(corpo, { status, headers: { "cache-control": "no-store" } })
const STATUS: Record<string, number> = { fechada: 410, limite: 429, invalida: 400 }

export async function GET(request: Request) {
  const codigo = new URL(request.url).searchParams.get("c") ?? ""
  if (!codigo || codigo.length > 40) return responder({ motivo: "fechada" }, 410)
  const { data, error } = await banco().rpc("clima_jf_casa", { p_codigo: codigo })
  if (error) return responder({ motivo: "erro" }, 502)
  return data ? responder({ casa: data }) : responder({ motivo: "fechada" }, 410)
}

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return responder({ motivo: "invalida" }, 415)
  if (request.headers.get("sec-fetch-site") === "cross-site") return responder({ motivo: "invalida" }, 403)
  const texto = await request.text()
  if (texto.length > 20000) return responder({ motivo: "invalida" }, 413)
  let envio: { codigo?: unknown; id?: unknown; answers?: unknown } | null
  try {
    envio = JSON.parse(texto)
  } catch {
    return responder({ motivo: "invalida" }, 400)
  }
  const { codigo, id, answers } = envio ?? {}
  if (typeof codigo !== "string" || typeof id !== "string" || !answers || typeof answers !== "object" || Array.isArray(answers)) {
    return responder({ motivo: "invalida" }, 400)
  }
  const { data, error } = await banco().rpc("receber_clima_jf", { p_codigo: codigo, p_id: id, p_dados: answers })
  if (error) return responder({ motivo: "erro" }, 502)
  return data === "ok" ? responder({ ok: true }) : responder({ motivo: data }, STATUS[String(data)] ?? 400)
}
