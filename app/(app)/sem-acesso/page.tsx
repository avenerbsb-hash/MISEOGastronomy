import { obterSessao } from "@/lib/sessao"

// Sem casa: o layout já mostra a mensagem. Com casa mas sem tela para a função (ex.: só inventário, que chega na próxima etapa):
export default async function SemAcesso() {
  const s = await obterSessao()
  if (!s.casa) return null
  return (
    <div className="mx-auto max-w-md rounded-xl border p-6 text-sm">
      <h1 className="mb-2 text-base font-semibold">Nenhuma tela liberada nesta casa</h1>
      <p className="text-muted-foreground">
        Sua função em {s.casa.nome} ainda não tem tela disponível. Se precisar de outro acesso, fale com o administrador.
      </p>
    </div>
  )
}
