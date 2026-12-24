import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, podeVerCustos, temFuncao } from "@/lib/sessao"
import { dataCurta, hojeSP, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { nomeCorte, peso, qtd, type Controle } from "./comum"

export const metadata: Metadata = { title: "Estoque de porções" }

type Linha = { corte_id: string; corte: string; controle: Controle; gramatura_g: number | null; quantidade: number; peso_g: number | null; lotes: number; proxima_validade: string; vencidas: number }
type Lote = { lote_id: string; codigo: string; corte_id: string; quantidade: number; validade: string; recebido_em: string; producao_numero: number | null }
type Apara = { id: string; peso_g: number; validade: string; recebido_em: string; destinacao: string | null; insumos: { nome: string } | null; producoes_porcionados: { numero: number } | null }

// Estoque de porções da cozinha (nutrição, cozinha e gerência). Aparas sem destinação: nutrição e gerência.
export default async function EstoquePorcoes() {
  const s = await exigirFuncao(["nutricao", "cozinha"], true)
  const veAparas = temFuncao(s, "nutricao") || podeVerCustos(s)
  const supabase = await createClient()
  const [estoque, lotes, aparas, situacao] = await Promise.all([
    supabase.rpc("estoque_porcoes", { p_estab: s.casa.id }),
    supabase.rpc("lotes_porcoes_saldo", { p_estab: s.casa.id }),
    veAparas
      ? supabase.from("aparas_porcionados").select("id, peso_g, validade, recebido_em, destinacao, insumos(nome), producoes_porcionados(numero)")
          .eq("estabelecimento_id", s.casa.id).is("destinacao", null).order("validade")
      : null,
    supabase.rpc("porcionados_situacao", { p_estab: s.casa.id }),
  ])
  if (estoque.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const linhas = (estoque.data ?? []) as Linha[]
  const porCorte = new Map<string, Lote[]>()
  for (const l of (lotes.data ?? []) as Lote[]) porCorte.set(l.corte_id, [...(porCorte.get(l.corte_id) ?? []), l])
  const hoje = hojeSP()
  const totalPorcoes = linhas.filter((l) => l.controle === "porcao").reduce((a, l) => a + Number(l.quantidade), 0)
  const totalPeso = linhas.reduce((a, l) => a + Number(l.peso_g ?? 0), 0)
  const listaAparas = (aparas?.data ?? []) as unknown as Apara[]
  const sit = ((situacao.data ?? []) as { baixa_desde: string | null; vendas_ate: string | null; produtos_sem_ligacao: number }[])[0]
  const negativos = linhas.filter((l) => Number(l.quantidade) < 0)

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-xl font-semibold">Estoque de porções</h1>
        <p className="text-sm text-muted-foreground">
          Recebido do açougue, menos as saídas e o que foi vendido, por corte e lote. O consumo sai do lote que vence primeiro.
        </p>
      </div>
      {situacao.error ? null : !sit?.baixa_desde ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">As vendas do Gibar ainda não baixam este estoque (falta definir o início em Baixa pelas vendas).</p>
      ) : (
        <p className="text-sm">
          Vendas baixadas até <b>{sit.vendas_ate ? dataCurta(sit.vendas_ate) : "—"}</b> (chegam do Gibar às 11h do dia seguinte).
          {Number(sit.produtos_sem_ligacao) > 0 ? (
            <Link href="/porcionados/vendas" className="ml-1 font-semibold text-alta hover:underline">{numero(sit.produtos_sem_ligacao)} produto(s) vendido(s) sem ligação a prato.</Link>
          ) : null}
        </p>
      )}
      {negativos.length ? (
        <p role="alert" className="rounded-md bg-alta-fundo px-3 py-2 text-sm text-alta">
          Saldo negativo em {negativos.length} corte(s): saiu mais do que entrou. Confira se há produção sem conferência, venda ligada ao prato errado ou saída duplicada.
        </p>
      ) : null}

      {!linhas.length ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nada em estoque.</p> : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-[34rem] text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 text-left font-normal">Corte</th><th className="px-2 py-2 text-right font-normal">Saldo</th>
                <th className="px-2 py-2 text-right font-normal">Peso</th><th className="px-3 py-2 text-left font-normal">Lotes (validade)</th></tr>
            </thead>
            <tbody className="divide-y">
              {linhas.map((l) => (
                <tr key={l.corte_id} className={cn("align-top", Number(l.quantidade) < 0 && "bg-alta-fundo/40 text-alta")}>
                  <td className="px-3 py-2 font-medium">{nomeCorte({ nome: l.corte, gramatura_g: l.gramatura_g, controle: l.controle })}
                    {Number(l.vencidas) > 0 ? <span className="mt-0.5 block text-xs font-semibold text-alta">{qtd(l.vencidas, l.controle)} vencido(s)</span> : null}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{qtd(l.quantidade, l.controle)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{peso(l.peso_g)}</td>
                  <td className="px-3 py-2">
                    <ul className="flex flex-wrap gap-1.5">
                      {(porCorte.get(l.corte_id) ?? []).map((lt) => (
                        <li key={lt.lote_id} title={lt.producao_numero ? `Produção nº ${lt.producao_numero}` : undefined}
                          className={cn("rounded-full border px-2 py-0.5 text-xs tabular-nums", lt.validade < hoje && "border-alta bg-alta-fundo text-alta")}>
                          {lt.codigo}: {l.controle === "peso" ? peso(lt.quantidade) : numero(lt.quantidade)} · {dataCurta(lt.validade)}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t bg-muted/30 font-semibold">
              <tr><td className="px-3 py-2">Total</td><td className="px-2 py-2 text-right tabular-nums">{numero(totalPorcoes)} porções</td>
                <td className="px-2 py-2 text-right tabular-nums">{peso(totalPeso)}</td><td /></tr>
            </tfoot>
          </table>
        </div>
      )}

      {veAparas ? (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Aparas sem destinação</h2>
          <p className="text-xs text-muted-foreground">Ficam separadas e não têm baixa pelas vendas. Aparas com destino (ex.: hambúrguer) são cortes a peso e aparecem na tabela acima.</p>
          <Link href="/porcionados/aparas" className="w-fit text-sm font-semibold hover:underline">Definir o destino das aparas</Link>
          {!listaAparas.length ? <p className="text-sm text-muted-foreground">Nenhuma apara pendente.</p> : (
            <ul className="divide-y rounded-xl border text-sm">
              {listaAparas.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span><b>{peso(a.peso_g)}</b>{a.insumos?.nome ? ` · ${a.insumos.nome}` : ""}{a.producoes_porcionados ? ` · produção nº ${a.producoes_porcionados.numero}` : ""}</span>
                  <span className={cn("text-xs tabular-nums", a.validade < hoje ? "font-semibold text-alta" : "text-muted-foreground")}>validade {dataCurta(a.validade)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  )
}
