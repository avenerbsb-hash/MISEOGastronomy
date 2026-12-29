import type { Metadata } from "next"
import { ListChecks, Plus } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataHora, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Entrada } from "@/components/campos"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"
import { cancelarLotePreparo } from "../actions"
import { VoltarCarnes, nomeCorte, peso, qtd, type Controle } from "../comum"

export const metadata: Metadata = { title: "Massas e recheios" }

type Lote = { id: string; numero: number; preparo: string; lotes: number; peso_pronto_g: number | null; rendimento_previsto_g: number | null
  observacao: string | null; registrado_em: string; registrado_por: string | null
  cancelada_em: string | null; cancelada_por: string | null; motivo_cancelamento: string | null
  itens: { nome: string; controle: Controle; gramatura_g: number | null; quantidade: number; prevista: number | null }[] | null }

// Carne que vai em massas e recheios: baixa quando o lote é feito, não pela venda (0051)
export default async function Preparos({ searchParams }: { searchParams: Promise<{ registrado?: string }> }) {
  const s = await exigirFuncao(["nutricao"], true)
  const aviso = await searchParams
  const registra = temFuncao(s, "nutricao")
  const cadastra = registra || ehGestor(s)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("lotes_preparo_lista", { p_estab: s.casa.id, p_dias: 30 })
  if (error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const lotes = (data ?? []) as Lote[]

  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Massas e recheios</h1>
        <p className="text-sm text-muted-foreground">
          Coxinha, croqueta, pastel, feijoada: a carne sai do estoque quando o lote é feito, e não quando o item é vendido.
        </p>
      </div>

      {aviso.registrado ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Lote registrado. O estoque já baixou.</p> : null}
      <GrupoAcoes>
        {registra ? <AcaoGrande href="/porcionados/preparos/novo" tom="principal" icone={<Plus />} rotulo="Registrar lote" descricao="O que foi feito e quanta carne usou" /> : null}
        {cadastra ? <AcaoGrande href="/porcionados/preparos/receitas" icone={<ListChecks />} rotulo="Receitas dos preparos" descricao="Quanto de cada corte entra em 1 receita" /> : null}
      </GrupoAcoes>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Últimos 30 dias</h2>
        {!lotes.length ? <p className="text-sm text-muted-foreground">Nenhum lote registrado.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {lotes.map((l) => (
              <li key={l.id} className={cn("grid gap-1 px-3 py-2.5", l.cancelada_em && "text-muted-foreground")}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <b className={cn(l.cancelada_em && "line-through")}>{l.preparo} · {numero(l.lotes)} {Number(l.lotes) === 1 ? "receita" : "receitas"}</b>
                  <span className="text-xs text-muted-foreground">nº {l.numero} · {dataHora(l.registrado_em)} · {l.registrado_por ?? "—"}</span>
                </div>
                <ul className="grid gap-0.5">
                  {(l.itens ?? []).map((i) => (
                    <li key={nomeCorte(i)} className="flex justify-between gap-3">
                      <span>{nomeCorte(i)}</span>
                      <span className="text-right tabular-nums">
                        {qtd(i.quantidade, i.controle)}
                        {i.prevista != null && Number(i.prevista) !== Number(i.quantidade) ? <span className="text-xs text-muted-foreground"> (receita: {qtd(i.prevista, i.controle)})</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
                {l.peso_pronto_g ? (
                  <span className="text-xs">Pronto: {peso(l.peso_pronto_g)}{l.rendimento_previsto_g ? ` (receita: ${peso(l.rendimento_previsto_g)})` : ""}</span>
                ) : null}
                {l.observacao ? <span className="text-xs">{l.observacao}</span> : null}
                {l.cancelada_em ? (
                  <span className="text-xs text-alta">Cancelado por {l.cancelada_por ?? "—"} em {dataHora(l.cancelada_em)}: {l.motivo_cancelamento}</span>
                ) : cadastra ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground hover:underline">Cancelar (lançado por engano)</summary>
                    <FormAcao acao={cancelarLotePreparo.bind(null, l.id)} className="mt-2 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                      <Entrada name="motivo" required minLength={3} maxLength={500} placeholder="Motivo do cancelamento" aria-label="Motivo do cancelamento" className="h-10" />
                      <BotaoEnviar variant="destructive" className="h-10 px-3" enviando="Cancelando…">Cancelar lote</BotaoEnviar>
                    </FormAcao>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
