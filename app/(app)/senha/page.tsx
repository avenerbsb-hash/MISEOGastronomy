import type { Metadata } from "next"
import { FormSenha } from "@/components/form-senha"
import { obterSessao } from "@/lib/sessao"

export const metadata: Metadata = { title: "Trocar senha" }

export default async function TrocarSenha() {
  const s = await obterSessao()
  return (
    <div className="mx-auto grid w-full max-w-md gap-4">
      <div>
        <h1 className="text-xl font-semibold">Trocar senha</h1>
        <p className="text-sm text-muted-foreground">Usuário: {s.email}</p>
      </div>
      <FormSenha />
    </div>
  )
}
