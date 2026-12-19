import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { exigirRecebimento } from "@/lib/sessao"
import { dataCurta, dataHora, numero } from "@/lib/formato"
import { BotaoImprimir } from "@/components/botao-imprimir"
import { cn } from "@/lib/utils"
import { AnexarFotosRecebimento } from "./anexar-fotos"

export const metadata: Metadata = { title: "Recebimento de proteínas" }

type Caixa = {
  numero: number; codigo: string; insumo: string; lote_fabricante: string | null; validade_fabricante: string | null
  peso_bruto_g: number; papelao_g: number; peso_liquido_g: number; conservacao: "congelado" | "resfriado"; temperatura_c: number
  temperatura_fora: boolean; decisao: "aceita" | "ressalva" | "recusada"; observacao: string | null; beneficiamento: number | null
}
type Recebimento = {
  id: string; numero: number; nota: string; fornecedor: string | null; observacao: string | null; recebido_em: string
  recebedor: string | null; casa: string; caixas: Caixa[]
}
const kg = (g: number) => `${numero(Number(g) / 1000)} kg`
const grau = (t: number) => `${Number(t) < 0 ? "−" : ""}${numero(Math.abs(Number(t)))} °C`
const DECISAO = { aceita: "Aceita", ressalva: "Com ressalva", recusada: "Recusada" }
const TIPO_FOTO: Record<string, string> = { nf: "Nota", etiqueta: "Etiqueta", balanca: "Balança" }

// Relatório do recebimento (imprimir ou salvar em PDF) com o código de cada caixa
export default async function RecebimentoDetalhe({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ novo?: string; fotos?: string }>
}) {
  await exigirRecebimento()
  const { id } = await params
  const aviso = await searchParams
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound()
  const supabase = await createClient()
  const [{ data }, fotosLidas] = await Promise.all([
    supabase.rpc("recebimento_proteina", { p_id: id }),
    supabase.from("fotos_recebimento").select("id, caminho, tipo, caixa_numero").eq("recebimento_id", id).order("enviada_em"),
  ])
  const r = data as Recebimento | null
  if (!r) notFound()
  const fotos = (fotosLidas.data ?? []) as { id: string; caminho: string; tipo: string; caixa_numero: number | null }[]
  const urls = fotos.length ? (await supabase.storage.from("porcionados").createSignedUrls(fotos.map((f) => f.caminho), 3600)).data ?? [] : []
  const aceitas = r.caixas.filter((c) => c.decisao !== "recusada")
  // fotos exigidas: a nota e, de cada caixa, a etiqueta e a balança
  const temFoto = (tipo: string, caixa: number | null) => fotos.some((f) => f.tipo === tipo && f.caixa_numero === caixa)
  const faltaNf = !temFoto("nf", null)
  const faltam = new Map(r.caixas.map((c) => [c.numero,
    [!temFoto("etiqueta", c.numero) && "etiqueta", !temFoto("balanca", c.numero) && "balança"].filter(Boolean).join(" e ")]))
  const pendentes = (faltaNf ? 1 : 0) + [...faltam.values()].filter(Boolean).length
  const total = aceitas.reduce((a, c) => a + Number(c.peso_liquido_g), 0)

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-5 print:max-w-none">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href="/recebimento" className="text-sm text-muted-foreground hover:underline print:hidden">← Recebimentos</Link>
          <h1 className="text-xl font-semibold">Recebimento nº {r.numero} · NF {r.nota}</h1>
          <p className="text-sm text-muted-foreground">
            {r.casa} · {dataHora(r.recebido_em)}{r.fornecedor ? ` · ${r.fornecedor}` : ""}{r.recebedor ? ` · recebido por ${r.recebedor}` : ""}
          </p>
        </div>
        <span className="print:hidden"><BotaoImprimir>Imprimir ou salvar PDF</BotaoImprimir></span>
      </div>

      {aviso.novo ? (
        <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda print:hidden">
          Recebimento salvo. Escreva o código de cada caixa nela: o açougue digita esse código no beneficiamento.
        </p>
      ) : null}
      {Number(aviso.fotos) > 0 ? (
        <p role="alert" className="rounded-md bg-alta-fundo px-3 py-2 text-sm text-alta print:hidden">
          {aviso.fotos} foto(s) não foram enviadas. Anexe de novo no fim da página.
        </p>
      ) : null}

      {pendentes ? (
        <p role="alert" className="rounded-md bg-alta-fundo px-3 py-2 text-sm font-medium text-alta print:hidden">
          Faltam fotos {[faltaNf && "da nota fiscal", [...faltam.values()].some(Boolean) && "de caixas"].filter(Boolean).join(" e ")}. Anexe no fim da página.
        </p>
      ) : null}

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Caixas</p><p className="text-2xl font-semibold tabular-nums">{r.caixas.length}</p></div>
        <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Aceito (líquido)</p><p className="text-2xl font-semibold tabular-nums">{kg(total)}</p></div>
        <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Recusadas</p>
          <p className={cn("text-2xl font-semibold tabular-nums", r.caixas.length - aceitas.length ? "text-alta" : "")}>{r.caixas.length - aceitas.length}</p></div>
      </div>

      <ul className="grid gap-2">
        {r.caixas.map((c) => (
          <li key={c.numero} className={cn("grid gap-1 rounded-xl border p-3 text-sm break-inside-avoid", c.decisao === "recusada" && "border-alta/50 bg-alta-fundo/40")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded-lg border-2 border-foreground px-2.5 py-1 font-mono text-xl font-bold tracking-wide">{c.codigo}</span>
              <span className={cn("font-semibold", c.decisao === "aceita" && "text-queda", c.decisao === "ressalva" && "text-amber-700 dark:text-amber-400", c.decisao === "recusada" && "text-alta")}>
                {DECISAO[c.decisao]}
              </span>
            </div>
            <p><b>{c.insumo}</b>{c.lote_fabricante ? ` · lote ${c.lote_fabricante}` : ""}{c.validade_fabricante ? ` · validade ${dataCurta(c.validade_fabricante)}` : ""}</p>
            <p className="text-muted-foreground">
              Balança {kg(c.peso_bruto_g)} − papelão {kg(c.papelao_g)} = <b className="text-foreground">{kg(c.peso_liquido_g)}</b>
              {" "}· {c.conservacao} a <span className={c.temperatura_fora ? "font-semibold text-amber-700 dark:text-amber-400" : ""}>{grau(c.temperatura_c)}</span>
            </p>
            {c.observacao ? <p>{c.observacao}</p> : null}
            {c.beneficiamento ? <p className="text-muted-foreground">Beneficiada na produção nº {c.beneficiamento}.</p> : null}
            {faltam.get(c.numero) ? <p className="font-medium text-alta print:hidden">Falta foto: {faltam.get(c.numero)}.</p> : null}
          </li>
        ))}
      </ul>
      {r.observacao ? <p className="text-sm">Observação: {r.observacao}</p> : null}

      <section className="grid gap-2 print:hidden">
        <h2 className="text-base font-semibold">Fotos</h2>
        {!fotos.length ? <p className="text-sm text-muted-foreground">Nenhuma foto.</p> : (
          <ul className="flex flex-wrap gap-2">
            {fotos.map((f, i) => urls[i]?.signedUrl ? (
              <li key={f.id} className="grid gap-1 text-center text-xs text-muted-foreground">
                <a href={urls[i].signedUrl!} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={urls[i].signedUrl!} alt={`Foto: ${TIPO_FOTO[f.tipo] ?? f.tipo}`} className="size-24 rounded-lg border object-cover" />
                </a>
                {TIPO_FOTO[f.tipo] ?? f.tipo}{f.caixa_numero ? ` · caixa ${f.caixa_numero}` : ""}
              </li>
            ) : null)}
          </ul>
        )}
        <AnexarFotosRecebimento recebimento={r.id} caixas={r.caixas.length}
          padrao={faltaNf ? { tipo: "nf" } : (() => { const c = r.caixas.find((x) => faltam.get(x.numero)); return c ? { tipo: temFoto("etiqueta", c.numero) ? "balanca" : "etiqueta", caixa: c.numero } : { tipo: "nf" } })()} />
      </section>
    </div>
  )
}
