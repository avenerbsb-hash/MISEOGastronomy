import type { Metadata } from "next"
import Link from "next/link"
import { ChevronDown } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, podeVerCustos, temFuncao } from "@/lib/sessao"
import { dataCurta, diasAntes, hojeSP, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { VoltarCarnes, nomeCorte, peso, qtd, type Controle } from "./comum"
import { faltaPrimeiraContagem, totalEstoque, type Contagem } from "../proteinas/resumo"

export const metadata: Metadata = { title: "Estoque de porções" }

type Linha = { corte_id: string; corte: string; controle: Controle; gramatura_g: number | null; quantidade: number; peso_g: number | null; lotes: number; proxima_validade: string; vencidas: number }
type Lote = { lote_id: string; codigo: string; corte_id: string; quantidade: number; validade: string; recebido_em: string; producao_numero: number | null }
type Apara = { id: string; peso_g: number; validade: string; recebido_em: string; destinacao: string | null; insumos: { nome: string } | null; producoes_porcionados: { numero: number } | null }

// Estoque de porções da cozinha (nutrição, cozinha e gerência). Aparas sem destinação: nutrição e gerência.
export default async function EstoquePorcoes() {
  const s = await exigirFuncao(["nutricao", "cozinha"], true)
  const veAparas = temFuncao(s, "nutricao") || podeVerCustos(s)
  const supabase = await createClient()
  const [estoque, lotes, aparas, situacao, contagens] = await Promise.all([
    supabase.rpc("estoque_porcoes", { p_estab: s.casa.id }),
    supabase.rpc("lotes_porcoes_saldo", { p_estab: s.casa.id }),
    veAparas
      ? supabase.from("aparas_porcionados").select("id, peso_g, validade, recebido_em, destinacao, insumos(nome), producoes_porcionados(numero)")
          .eq("estabelecimento_id", s.casa.id).is("destinacao", null).order("validade")
      : null,
    supabase.rpc("porcionados_situacao", { p_estab: s.casa.id }),
    supabase.rpc("inventarios_porcionados_lista", { p_estab: s.casa.id, p_limite: 1 }),
  ])
  if (estoque.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const linhas = (estoque.data ?? []) as Linha[]
  const porCorte = new Map<string, Lote[]>()
  for (const l of (lotes.data ?? []) as Lote[]) porCorte.set(l.corte_id, [...(porCorte.get(l.corte_id) ?? []), l])
  const hoje = hojeSP()
  const total = totalEstoque(linhas)
  const semBase = faltaPrimeiraContagem(linhas, contagens.error ? undefined : ((contagens.data ?? []) as Contagem[])[0] ?? null)
  // o que pede atenção vem primeiro: vencido, negativo, vence até depois de amanhã
  const breve = diasAntes(hoje, -2)
  const aviso = (l: Linha) => Number(l.vencidas) > 0 ? { ordem: 0, grave: true, texto: `${qtd(l.vencidas, l.controle)} ${l.controle === "porcao" ? (Number(l.vencidas) === 1 ? "vencida" : "vencidas") : "fora da validade"}` }
    : Number(l.quantidade) < 0 ? { ordem: 1, grave: true, texto: semBase ? "Ainda sem contagem" : "Saiu mais do que entrou" }
    : l.proxima_validade && l.proxima_validade <= breve ? { ordem: 2, grave: false, texto: `Usar primeiro: vence em ${dataCurta(l.proxima_validade)}` }
    : { ordem: 3, grave: false, texto: l.proxima_validade ? `Validade mais próxima: ${dataCurta(l.proxima_validade)}` : "" }
  const ordenadas = linhas.map((l) => ({ l, a: aviso(l) })).sort((x, y) => x.a.ordem - y.a.ordem)
  const listaAparas = (aparas?.data ?? []) as unknown as Apara[]
  const sit = ((situacao.data ?? []) as { baixa_desde: string | null; vendas_ate: string | null; produtos_sem_ligacao: number }[])[0]

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Estoque de porções</h1>
        {linhas.length && !semBase ? <p className="mt-1 text-2xl font-semibold tabular-nums">{numero(total.porcoes)} porções <span className="text-base font-normal text-muted-foreground">· {peso(total.pesoG)} no total</span></p> : null}
      </div>
      {semBase ? (
        <p role="note" className="rounded-xl border border-laranja/50 px-4 py-3 text-sm"><b>Falta a primeira contagem da câmara.</b> Os números abaixo são só o que as vendas já descontaram. Eles passam a valer depois da contagem.</p>
      ) : null}
      {situacao.error ? null : !sit?.baixa_desde ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm">As vendas do Gibar ainda não baixam este estoque (falta definir o dia de início em Vendas ligadas aos pratos).</p>
      ) : (
        <p className="text-sm">
          Vendas descontadas até <b>{sit.vendas_ate ? dataCurta(sit.vendas_ate) : "—"}</b> (chegam do Gibar às 11h do dia seguinte).
          {Number(sit.produtos_sem_ligacao) > 0 && veAparas ? (
            <Link href="/porcionados/vendas" className="ml-1 font-semibold text-alta hover:underline">{numero(sit.produtos_sem_ligacao)} {Number(sit.produtos_sem_ligacao) === 1 ? "produto vendido" : "produtos vendidos"} sem ligação a prato.</Link>
          ) : null}
        </p>
      )}

      {!linhas.length ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nada em estoque.</p> : (
        <section className="grid gap-2">
          <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
            {ordenadas.map(({ l, a }) => (
              <li key={l.corte_id}>
                <details className="group">
                  <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
                    <span className="grid min-w-0 flex-1">
                      <span className="text-[15px] font-semibold leading-snug">{nomeCorte({ nome: l.corte, gramatura_g: l.gramatura_g, controle: l.controle })}</span>
                      <span className={cn("text-xs", a.grave ? "font-semibold text-alta" : a.ordem === 2 ? "font-semibold" : "text-muted-foreground")}>{a.texto}</span>
                    </span>
                    <span className={cn("shrink-0 text-right text-lg font-semibold leading-tight tabular-nums", Number(l.quantidade) < 0 && "text-alta")}>
                      {qtd(l.quantidade, l.controle)}
                      {l.controle !== "peso" && l.peso_g != null ? <span className="block text-xs font-normal text-muted-foreground">{peso(l.peso_g)}</span> : null}
                    </span>
                    <ChevronDown className="size-4 shrink-0 opacity-60 transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <ul className="grid gap-1 bg-muted/40 px-4 py-3 text-sm">
                    {Number(l.quantidade) < 0 ? <li>{semBase ? "Conte este corte para o saldo começar a valer." : "Confira se há produção sem conferir, venda ligada ao prato errado ou saída lançada duas vezes."}</li> : null}
                    {(porCorte.get(l.corte_id) ?? []).map((lt) => (
                      <li key={lt.lote_id} className={cn("flex justify-between gap-3 tabular-nums", lt.validade < hoje && "font-semibold text-alta")}>
                        <span>Lote {lt.codigo}{lt.producao_numero ? <span className="text-muted-foreground"> · produção nº {lt.producao_numero}</span> : null}</span>
                        <span>{qtd(lt.quantidade, l.controle)} · {lt.validade < hoje ? "venceu" : "vence"} {dataCurta(lt.validade)}</span>
                      </li>
                    ))}
                    {!porCorte.get(l.corte_id)?.length ? <li className="text-muted-foreground">Nenhum lote com saldo.</li> : null}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Toque no corte para ver os lotes. O sistema desconta primeiro do lote que vence antes.</p>
        </section>
      )}

      {veAparas ? (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Aparas sem destino</h2>
          <p className="text-xs text-muted-foreground">Ainda não entram no estoque. As que vão para o hambúrguer passam para a lista acima.</p>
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
