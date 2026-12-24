import type { Metadata } from "next"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada } from "@/components/campos"
import Link from "next/link"
import { entrar } from "./actions"
import { LogoMiseo } from "@/components/logo-miseo"

export const metadata: Metadata = { title: "Entrar" }

export default function PaginaLogin() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm items-center px-4">
      <Card className="w-full">
        <CardHeader>
          <LogoMiseo className="mb-4 h-9 w-auto" />
          <CardTitle className="text-xl">Entrar</CardTitle>
          <CardDescription>Fichas técnicas e CMV do Grupo JF+</CardDescription>
        </CardHeader>
        <CardContent>
          <FormAcao acao={entrar} limparAoSalvar={false}>
            <Campo rotulo="E-mail">
              <Entrada name="email" type="email" autoComplete="username" required />
            </Campo>
            <Campo rotulo="Senha">
              <Entrada name="senha" type="password" autoComplete="current-password" required />
            </Campo>
            <BotaoEnviar className="w-full" enviando="Entrando…">Entrar</BotaoEnviar>
          </FormAcao>
          <p className="mt-2 text-center text-sm"><Link href="/login/esqueci" className="inline-flex min-h-11 items-center underline">Esqueci a senha</Link></p>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            <Link href="/termos" className="underline">Termos de Uso</Link> · <Link href="/privacidade" className="underline">Política de Privacidade</Link>
          </p>
        </CardContent>
      </Card>
    </main>
  )
}
