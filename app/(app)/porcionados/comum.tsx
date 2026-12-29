import Link from "next/link"
import { podeVerCustos, type Sessao } from "@/lib/sessao"
import { cn } from "@/lib/utils"
import { createClient } from "@/lib/supabase/server"
import { campoQtd, kgCampo, nomeCorte, qtdCampo, type Corte } from "./formatos"
export * from "./formatos"
import { Entrada } from "@/components/campos"

// Volta para a tela de onde a pessoa trabalha: o painel (gerência) ou as tarefas do setor
export function VoltarCarnes({ s }: { s: Sessao }) {
  const painel = podeVerCustos(s)
  return (
    <Link href={painel ? "/proteinas" : "/porcionados/inicio"} className="inline-flex min-h-9 items-center text-sm text-muted-foreground hover:underline">
      ← {painel ? "Controle de carnes" : "Minhas tarefas"}
    </Link>
  )
}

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

export type Resumo = {
  id: string; numero: number; status: StatusProducao; produzido_em: string; produzido_por: string; produtor: string | null
  conferente: string | null; conferido_em: string | null; validade: string; cortes: number
  porcoes_produzidas: number; porcoes_recebidas: number | null; motivo_reconferencia: string | null
}

// Cortes que valem na casa (os do grupo e os só da casa)
export async function cortesDaCasa(casa: string, soAtivos = true): Promise<Corte[]> {
  const supabase = await createClient()
  let q = supabase.from("cortes_porcionados").select("id, nome, controle, gramatura_g, insumo_id, estabelecimento_id, ativo")
    .or(`estabelecimento_id.is.null,estabelecimento_id.eq.${casa}`)
  if (soAtivos) q = q.eq("ativo", true)
  const { data } = await q.order("nome").order("gramatura_g")
  return (data ?? []) as Corte[]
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
