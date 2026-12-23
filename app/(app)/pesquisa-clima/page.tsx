import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { inicioDoPapel, obterSessao } from "@/lib/sessao"
import { BotaoEnviar, FormAcao } from "@/components/form-acao"
import { cn } from "@/lib/utils"
import { definirPesquisa } from "./actions"

export const metadata: Metadata = { title: "Pesquisa de clima" }

type CasaPesquisa = { id: string; casa: string; codigo: string | null; aberta: boolean; respostas: number }
type Linha = {
  ordem: number; tipo: "nota" | "escolha"; tema: string; item: string; casa_id: string | null
  valor: number | null; situacao: "ok" | "poucas" | "so_grupo" | "menos_de_3"
}
type Coluna = { id: string | null; nome: string }

const MINIMO = 5
const umaCasa = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const nota = (v: number | null) => (v == null ? "—" : umaCasa.format(v))
const media = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)
const temas = (l: Linha[]) => [...new Set(l.map((x) => x.tema))]
// "MANDA PICANHA -  SHOPPING FLAMBOYANT" → "Manda Picanha"
const curto = (n: string) => {
  const p = n.split(/\s+-\s+/)[0].trim()
  return p === p.toUpperCase() ? p.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : p
}
const cor = (v: number | null) => (v == null ? "text-muted-foreground" : v < 5 ? "bg-alta-fundo text-alta" : v >= 8 ? "bg-queda-fundo text-queda" : "")

// Pesquisa de clima (só administrador, 0047): participação, abrir/encerrar e médias.
// As proteções (mínimo de pessoas, médias só depois de encerrar) são do banco.
export default async function PesquisaClima() {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!s.admin) redirect(inicioDoPapel(s))
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("clima_jf_painel")
  const casas = (data ?? []) as CasaPesquisa[]
  const abertas = casas.filter((c) => c.aberta).length
  const total = casas.reduce((n, c) => n + c.respostas, 0)
  const encerrada = !error && abertas === 0 && total > 0
  const r = encerrada ? await supabase.rpc("clima_jf_resultado") : null
  const linhas = ((r?.data ?? []) as Linha[]).map((l) => ({ ...l, valor: l.valor == null ? null : Number(l.valor) }))

  return (
    <div className="grid max-w-6xl gap-6">
      <div>
        <h1 className="text-xl font-semibold">Pesquisa de clima</h1>
        <p className="text-sm text-muted-foreground">Só administradores veem esta página. As respostas não trazem nome nem data.</p>
      </div>

      {error ? <p className="rounded-lg bg-alta-fundo px-3 py-2 text-sm text-alta">Não foi possível abrir o painel. Se for o primeiro acesso, falta aplicar a migração 0047.</p> : (
        <>
          <section className="grid gap-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Participação</h2>
                <p className="text-sm text-muted-foreground">
                  {total} {total === 1 ? "pessoa respondeu" : "pessoas responderam"} · {abertas ? `aberta em ${abertas} de ${casas.length} casas` : "encerrada em todas as casas"}
                </p>
              </div>
              {abertas ? <Definir abrir={false} rotulo="Encerrar em todas" /> : null}
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {casas.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 rounded-xl border p-4">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{curto(c.casa)}</p>
                    <p className="text-sm tabular-nums">{c.respostas} {c.respostas === 1 ? "resposta" : "respostas"}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className={c.aberta ? "font-medium text-queda" : ""}>{c.aberta ? "Aberta" : "Encerrada"}</span>
                      {c.respostas < MINIMO ? ` · faltam ${MINIMO - c.respostas} para ter resultado` : ""}
                    </p>
                    {c.aberta && c.codigo ? <a href={`/pesquisa-jf.html?c=${c.codigo}`} target="_blank" rel="noreferrer" className="text-xs underline">Abrir o link da casa</a> : null}
                  </div>
                  <Definir id={c.id} abrir={!c.aberta} rotulo={c.aberta ? "Encerrar" : "Abrir"} />
                </li>
              ))}
            </ul>
          </section>

          {abertas ? (
            <p className="rounded-xl border bg-muted/40 p-4 text-sm">
              As médias aparecem aqui quando a pesquisa estiver encerrada em todas as casas. Enquanto há gente respondendo, ver a média mudar poderia revelar o que a última pessoa respondeu.
            </p>
          ) : !total ? (
            <p className="rounded-xl border bg-muted/40 p-4 text-sm">Nenhuma resposta ainda. Abra a pesquisa e divulgue o link de cada casa.</p>
          ) : r?.error ? (
            <p className="rounded-lg bg-alta-fundo px-3 py-2 text-sm text-alta">Não foi possível carregar as médias. Atualize a página.</p>
          ) : <Resultado linhas={linhas} casas={casas} />}
        </>
      )}
    </div>
  )
}

function Definir({ id = "", abrir, rotulo }: { id?: string; abrir: boolean; rotulo: string }) {
  return (
    <FormAcao acao={definirPesquisa} className="shrink-0">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="abrir" value={abrir ? "1" : "0"} />
      <BotaoEnviar variant="outline" enviando="Aguarde…">{rotulo}</BotaoEnviar>
    </FormAcao>
  )
}

function Resultado({ linhas, casas }: { linhas: Linha[]; casas: CasaPesquisa[] }) {
  const notas = linhas.filter((l) => l.tipo === "nota")
  const visiveis = casas.filter((c) => notas.some((l) => l.casa_id === c.id && l.valor != null))
  const escondidas = casas.filter((c) => !visiveis.includes(c))
  const colunas: Coluna[] = [{ id: null, nome: "Grupo" }, ...visiveis.map((c) => ({ id: c.id, nome: curto(c.casa) }))]
  const da = (id: string | null, tema?: string) => notas.filter((l) => l.casa_id === id && l.valor != null && (!tema || l.tema === tema))
  const mediaDe = (id: string | null, tema?: string) => media(da(id, tema).map((l) => l.valor!))
  const escolhas = linhas.filter((l) => l.tipo === "escolha")
  const temasEscolha = temas(escolhas)

  if (!visiveis.length) return <p className="rounded-xl border bg-muted/40 p-4 text-sm">Nenhuma casa chegou a {MINIMO} respostas por pergunta. Com menos que isso, o resultado fica escondido para não expor ninguém.</p>

  return (
    <>
      <section className="grid gap-3">
        <h2 className="text-base font-semibold">Pontos fortes e críticos</h2>
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {colunas.map((c) => {
            const o = da(c.id).sort((a, b) => b.valor! - a.valor!)
            const n = Math.min(3, Math.floor(o.length / 2))
            return (
              <li key={c.id ?? "grupo"} className="grid content-start gap-3 rounded-xl border p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-semibold">{c.nome}</h3>
                  <p className="text-sm text-muted-foreground">média <b className="text-lg tabular-nums text-foreground">{nota(mediaDe(c.id))}</b></p>
                </div>
                {n ? <><Lista titulo="Mais altas" itens={o.slice(0, n)} /><Lista titulo="Mais baixas" itens={o.slice(-n).reverse()} /></> : null}
              </li>
            )
          })}
        </ul>
        {escondidas.length ? (
          <p className="text-xs text-muted-foreground">Sem resultado por ter menos de {MINIMO} respostas: {escondidas.map((c) => curto(c.casa)).join(", ")}. Essas respostas também não entram no grupo.</p>
        ) : null}
      </section>

      <Tabela titulo="Notas por tema" dica="De 0 (muito ruim) a 10 (excelente). Vermelho: abaixo de 5. Verde: 8 ou mais. Traço: menos de 5 pessoas responderam." colunas={colunas}>
        {temas(notas).map((t) => (
          <tbody key={t} className="border-t">
            <tr className="bg-muted/40 font-semibold">
              <th scope="rowgroup" className="sticky left-0 z-10 bg-muted px-3 py-2 text-left font-semibold">{t}</th>
              {colunas.map((c) => <Nota key={c.id ?? "g"} v={mediaDe(c.id, t)} />)}
            </tr>
            {notas.filter((l) => l.tema === t && l.casa_id === null).map((l) => (
              <tr key={l.ordem} className="border-t">
                <th scope="row" className="sticky left-0 z-10 bg-background px-3 py-2 text-left font-normal">{l.item}</th>
                {colunas.map((c) => <Nota key={c.id ?? "g"} v={notas.find((x) => x.ordem === l.ordem && x.casa_id === c.id)?.valor ?? null} />)}
              </tr>
            ))}
          </tbody>
        ))}
      </Tabela>

      {temasEscolha.filter((t) => escolhas.some((l) => l.tema === t && l.situacao !== "so_grupo" && l.casa_id !== null)).map((t) => {
        const doTema = escolhas.filter((l) => l.tema === t)
        const itens = doTema.filter((l) => l.casa_id === null)
        if (t === "Prioridades") itens.sort((a, b) => (b.valor ?? -1) - (a.valor ?? -1))
        return (
          <Tabela key={t} titulo={t === "Prioridades" ? "O que a equipe mais pediu" : t} colunas={colunas}
            dica={t === "Prioridades" ? "% de pessoas que marcaram cada tema. Cada uma marca até três, então a soma passa de 100%." : "% de quem respondeu esta pergunta."}>
            <tbody>
              {itens.map((l) => (
                <tr key={l.ordem} className="border-t">
                  <th scope="row" className="sticky left-0 z-10 bg-background px-3 py-2 text-left font-normal">{l.item}</th>
                  {colunas.map((c) => {
                    const v = doTema.find((x) => x.ordem === l.ordem && x.casa_id === c.id)?.valor
                    return <td key={c.id ?? "g"} className="px-3 py-2 text-right tabular-nums">{v == null ? <span className="text-muted-foreground">—</span> : `${v}%`}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </Tabela>
        )
      })}

      <section className="grid gap-3">
        <div>
          <h2 className="text-base font-semibold">Remuneração e permanência</h2>
          <p className="text-sm text-muted-foreground">Só no total do grupo, com pelo menos 10 pessoas de 2 casas, para não expor ninguém.</p>
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          {temasEscolha.filter((t) => escolhas.some((l) => l.tema === t && l.situacao === "so_grupo")).map((t) => {
            const itens = escolhas.filter((l) => l.tema === t && l.casa_id === null)
            return (
              <div key={t} className="grid content-start gap-3 rounded-xl border p-4">
                <h3 className="text-sm font-semibold">{t}</h3>
                {itens.every((l) => l.situacao === "poucas") ? <p className="text-sm text-muted-foreground">Poucas respostas para mostrar.</p> : (
                  <ul className="grid gap-2 text-sm">
                    {itens.map((l) => (
                      <li key={l.ordem} className="grid gap-1">
                        <span className="flex justify-between gap-2"><span>{l.item}</span><span className="tabular-nums">{l.valor == null ? "menos de 3 pessoas" : `${l.valor}%`}</span></span>
                        <span className="h-1.5 rounded-full bg-muted" aria-hidden><span className="block h-full rounded-full bg-painel" style={{ width: `${l.valor ?? 0}%` }} /></span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </div>
        <p className="text-xs text-muted-foreground">Os comentários escritos não aparecem no painel, porque podem identificar quem escreveu.</p>
      </section>
    </>
  )
}

function Lista({ titulo, itens }: { titulo: string; itens: Linha[] }) {
  return (
    <div className="grid gap-1 text-sm">
      <p className="text-xs font-medium text-muted-foreground">{titulo}</p>
      <ul className="grid gap-1">
        {itens.map((l) => (
          <li key={l.ordem} className="flex items-start justify-between gap-3">
            <span>{l.item}</span><span className={cn("shrink-0 rounded px-1.5 font-semibold tabular-nums", cor(l.valor))}>{nota(l.valor)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Nota({ v }: { v: number | null }) {
  return <td className="px-3 py-2 text-right"><span className={cn("inline-block min-w-10 rounded px-1.5 text-center tabular-nums", cor(v))}>{nota(v)}</span></td>
}

function Tabela({ titulo, dica, colunas, children }: { titulo: string; dica: string; colunas: Coluna[]; children: React.ReactNode }) {
  return (
    <section className="grid min-w-0 gap-2">
      <div>
        <h2 className="text-base font-semibold">{titulo}</h2>
        <p className="text-sm text-muted-foreground">{dica}</p>
      </div>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <td className="sticky left-0 z-10 min-w-40 bg-background px-3 py-2 sm:min-w-64" />
              {colunas.map((c) => <th key={c.id ?? "g"} scope="col" className="min-w-20 px-3 py-2 text-right align-bottom font-semibold">{c.nome}</th>)}
            </tr>
          </thead>
          {children}
        </table>
      </div>
    </section>
  )
}
