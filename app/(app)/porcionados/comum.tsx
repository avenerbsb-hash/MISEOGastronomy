import { cn } from "@/lib/utils"
import { numero } from "@/lib/formato"
import { createClient } from "@/lib/supabase/server"
import { Entrada } from "@/components/campos"

export type StatusProducao = "aguardando" | "reconferencia" | "recebida" | "recebida_com_divergencia" | "recusada"

const STATUS: Record<StatusProducao, { rotulo: string; classe: string }> = {
  aguardando: { rotulo: "Aguardando conferência", classe: "bg-muted text-foreground" },
  reconferencia: { rotulo: "Reconferência pedida", classe: "bg-alta-fundo text-alta" },
  recebida: { rotulo: "Recebida", classe: "bg-queda-fundo text-queda" },
  recebida_com_divergencia: { rotulo: "Recebida com divergência", classe: "bg-alta-fundo text-alta" },
  recusada: { rotulo: "Recusada", classe: "bg-alta-fundo text-alta" },
}

export function SeloStatus({ status }: { status: string }) {
  const s = STATUS[status as StatusProducao] ?? { rotulo: status, classe: "bg-muted" }
  return <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", s.classe)}>{s.rotulo}</span>
}

// gramas → "4,8 kg" (ou "600 g" abaixo de 1 kg)
export function peso(g: number | null | undefined): string {
  if (g == null) return "—"
  return Number(g) >= 1000 ? `${numero(Number(g) / 1000)} kg` : `${numero(Number(g))} g`
}

// gramas → valor em kg para preencher campo ("4,8")
export function kgCampo(g: number | null | undefined): string {
  return g == null ? "" : String(Number(g) / 1000).replace(".", ",")
}

export type Resumo = {
  id: string; numero: number; status: StatusProducao; produzido_em: string; produzido_por: string; produtor: string | null
  conferente: string | null; conferido_em: string | null; validade: string; cortes: number
  porcoes_produzidas: number; porcoes_recebidas: number | null; motivo_reconferencia: string | null
}

// porcao: porções de gramatura fixa · peso: gramas · unidade: unidades (gramatura = peso médio, opcional)
export type Controle = "porcao" | "peso" | "unidade"
export type Corte = { id: string; nome: string; controle: Controle; gramatura_g: number | null; insumo_id: string | null; estabelecimento_id: string | null; ativo: boolean }

// Cortes que valem na casa (os do grupo e os só da casa)
export async function cortesDaCasa(casa: string, soAtivos = true): Promise<Corte[]> {
  const supabase = await createClient()
  let q = supabase.from("cortes_porcionados").select("id, nome, controle, gramatura_g, insumo_id, estabelecimento_id, ativo")
    .or(`estabelecimento_id.is.null,estabelecimento_id.eq.${casa}`)
  if (soAtivos) q = q.eq("ativo", true)
  const { data } = await q.order("nome").order("gramatura_g")
  return (data ?? []) as Corte[]
}

export function nomeCorte(c: { nome: string; gramatura_g: number | null; controle?: Controle }): string {
  if (c.controle === "peso") return `${c.nome} (a peso)`
  if (c.controle === "unidade") return `${c.nome} (unidade)`
  return `${c.nome} ${numero(c.gramatura_g)} g`
}

// Quantidade na unidade do corte: "24 porções", "1,85 kg", "40 un."
export function qtd(q: number | null | undefined, controle: Controle | undefined): string {
  if (q == null) return "—"
  if (controle === "peso") return peso(q)
  if (controle === "unidade") return `${numero(q)} un.`
  return `${numero(q)} ${Number(q) === 1 ? "porção" : "porções"}`
}

// Rótulo e dica do campo de quantidade
export function campoQtd(controle: Controle): { rotulo: string; dica: string; modo: "numeric" | "decimal" } {
  if (controle === "peso") return { rotulo: "kg", dica: "ex.: 1,85", modo: "decimal" }
  if (controle === "unidade") return { rotulo: "unid.", dica: "0", modo: "numeric" }
  return { rotulo: "porções", dica: "0", modo: "numeric" }
}

// Valor guardado → valor do campo (peso em kg)
export function qtdCampo(q: number | null | undefined, controle: Controle): string {
  if (q == null) return ""
  return controle === "peso" ? kgCampo(q) : String(q)
}

// Endereços temporários (1 h) das fotos de uma produção, no bucket privado
export async function fotosDaProducao(producao: string): Promise<{ id: string; url: string }[]> {
  const supabase = await createClient()
  const { data } = await supabase.from("fotos_porcionados").select("id, caminho").eq("producao_id", producao).order("enviada_em")
  const fotos = (data ?? []) as { id: string; caminho: string }[]
  if (!fotos.length) return []
  const { data: urls } = await supabase.storage.from("porcionados").createSignedUrls(fotos.map((f) => f.caminho), 3600)
  return fotos.map((f, i) => ({ id: f.id, url: urls?.[i]?.signedUrl ?? "" })).filter((f) => f.url)
}

export function Fotos({ fotos }: { fotos: { id: string; url: string }[] }) {
  if (!fotos.length) return <p className="text-sm text-muted-foreground">Nenhuma foto.</p>
  return (
    <ul className="flex flex-wrap gap-2">
      {fotos.map((f) => (
        <li key={f.id}>
          <a href={f.url} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.url} alt="Foto da produção" className="size-28 rounded-lg border object-cover" />
          </a>
        </li>
      ))}
    </ul>
  )
}

// Linhas de cortes do formulário do açougue: quantidade na unidade do corte e pesagem opcional (porção e unidade)
export function LinhasCortes({ cortes, valores }: {
  cortes: Corte[]
  valores?: Map<string, { quantidade: number; peso_total_g: number | null }>
}) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="grid grid-cols-[minmax(0,1fr)_6rem_6rem] gap-2 border-b bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        <span>Corte</span><span className="text-center">Quantidade</span><span className="text-center">Pesagem (kg)</span>
      </div>
      <ul className="divide-y">
        {cortes.map((c) => {
          const f = campoQtd(c.controle)
          const v = valores?.get(c.id)
          return (
            <li key={c.id} className="grid grid-cols-[minmax(0,1fr)_6rem_6rem] items-center gap-2 px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{nomeCorte(c)}</span>
                <span className="block text-xs text-muted-foreground">em {f.rotulo}</span>
              </span>
              <Entrada name={`qtd_${c.id}`} inputMode={f.modo} placeholder={f.dica} defaultValue={v ? qtdCampo(v.quantidade, c.controle) : ""}
                aria-label={`Quantidade em ${f.rotulo}: ${nomeCorte(c)}`} className="h-11 text-center" />
              {c.controle === "peso" ? <span className="text-center text-xs text-muted-foreground">—</span> : (
                <Entrada name={`peso_${c.id}`} inputMode="decimal" placeholder="opcional" defaultValue={kgCampo(v?.peso_total_g)}
                  aria-label={`Pesagem total em kg: ${nomeCorte(c)}`} className="h-11 text-center" />
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
