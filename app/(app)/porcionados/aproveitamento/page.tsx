import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirGerencia } from "@/lib/sessao"
import { dataCurta, dataHora, hojeSP, percentual, reais } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { Entrada } from "@/components/campos"
import { Button } from "@/components/ui/button"
import { peso, qtd, type Controle } from "../formatos"
import { agrupar, foraDoNormal, somar, type Caixa, type Soma } from "./calculo"

export const metadata: Metadata = { title: "Aproveitamento das proteínas" }

type Perda = { origem: "saida" | "inventario"; motivo: string; corte_id: string; corte: string; controle: Controle
  quantidade: number; peso_g: number | null; valor: number | null; referencia: string | null }

const MOTIVOS: Record<string, string> = {
  vencimento: "Descarte por validade", perda: "Perda no preparo", refeicao_equipe: "Refeição da equipe", cortesia: "Cortesia", outro: "Outro motivo",
  transporte: "Perda no transporte entre casas",
}
const DATA = /^\d{4}-\d{2}-\d{2}$/
const parte = (x: number, total: number) => (total > 0 ? percentual((x / total) * 100) : "—")
const pesoSinal = (g: number) => (g < -0.5 ? "−" : "") + peso(Math.abs(Math.round(g)))

function diasAntes(iso: string, dias: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - dias)
  return d.toISOString().slice(0, 10)
}

// Painel da gerência: como cada proteína foi aproveitada e quanto custou o que se perdeu
export default async function Aproveitamento({ searchParams }: { searchParams: Promise<{ de?: string; ate?: string }> }) {
  const s = await exigirGerencia()
  const sp = await searchParams
  const hoje = hojeSP()
  const ate = sp.ate && DATA.test(sp.ate) ? sp.ate : hoje
  const de = sp.de && DATA.test(sp.de) && sp.de <= ate ? sp.de : diasAntes(ate, 29)
  const supabase = await createClient()
  const [ben, per, aparas] = await Promise.all([
    supabase.rpc("aproveitamento_beneficiamentos", { p_estab: s.casa.id, p_de: de, p_ate: ate }),
    supabase.rpc("perdas_porcoes_periodo", { p_estab: s.casa.id, p_de: de, p_ate: ate }),
    supabase.from("aparas_porcionados").select("peso_g").eq("estabelecimento_id", s.casa.id).is("destinacao", null),
  ])
  if (ben.error || per.error) {
    const falta = [ben.error, per.error].some((e) => e?.code === "PGRST202" || e?.code === "42883")
    return (
      <p className="text-sm text-muted-foreground">
        {falta ? "Não foi possível carregar o aproveitamento. Recarregue a página; se continuar, avise o administrador." : "Não foi possível carregar o aproveitamento. Verifique o período e tente de novo."}
      </p>
    )
  }

  const caixas = (ben.data ?? []) as Caixa[]
  const perdas = (per.data ?? []) as Perda[]
  const t = somar("Total", caixas)
  const saidas = perdas.filter((p) => p.origem === "saida")
  const inventario = perdas.filter((p) => p.origem === "inventario")
  const faltas = inventario.filter((p) => Number(p.quantidade) < 0)
  const soma = (l: Perda[], campo: "peso_g" | "valor") => l.reduce((a, p) => a + Number(p[campo] ?? 0), 0)
  // nada tem preço: "sem custo", para não parecer que a perda foi zero
  const emReais = (l: Perda[]) => (l.length && l.every((p) => p.valor == null) ? "sem custo" : reais(Math.abs(soma(l, "valor"))))
  const porMotivo = Object.keys(MOTIVOS).map((m) => ({ m, itens: saidas.filter((p) => p.motivo === m) })).filter((x) => x.itens.length)
  const revisar = caixas.filter(foraDoNormal)
    .sort((a, b) => Math.abs(Number(b.nao_explicado_g)) / Number(b.peso_g) - Math.abs(Number(a.nao_explicado_g)) / Number(a.peso_g))
  const aparasPendentes = ((aparas.data ?? []) as { peso_g: number }[]).reduce((a, x) => a + Number(x.peso_g), 0)
  const semCusto = t.semCusto + perdas.filter((p) => p.valor == null).length

  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-xl font-semibold">Aproveitamento das proteínas</h1>
        <p className="text-sm text-muted-foreground">
          Quanto de cada peça virou corte, o que se perdeu no caminho e quanto isso custou. De {dataCurta(de)} a {dataCurta(ate)}.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <nav aria-label="Período" className="flex gap-1.5">
          {[7, 30, 90].map((d) => {
            const inicio = diasAntes(hoje, d - 1)
            const ativo = de === inicio && ate === hoje
            return (
              <Link key={d} href={`/porcionados/aproveitamento?de=${inicio}&ate=${hoje}`} aria-current={ativo ? "page" : undefined}
                className={cn("flex h-10 items-center rounded-lg border px-3 text-sm", ativo ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>
                {d} dias
              </Link>
            )
          })}
        </nav>
        <form className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs text-muted-foreground">De<Entrada type="date" name="de" defaultValue={de} max={hoje} required className="w-40" /></label>
          <label className="grid gap-1 text-xs text-muted-foreground">Até<Entrada type="date" name="ate" defaultValue={ate} max={hoje} required className="w-40" /></label>
          <Button type="submit" variant="outline" className="h-10 px-4">Ver</Button>
        </form>
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador rotulo="Rendimento" valor={parte(t.cortes, t.peso)} detalhe={`${peso(t.cortes)} de cortes em ${peso(t.peso)}`} />
        <Indicador rotulo="Não explicado nas peças" valor={t.caixas > 0 && t.semCusto === t.caixas ? "sem custo" : reais(t.valorNaoExplicado)} detalhe={`${pesoSinal(t.naoExplicado)} · ${parte(t.naoExplicado, t.peso)} do peso`}
          alerta={t.peso > 0 && Math.abs(t.naoExplicado) > 0.05 * t.peso} />
        <Indicador rotulo="Saídas sem venda" valor={emReais(saidas)} detalhe={`${peso(soma(saidas, "peso_g"))} em descarte, perda, equipe e cortesia`} />
        <Indicador rotulo="Faltou no inventário" valor={emReais(faltas)} detalhe={inventario[0]?.referencia ?? "Nenhuma diferença apurada no período"} alerta={faltas.length > 0} />
      </dl>

      {semCusto ? (
        <p role="note" className="rounded-md bg-muted px-3 py-2 text-sm">
          {semCusto} registro(s) sem custo ficaram fora dos valores em R$. Falta o preço validado da proteína, a proteína de origem do corte ou o peso médio da unidade.
        </p>
      ) : null}
      {aparasPendentes > 0 ? (
        <p className="text-sm">
          <Link href="/porcionados/aparas" className="font-semibold hover:underline">{peso(aparasPendentes)} de aparas esperando destino.</Link>
        </p>
      ) : null}

      {!caixas.length ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nenhum beneficiamento neste período.</p> : (
        <>
          <Tabela titulo="Por proteína" coluna="Proteína" linhas={agrupar(caixas, (c) => c.proteina ?? "Sem proteína informada")} total={t} />
          <Tabela titulo="Por fornecedor" coluna="Fornecedor" linhas={agrupar(caixas, (c) => c.fornecedor ?? "Sem fornecedor (caixa sem recebimento)")} />
          <Tabela titulo="Por açougueiro" coluna="Açougueiro" linhas={agrupar(caixas, (c) => c.acougueiro ?? "Sem nome")} />

          <section className="grid gap-2">
            <h2 className="text-base font-semibold">Caixas para revisar</h2>
            <p className="text-xs text-muted-foreground">Mais de 5% do peso sem explicação, para mais ou para menos. Abra para ver peça a peça.</p>
            {!revisar.length ? <p className="text-sm text-queda">Nenhuma caixa fora do normal.</p> : (
              <ul className="divide-y rounded-xl border text-sm">
                {revisar.map((c) => (
                  <li key={c.producao_id}>
                    <Link href={`/porcionados/conferencia/${c.producao_id}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 hover:bg-muted/50">
                      <span className="min-w-0"><b>{c.proteina ?? "Proteína não informada"}</b>
                        <span className="block text-xs text-muted-foreground">Produção nº {c.numero} · {dataHora(c.produzido_em)} · {c.acougueiro ?? "—"}</span></span>
                      <span className="text-right font-semibold tabular-nums text-alta">
                        {Number(c.nao_explicado_g) < 0 ? "sobrou " : "faltou "}{peso(Math.abs(Number(c.nao_explicado_g)))}
                        <span className="block text-xs font-normal">{parte(Math.abs(Number(c.nao_explicado_g)), Number(c.peso_g))} do peso{c.custo_g != null ? ` · ${reais(Math.abs(Number(c.nao_explicado_g)) * Number(c.custo_g))}` : ""}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Saídas sem venda, por motivo</h2>
          {!porMotivo.length ? <p className="text-sm text-muted-foreground">Nenhuma saída no período.</p> : (
            <ul className="divide-y rounded-xl border text-sm">
              {porMotivo.map(({ m, itens }) => (
                <li key={m} className="grid gap-1 px-3 py-2">
                  <span className="flex justify-between gap-2"><b>{MOTIVOS[m]}</b><b className="tabular-nums">{emReais(itens)}</b></span>
                  <span className="text-xs text-muted-foreground">{itens.map((p) => `${p.corte}: ${qtd(p.quantidade, p.controle)}`).join(" · ")}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Diferença do último inventário</h2>
          {!inventario.length ? <p className="text-sm text-muted-foreground">Nenhuma diferença apurada no período.</p> : (
            <ul className="divide-y rounded-xl border text-sm">
              {inventario.map((p) => (
                <li key={p.corte_id} className="flex justify-between gap-2 px-3 py-2">
                  <span><b>{p.corte}</b> · {Number(p.quantidade) < 0 ? "faltou" : "sobrou"} {qtd(Math.abs(Number(p.quantidade)), p.controle)}</span>
                  <span className={cn("tabular-nums", Number(p.quantidade) < 0 && "font-semibold text-alta")}>{p.valor == null ? "sem custo" : reais(Math.abs(Number(p.valor)))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <p className="text-xs text-muted-foreground">
        Valores pelo preço validado da proteína na data. Na porção pronta, o custo já considera o rendimento dos últimos 90 dias. Limpeza e aparas fazem parte do corte e não entram como perda sem explicação.
      </p>
    </div>
  )
}

function Indicador({ rotulo, valor, detalhe, alerta = false }: { rotulo: string; valor: string; detalhe: string; alerta?: boolean }) {
  return (
    <div className={cn("rounded-xl border p-3", alerta && "border-alta/40 bg-alta-fundo/40")}>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className={cn("text-xl font-semibold tabular-nums sm:text-2xl", alerta && "text-alta")}>{valor}</dd>
      <dd className="text-xs text-muted-foreground">{detalhe}</dd>
    </div>
  )
}

function Tabela({ titulo, coluna, linhas, total }: { titulo: string; coluna: string; linhas: Soma[]; total?: Soma }) {
  const num = "px-2 py-2 text-right tabular-nums"
  const Celulas = ({ l }: { l: Soma }) => (
    <>
      <td className={num}>{l.caixas}</td>
      <td className={num}>{peso(l.peso)}</td>
      <td className={cn(num, "font-semibold")}>{parte(l.cortes, l.peso)}</td>
      <td className={num}>{parte(l.limpeza, l.peso)}</td>
      <td className={num}>{parte(l.aparas, l.peso)}</td>
      <td className={cn(num, l.peso > 0 && Math.abs(l.naoExplicado) > 0.05 * l.peso && "font-semibold text-alta")}>{pesoSinal(l.naoExplicado)}</td>
      <td className={cn(num, "pr-3")}>{l.semCusto === l.caixas ? "sem custo" : reais(l.valorNaoExplicado)}</td>
    </>
  )
  return (
    <section className="grid gap-2">
      <h2 className="text-base font-semibold">{titulo}</h2>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[44rem] text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-normal">{coluna}</th>
              {["Caixas", "Peso das peças", "Rendimento", "Limpeza", "Aparas", "Não explicado", "Em R$"].map((h) => <th key={h} className="px-2 py-2 text-right font-normal last:pr-3">{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {linhas.map((l) => <tr key={l.nome}><td className="px-3 py-2 font-medium">{l.nome}</td><Celulas l={l} /></tr>)}
          </tbody>
          {total && linhas.length > 1 ? (
            <tfoot className="border-t bg-muted/30"><tr><td className="px-3 py-2 font-semibold">Total</td><Celulas l={total} /></tr></tfoot>
          ) : null}
        </table>
      </div>
    </section>
  )
}
