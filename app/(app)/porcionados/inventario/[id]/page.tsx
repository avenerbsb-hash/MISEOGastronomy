import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao } from "@/lib/sessao"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { AreaTexto, Campo } from "@/components/campos"
import { aceitarDiferenca } from "../../actions"
import { dataCurta, dataHora } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { nomeCorte, qtd, type Controle } from "../../comum"

export const metadata: Metadata = { title: "Resultado do inventário" }

type Linha = { corte_id: string; corte: string; controle: Controle; gramatura_g: number | null; contado: number | null
  esperado: number; diferenca: number; entradas: number; saidas: number; vendas: number }

// Contado × esperado (nutrição e gerência). Esperado = entradas e saídas até a hora da contagem − vendas até o dia considerado.
export default async function ResultadoInventario({ params }: { params: Promise<{ id: string }> }) {
  const s = await exigirFuncao(["nutricao"], true)
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound()
  const supabase = await createClient()
  const [inv, res] = await Promise.all([
    supabase.rpc("inventarios_porcionados_lista", { p_estab: s.casa.id, p_limite: 500 }),
    supabase.rpc("inventario_porcionados_resultado", { p_inventario: id }),
  ])
  const i = ((inv.data ?? []) as { id: string; numero: number; contado_em: string; contador: string | null; vendas_ate: string }[]).find((x) => x.id === id)
  if (!i) notFound()
  const linhas = (res.data ?? []) as Linha[]
  const [{ data: obs }, acertosR] = await Promise.all([
    supabase.from("inventarios_porcoes").select("observacao").eq("id", id).maybeSingle(),
    supabase.from("acertos_inventario").select("corte_id, motivo").eq("inventario_id", id),
  ])
  const aceitas = new Map(((acertosR.data ?? []) as { corte_id: string; motivo: string }[]).map((a) => [a.corte_id, a.motivo]))
  const divergentes = linhas.filter((l) => Number(l.diferenca) !== 0 && !aceitas.has(l.corte_id))
  // só o inventário mais recente acerta o saldo, e só corte que foi contado
  const maisNovo = ((inv.data ?? []) as { id: string }[])[0]?.id === id
  const aceitaveis = divergentes.filter((l) => l.contado != null)
  const diferenca = (l: Linha) => `${Number(l.diferenca) > 0 ? "sobra" : "falta"} de ${qtd(Math.abs(Number(l.diferenca)), l.controle)}`

  return (
    <div className="grid gap-5">
      <div>
        <Link href="/porcionados/inventario" className="text-sm text-muted-foreground hover:underline">← Inventário</Link>
        <h1 className="text-xl font-semibold">Inventário nº {i.numero}</h1>
        <p className="text-sm text-muted-foreground">
          Contado por {i.contador ?? "—"} em {dataHora(i.contado_em)} · vendas consideradas até {dataCurta(i.vendas_ate)}
          {obs?.observacao ? ` · ${obs.observacao}` : ""}
        </p>
      </div>

      {res.error ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">{res.error.message}</p>
      ) : (
        <>
          <p className={cn("rounded-md px-3 py-2 text-sm font-semibold", divergentes.length ? "bg-alta-fundo text-alta" : "bg-queda-fundo text-queda")}>
            {divergentes.length ? `${divergentes.length} corte(s) com diferença sem explicação. Tolerância zero: cada diferença precisa de explicação.`
              : aceitas.size ? "Todas as diferenças foram explicadas e o saldo já foi acertado." : "Tudo bateu com o esperado."}
          </p>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-normal">Corte</th>
                  <th className="px-2 py-2 text-right font-normal">Contado</th>
                  <th className="px-2 py-2 text-right font-normal">Esperado</th>
                  <th className="px-2 py-2 text-right font-normal">Diferença</th>
                  <th className="px-3 py-2 text-left font-normal">Como chegou no esperado</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {linhas.map((l) => {
                  const dif = Number(l.diferenca)
                  return (
                    <tr key={l.corte_id} className={cn(dif !== 0 && !aceitas.has(l.corte_id) && "bg-alta-fundo/40")}>
                      <td className="px-3 py-2 font-medium">{nomeCorte({ nome: l.corte, gramatura_g: l.gramatura_g, controle: l.controle })}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{l.contado == null ? "não contado" : qtd(l.contado, l.controle)}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{qtd(l.esperado, l.controle)}</td>
                      <td className={cn("px-2 py-2 text-right font-semibold tabular-nums", dif < 0 ? "text-alta" : dif > 0 ? "text-alta" : "text-queda")}>
                        {dif === 0 ? "—" : `${dif > 0 ? "+" : "−"}${qtd(Math.abs(dif), l.controle)}`}
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {qtd(l.entradas, l.controle)} recebidos − {qtd(l.saidas, l.controle)} em saídas e acertos − {qtd(l.vendas, l.controle)} vendidos
                        {aceitas.has(l.corte_id) ? <span className="block text-foreground">Aceita: {aceitas.get(l.corte_id)}</span> : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Falta (−) pode ser venda de produto sem ligação ao prato, saída não registrada, porção fora da gramatura ou desvio. Sobra (+) costuma ser produto vendido ligado ao prato errado.
          </p>
          {ehGestor(s) && maisNovo && aceitaveis.length ? (
            <section className="grid gap-3 rounded-xl border p-4">
              <div>
                <h2 className="text-base font-semibold">Aceitar a diferença</h2>
                <p className="text-sm text-muted-foreground">
                  Depois de apurar o que houve, marque os cortes e explique. O saldo passa a ser o contado e a mesma diferença não aparece no próximo inventário.
                  Fica gravado quem aceitou e não dá para desfazer.
                </p>
              </div>
              <FormAcao acao={aceitarDiferenca.bind(null, id)} className="gap-3">
                <ul className="divide-y rounded-xl border">
                  {aceitaveis.map((l) => (
                    <li key={l.corte_id}>
                      <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                        <input type="checkbox" name="corte" value={l.corte_id} className="size-5" />
                        <span><b>{nomeCorte({ nome: l.corte, gramatura_g: l.gramatura_g, controle: l.controle })}</b> · {diferenca(l)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
                <Campo rotulo="O que houve?">
                  <AreaTexto name="motivo" required minLength={3} maxLength={500} className="min-h-20 text-base" placeholder="ex.: duas porções descartadas no sábado sem registro" />
                </Campo>
                <div><BotaoEnviar className="h-11 px-5">Aceitar e acertar o saldo</BotaoEnviar></div>
              </FormAcao>
            </section>
          ) : null}
          {ehGestor(s) && !maisNovo && divergentes.length ? (
            <p className="text-sm text-muted-foreground">Já existe um inventário mais novo. O saldo se acerta sempre pelo mais recente.</p>
          ) : null}
        </>
      )}
    </div>
  )
}
