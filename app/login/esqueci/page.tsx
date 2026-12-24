import type { Metadata } from "next"
import Link from "next/link"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada } from "@/components/campos"
import { LogoMiseo } from "@/components/logo-miseo"
import { pedirRecuperacao } from "../actions"

export const metadata: Metadata = { title: "Esqueci a senha" }

export default async function EsqueciSenha({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const { erro } = await searchParams
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm items-center px-4">
      <Card className="w-full">
        <CardHeader>
          <LogoMiseo className="mb-4 h-9 w-auto" />
          <CardTitle className="text-xl">Esqueci a senha</CardTitle>
          <CardDescription>Enviamos um link para o seu e-mail. Abra o link neste mesmo aparelho e navegador.</CardDescription>
        </CardHeader>
        <CardContent>
          {erro ? <p role="alert" className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">O link venceu ou foi aberto em outro navegador. Peça um novo.</p> : null}
          <FormAcao acao={pedirRecuperacao}>
            <Campo rotulo="E-mail"><Entrada name="email" type="email" autoComplete="username" required className="h-11" /></Campo>
            <BotaoEnviar className="h-11 w-full" enviando="Enviando…">Enviar link</BotaoEnviar>
          </FormAcao>
          <p className="mt-4 text-center text-sm"><Link href="/login" className="inline-flex min-h-11 items-center underline">Voltar para o login</Link></p>
        </CardContent>
      </Card>
    </main>
  )
}
