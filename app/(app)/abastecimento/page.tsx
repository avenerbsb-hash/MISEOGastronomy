import { obterSessao } from "@/lib/sessao"
import { operar } from "./actions"
import Painel from "./painel"

export default async function Page({ searchParams }: { searchParams: Promise<{ setor?: string }> }) {
  const { casa } = await obterSessao()
  if (!casa) return null
  const setor = (await searchParams).setor === "ceasa" ? "ceasa" : "bar"
  const resposta = await operar(casa.id, setor, "ler")
  if (resposta.erro) return <p role="alert">{resposta.erro}</p>
  return <Painel key={casa.id + setor} casa={casa} setor={setor} inicial={resposta.data} />
}
