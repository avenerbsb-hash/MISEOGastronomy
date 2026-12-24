import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirCustos } from "@/lib/sessao"
import { custoPorUnidade, dataCurta, numero, reais, rotuloUnidade, UNIDADES_POR_DIMENSAO, type Dimensao } from "@/lib/formato"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Entrada, Selecao } from "@/components/campos"
import { buttonVariants } from "@/components/ui/button"
import { registrarCompraAvulsa, validarPreco } from "../insumos/actions"
import { CompraAvulsa } from "@/components/compra-avulsa"
import { Paginacao, paginaValida } from "@/components/paginacao"
import { cn } from "@/lib/utils"
import { hojeSP } from "@/lib/formato"
import { registrarRecebimento, removerLimite, resolverConferencia, salvarLimite } from "./actions"
import { categorias, nomesCategorias, daCasa, todasAsPaginas } from "@/lib/dados"
import { ConferenciaAberta, ConferenciasResolvidas, LimitesConferencia, type Conferencia, type Limite } from "@/components/conferencias"

export const metadata: Metadata = { title: "Compras" }

type Preco = {
  id: string; data_compra: string; quantidade: number; unidade: string; valor_total: number
  custo_unitario_base: number; observacao: string | null; documento_ref: string | null
  insumos: { id: string; nome: string; dimensao: Dimensao } | null
  fornecedores: { nome: string } | null
}
type Nota = {
  id: string; data_compra: string; descricao_original: string; unidade_nota: string; quantidade_nota: number
  valor_total: number; status: "pendente" | "ignorado"; documento_ref: string | null
  insumos: { id: string; nome: string; dimensao: Dimensao } | null
  fornecedores: { nome: string } | null
}

// Compra acima do limite, lida de conferencias_preco com a compra junto
type LinhaConferencia = Pick<Conferencia, "id" | "historico_preco_id" | "insumo_id" | "custo_novo" | "custo_referencia" | "variacao_pct" | "limite_pct" | "criado_em">
type ConferenciaComCompra = LinhaConferencia & { historico_precos: Preco | null }

const POR_PAGINA = 50
const COMPRA = "id, data_compra, quantidade, unidade, valor_total, custo_unitario_base, observacao, documento_ref, insumos(id, nome, dimensao), fornecedores(nome)"
const CONFERENCIA = "id, historico_preco_id, insumo_id, custo_novo, custo_referencia, variacao_pct, limite_pct, criado_em"

const montarConferencia = (c: LinhaConferencia, p: Preco): Conferencia => ({
  ...c, insumo: p.insumos?.nome ?? "—", dimensao: p.insumos?.dimensao ?? "massa",
  data_compra: p.data_compra, fornecedor: p.fornecedores?.nome ?? null, documento_ref: p.documento_ref,
  quantidade: p.quantidade, unidade: p.unidade, valor_total: p.valor_total,
  status: "aberta", justificativa: null, responsavel: null, resolvido_em: null,
})

export default async function Pendencias({ searchParams }: { searchParams: Promise<{ ver?: string; pagina?: string }> }) {
  const s = await exigirCustos()
  const q = await searchParams
  const supabase = await createClient()
  // totais de verdade (a lista vem em páginas)
  const [totalR, altasR] = await Promise.all([
    supabase.from("historico_precos").select("id", { count: "exact", head: true }).eq("estabelecimento_id", s.casa.id).eq("status", "pendente"),
    // conferência de altas (0012), só de compra ainda pendente (a anulada por fora deixa a conferência aberta)
    supabase.from("conferencias_preco").select("id, historico_precos!conferencias_preco_historico_preco_id_fkey!inner(id)", { count: "exact", head: true }).eq("estabelecimento_id", s.casa.id).eq("status", "aberta").eq("historico_precos.status", "pendente"),
  ])
  const comConferencia = !altasR.error
  const total = totalR.count ?? 0
  const altas = altasR.count ?? 0
  const soAltas = comConferencia && q.ver === "altas"
  const totalLista = soAltas ? altas : total
  const pagina = paginaValida(q.pagina, totalLista, POR_PAGINA)
  const de = (pagina - 1) * POR_PAGINA

  // compras da página, cada uma com a sua conferência aberta (alta acima do limite)
  const carregarCompras = async (): Promise<{ lista: Preco[]; conferencias: Map<string, Conferencia>; erro: boolean }> => {
    const conferencias = new Map<string, Conferencia>()
    if (soAltas) {
      const { data, error } = await supabase.from("conferencias_preco")
        .select(`${CONFERENCIA}, historico_precos!conferencias_preco_historico_preco_id_fkey!inner(${COMPRA})`)
        .eq("estabelecimento_id", s.casa.id).eq("status", "aberta").eq("historico_precos.status", "pendente")
        .order("variacao_pct", { ascending: false }).order("id").range(de, de + POR_PAGINA - 1)
      const linhas = ((data ?? []) as unknown as ConferenciaComCompra[]).filter((c) => c.historico_precos)
      for (const { historico_precos: p, ...c } of linhas) conferencias.set(p!.id, montarConferencia(c, p!))
      return { lista: linhas.map((c) => c.historico_precos!), conferencias, erro: !!error }
    }
    const { data, error } = await supabase.from("historico_precos").select(COMPRA)
      .eq("estabelecimento_id", s.casa.id).eq("status", "pendente")
      .order("data_compra", { ascending: false }).order("id").range(de, de + POR_PAGINA - 1)
    const lista = (data ?? []) as unknown as Preco[]
    if (error || !comConferencia || !lista.length) return { lista, conferencias, erro: !!error }
    const { data: abertas, error: erroAbertas } = await supabase.from("conferencias_preco").select(CONFERENCIA)
      .eq("status", "aberta").in("historico_preco_id", lista.map((p) => p.id))
    const porId = new Map(lista.map((p) => [p.id, p]))
    for (const c of (abertas ?? []) as LinhaConferencia[]) conferencias.set(c.historico_preco_id, montarConferencia(c, porId.get(c.historico_preco_id)!))
    // sem saber quais têm alta, não oferece validar
    return erroAbertas ? { lista: [], conferencias, erro: true } : { lista, conferencias, erro: false }
  }
  const [compras, notas, resolvidas, limites, cats, listaInsumos, listaFornecedores] = await Promise.all([
    carregarCompras(),
    supabase.from("itens_importacao")
      .select("id, data_compra, descricao_original, unidade_nota, quantidade_nota, valor_total, status, documento_ref, insumos(id, nome, dimensao), fornecedores(nome)", { count: "exact" })
      .eq("estabelecimento_id", s.casa.id).in("status", ["pendente", "ignorado"]).not("insumo_id", "is", null)
      .order("data_compra", { ascending: false }).limit(200),
    supabase.rpc("conferencias_da_casa", { p_estab: s.casa.id, p_abertas: false, p_limite: 20 }),
    supabase.from("limites_conferencia_preco").select("id, categoria_id, limite_pct").eq("estabelecimento_id", s.casa.id),
    categorias("insumo"),
    todasAsPaginas<{ id: string; nome: string; dimensao: string }>((de, ate) =>
      supabase.from("insumos").select("id, nome, dimensao").eq("ativo", true).or(daCasa(s.casa.id)).order("nome").order("id").range(de, ate)),
    supabase.from("fornecedores").select("id, nome").eq("ativo", true).order("nome"),
  ])
  const { lista: listaPrecos, conferencias } = compras
  const nomesCat = nomesCategorias(cats)
  const opcoesCat = cats.map((c) => ({ id: c.id, nome: nomesCat.get(c.id) ?? c.nome }))
  const listaNotas = (notas.data ?? []) as unknown as Nota[]
  const totalNotas = notas.count ?? listaNotas.length
  const href = (ver: string, n = 1) => {
    const p = new URLSearchParams()
    if (ver) p.set("ver", ver)
    if (n > 1) p.set("pagina", String(n))
    return p.size ? `/pendencias?${p}` : "/pendencias"
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Compras</h1>
        </div>
        <Link href="/pendencias/notas" className={buttonVariants({ className: "h-10 px-4" })}>Importar nota (XML)</Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Lançar compra avulsa</CardTitle>
          <CardDescription>
            Compra sem nota fiscal (feira, mercado, emergência) em {s.casa.nome}. O custo do insumo é atualizado na hora;
            alta acima do limite da casa ou queda grande vai para conferência aqui embaixo.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CompraAvulsa acao={registrarCompraAvulsa} hoje={hojeSP()}
            insumos={(listaInsumos.data ?? []) as { id: string; nome: string; dimensao: Dimensao }[]}
            fornecedores={(listaFornecedores.data ?? []) as { id: string; nome: string }[]} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Compras aguardando validação ({numero(total)})</CardTitle>
          <CardDescription>
            O custo do insumo só muda depois de validado.
            {altas ? ` ${numero(altas)} com preço fora do limite: confira antes de aprovar.` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {altas ? (
            <nav aria-label="Filtrar compras" className="flex flex-wrap gap-1.5 text-sm">
              {[{ ver: "", rotulo: "Todas", n: total }, { ver: "altas", rotulo: "Fora do limite", n: altas }].map((x) => {
                const ativo = soAltas === (x.ver === "altas")
                return (
                  <Link key={x.ver} href={href(x.ver)} aria-current={ativo ? "page" : undefined}
                    className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3", ativo ? "border-foreground bg-foreground text-background" : "hover:bg-muted")}>
                    {x.rotulo} <span className="tabular-nums opacity-70">{numero(x.n)}</span>
                  </Link>
                )
              })}
            </nav>
          ) : null}
          {soAltas ? <p className="text-xs text-muted-foreground">Da maior alta para a maior queda: as das pontas costumam ser erro de peso, embalagem ou unidade.</p> : null}
          {compras.erro || totalR.error ? <p className="text-sm text-destructive">Não foi possível carregar as compras. Atualize a página.</p>
            : listaPrecos.length === 0 ? <p className="text-sm text-muted-foreground">Nada pendente.</p> : null}
          {listaPrecos.map((p) => conferencias.has(p.id) ? (
            <ConferenciaAberta key={p.id} c={conferencias.get(p.id)!} acao={resolverConferencia.bind(null, conferencias.get(p.id)!.id)} />
          ) : (
            <div key={p.id} className="grid gap-2 rounded-lg border p-3">
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span>
                  {p.insumos ? <Link href={`/insumos/${p.insumos.id}`} className="font-medium hover:underline">{p.insumos.nome}</Link> : "—"}
                  {" · "}{dataCurta(p.data_compra)} · {numero(p.quantidade)} {rotuloUnidade(p.unidade)} · {reais(p.valor_total)}
                  {p.fornecedores ? ` · ${p.fornecedores.nome}` : ""}
                </span>
                <span className="font-medium tabular-nums">{custoPorUnidade(p.custo_unitario_base, p.insumos?.dimensao ?? "massa")}</span>
              </div>
              <FormAcao acao={validarPreco.bind(null, p.id)} className="grid-cols-[1fr_auto_auto] items-end">
                <Entrada name="obs" placeholder="Observação (opcional)" aria-label="Observação" />
                <BotaoEnviar name="decisao" value="validar">Validar</BotaoEnviar>
                <BotaoEnviar name="decisao" value="rejeitar" variant="outline">Rejeitar</BotaoEnviar>
              </FormAcao>
            </div>
          ))}
          <Paginacao pagina={pagina} total={totalLista} porPagina={POR_PAGINA} href={(n) => href(soAltas ? "altas" : "", n)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Notas aguardando pesagem ou contagem ({numero(totalNotas)})</CardTitle>
          <CardDescription>
            Itens de peso variável (caixas, peças, ovos, mel). Informe a quantidade real medida no recebimento.
            {totalNotas > listaNotas.length ? ` Mostrando as ${listaNotas.length} mais recentes.` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {listaNotas.length === 0 ? <p className="text-sm text-muted-foreground">Nada aguardando.</p> : null}
          {listaNotas.map((n) => {
            const dim = n.insumos?.dimensao ?? "massa"
            const unidades = UNIDADES_POR_DIMENSAO[dim]
            return (
              <div key={n.id} className="grid gap-2 rounded-lg border p-3">
                <div className="text-sm">
                  <div className="font-medium">{n.insumos?.nome ?? "—"}</div>
                  <div className="text-muted-foreground">
                    {dataCurta(n.data_compra)} · Nota: {numero(n.quantidade_nota)} {n.unidade_nota} de “{n.descricao_original}” · {reais(n.valor_total)}
                    {n.fornecedores ? ` · ${n.fornecedores.nome}` : ""}
                    {n.status === "ignorado" ? " · sem pesagem registrada" : ""}
                  </div>
                </div>
                <FormAcao acao={registrarRecebimento.bind(null, n.id)} className="grid-cols-[1fr_6rem_auto] items-end">
                  <Entrada name="quantidade" inputMode="decimal" required placeholder={dim === "massa" ? "Peso medido" : "Quantidade medida"} aria-label="Quantidade medida" />
                  <Selecao name="unidade" defaultValue={unidades[0].codigo} aria-label="Unidade">
                    {unidades.map((u) => <option key={u.codigo} value={u.codigo}>{u.nome}</option>)}
                  </Selecao>
                  <BotaoEnviar>Registrar</BotaoEnviar>
                </FormAcao>
              </div>
            )
          })}
        </CardContent>
      </Card>
      {comConferencia ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Conferências resolvidas</CardTitle>
              <CardDescription>Últimas 20, com a justificativa e o responsável.</CardDescription>
            </CardHeader>
            <CardContent><ConferenciasResolvidas lista={(resolvidas.data ?? []) as Conferencia[]} /></CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Limite de conferência</CardTitle>
              <CardDescription>Compra com alta acima deste percentual sobre o custo validado fica pendente para conferência em {s.casa.nome}. Queda de mais de 12% também fica (regra igual em todas as casas). Nenhuma compra é rejeitada automaticamente.</CardDescription>
            </CardHeader>
            <CardContent>
              <LimitesConferencia limites={(limites.data ?? []) as Limite[]} categorias={opcoesCat}
                salvar={salvarLimite} remover={(id) => removerLimite.bind(null, id)} />
            </CardContent>
          </Card>
        </div>
      ) : null}
    </div>
  )
}
