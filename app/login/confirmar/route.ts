import { NextResponse, type NextRequest } from "next/server"
import { createClient } from "@/lib/supabase/server"

// Chegada pelo link do e-mail de recuperação: troca o código por uma sessão e abre "Trocar senha"
export async function GET(request: NextRequest) {
  const url = request.nextUrl.clone()
  const codigo = url.searchParams.get("code")
  url.search = ""
  if (codigo) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(codigo)
    if (!error) {
      url.pathname = "/senha"
      return NextResponse.redirect(url)
    }
  }
  url.pathname = "/login/esqueci"
  url.searchParams.set("erro", "1")
  return NextResponse.redirect(url)
}
