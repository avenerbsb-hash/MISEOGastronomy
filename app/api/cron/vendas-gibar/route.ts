// Puxada automática das vendas do GIBAR (Vercel Cron, todo dia às 11h de Brasília).
// Pega os últimos 3 dias fechados de cada casa e grava com o mesmo efeito de "Importar planilha"
// (o período substitui o que já havia). Não usa a chave secreta do Supabase: grava pelas funções
// da migração 0034, que conferem a senha da integração (CRON_SECRET).
import { NextResponse, type NextRequest } from "next/server"
import { createClient } from "@supabase/supabase-js"
import { supabaseUrl, supabaseKey } from "@/lib/supabase/env"
import { entrarGibar, lojasGibar, vendasGibar } from "@/lib/gibar"
import { lojaDaCasa } from "@/lib/vendas-planilha"
import { hojeSP } from "@/lib/formato"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const DIAS = 3
type Casa = { id: string; nome: string; loja_gibar?: string | null }
const somaDias = (s: string, n: number) => new Date(Date.parse(s) + n * 86400000).toISOString().slice(0, 10)

export async function GET(request: NextRequest) {
  const chave = process.env.CRON_SECRET
  if (!chave || chave.length < 32) {
    return NextResponse.json({ erro: "Defina CRON_SECRET (32+ caracteres) na Vercel." }, { status: 500 })
  }
  if (request.headers.get("authorization") !== `Bearer ${chave}`) {
    return NextResponse.json({ erro: "Não autorizado" }, { status: 401 })
  }

  const db = createClient(supabaseUrl(), supabaseKey(), { auth: { persistSession: false, autoRefreshToken: false } })
  const registrar = async (estab: string | null, ok: boolean, mensagem: string) => {
    await db.rpc("registrar_sincronizacao_vendas", { p_chave: chave, p_estab: estab, p_ok: ok, p_mensagem: mensagem })
  }

  const email = process.env.GIBAR_EMAIL
  const senha = process.env.GIBAR_SENHA
  if (!email || !senha) {
    await registrar(null, false, "Faltam GIBAR_EMAIL e GIBAR_SENHA na Vercel.")
    return NextResponse.json({ erro: "Faltam GIBAR_EMAIL e GIBAR_SENHA." }, { status: 500 })
  }

  // últimos dias fechados (ontem e os 2 anteriores), no fuso de São Paulo
  const hoje = hojeSP()
  const fim = somaDias(hoje, -1)
  const inicio = somaDias(hoje, -DIAS)

  const { data: casas, error: errCasas } = await db.rpc("casas_integracao_vendas", { p_chave: chave })
  if (errCasas) {
    return NextResponse.json({ erro: `Banco: ${errCasas.message}. Confira a senha da integração no banco.` }, { status: 500 })
  }

  let token: string
  let lojas: Awaited<ReturnType<typeof lojasGibar>>
  try {
    token = await entrarGibar(email, senha)
    lojas = (await lojasGibar(token)).filter((l) => l.ativa !== false)
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Falha ao entrar no GIBAR."
    await registrar(null, false, msg)
    return NextResponse.json({ erro: msg }, { status: 502 })
  }

  const resultado: { casa: string; loja?: string; ok: boolean; mensagem: string }[] = []
  for (const casa of (casas ?? []) as Casa[]) {
    // pelo código guardado na casa (0059); sem código, pelo nome, só quando não há dúvida
    const achada = lojaDaCasa(casa, lojas, casas as Casa[])
    if (achada.erro) {
      await registrar(casa.id, false, achada.erro)
      resultado.push({ casa: casa.nome, ok: false, mensagem: achada.erro })
      continue
    }
    const loja = achada.loja
    if (!loja) {
      resultado.push({ casa: casa.nome, ok: true, mensagem: "Sem loja no GIBAR" })
      continue
    }
    if (!casa.loja_gibar) await db.rpc("ligar_loja_gibar", { p_chave: chave, p_estab: casa.id, p_codigo: loja.id, p_nome: loja.nome })
    try {
      const linhas = await vendasGibar(token, loja.id, inicio, fim)
      if (!linhas.length) {
        await registrar(casa.id, true, `GIBAR sem vendas de ${inicio} a ${fim} (${loja.nome}).`)
        resultado.push({ casa: casa.nome, loja: loja.nome, ok: true, mensagem: "sem vendas" })
        continue
      }
      const gravar = (quais: typeof linhas) => db.rpc("importar_vendas_integracao", {
        p_chave: chave, p_estab: casa.id, p_arquivo: `GIBAR automático · ${loja.nome}`, p_linhas: quais,
      })
      const { data, error } = await gravar(linhas)
      // um dia veio com menos da metade da venda: grava os outros dias e mantém o que já estava nesse
      if (error?.hint === "queda_vendas") {
        const avisos: string[] = []
        for (const dia of [...new Set(linhas.map((l) => l.data_inicio))].sort()) {
          const r = await gravar(linhas.filter((l) => l.data_inicio === dia))
          if (r.error) avisos.push(r.error.message)
        }
        throw new Error(avisos.join(" ") || error.message)
      }
      if (error) throw new Error(error.message)
      const r = data as { linhas: number; valor_total: number }
      resultado.push({ casa: casa.nome, loja: loja.nome, ok: true, mensagem: `${r.linhas} linhas, R$ ${r.valor_total}` })
    } catch (e) {
      const msg = `${loja.nome}: ${e instanceof Error ? e.message : "erro ao puxar as vendas"}`
      await registrar(casa.id, false, msg)
      resultado.push({ casa: casa.nome, loja: loja.nome, ok: false, mensagem: msg })
    }
  }

  const falhou = resultado.some((r) => !r.ok)
  return NextResponse.json({ inicio, fim, resultado }, { status: falhou ? 207 : 200 })
}
