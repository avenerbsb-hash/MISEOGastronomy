import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataHora } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { AreaTexto, Campo, Entrada, Selecao } from "@/components/campos"
import { cancelarSaida, registrarSaida } from "../actions"
import { cortesDaCasa, nomeCorte, qtd, type Controle } from "../comum"

export const metadata: Metadata = { title: "Saídas de porções" }

const MOTIVOS: Record<string, string> = {
  vencimento: "Descarte por validade", perda: "Perda (queda, contaminação, erro de preparo)",
  refeicao_equipe: "Refeição da equipe", cortesia: "Cortesia ou degustação", outro: "Outro",
}

type Saida = { id: string; numero: number; registrado_em: string; corte: string; controle: Controle; gramatura_g: number | null
  quantidade: number; motivo: string; observacao: string; registrado_por: string | null
  cancelada_em: string | null; cancelada_por: string | null; motivo_cancelamento: string | null }

// Saídas que não passam pelo Gibar: cozinha e nutrição registram; nutrição e proprietário cancelam
export default async function Saidas() {
  const s = await exigirFuncao(["cozinha", "nutricao"], true)
  const registra = temFuncao(s, "cozinha", "nutricao")
  const cancela = temFuncao(s, "nutricao") || ehGestor(s)
  const supabase = await createClient()
  const [lista, cortes] = await Promise.all([
    supabase.rpc("saidas_porcionados_lista", { p_estab: s.casa.id, p_dias: 30 }),
    registra ? cortesDaCasa(s.casa.id) : Promise.resolve([]),
  ])
  if (lista.error) return <p className="text-sm text-muted-foreground">As saídas ainda não estão ativas nesta base (migração 0038).</p>
  const saidas = (lista.data ?? []) as Saida[]

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-xl font-semibold">Saídas de porções</h1>
        <p className="text-sm text-muted-foreground">
          Tudo o que sai do estoque sem passar pelo Gibar: descarte por validade, perdas, refeição da equipe, cortesias. O que é vendido baixa sozinho.
        </p>
      </div>

      {registra ? (
        <section className="grid gap-3 rounded-xl border p-4">
          <h2 className="text-base font-semibold">Registrar saída</h2>
          <FormAcao acao={registrarSaida} className="gap-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)]">
              <Campo rotulo="Corte">
                <Selecao name="corte" required defaultValue="" className="h-11">
                  <option value="" disabled>Escolha…</option>
                  {cortes.map((c) => <option key={c.id} value={c.id}>{nomeCorte(c)}</option>)}
                </Selecao>
              </Campo>
              <Campo rotulo="Quantidade">
                <Entrada name="quantidade" required inputMode="decimal" placeholder="porções, un. ou kg" className="h-11" />
              </Campo>
              <Campo rotulo="Motivo">
                <Selecao name="motivo" required defaultValue="perda" className="h-11">
                  {Object.entries(MOTIVOS).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                </Selecao>
              </Campo>
            </div>
            <p className="-mt-1 text-xs text-muted-foreground">Quantidade em porções ou unidades (números inteiros); nos cortes a peso, em kg.</p>
            <Campo rotulo="O que houve e quem autorizou">
              <AreaTexto name="observacao" required minLength={3} maxLength={500} className="min-h-16" />
            </Campo>
            <div><BotaoEnviar className="h-11 px-5" enviando="Registrando…">Registrar saída</BotaoEnviar></div>
          </FormAcao>
        </section>
      ) : null}

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Últimos 30 dias</h2>
        {!saidas.length ? <p className="text-sm text-muted-foreground">Nenhuma saída registrada.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {saidas.map((x) => (
              <li key={x.id} className={cn("grid gap-1 px-3 py-2", x.cancelada_em && "text-muted-foreground")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={cn(x.cancelada_em && "line-through")}>
                    <b>{qtd(x.quantidade, x.controle)}</b> de <b>{nomeCorte({ nome: x.corte, gramatura_g: x.gramatura_g, controle: x.controle })}</b> · {MOTIVOS[x.motivo] ?? x.motivo}
                  </span>
                  <span className="text-xs text-muted-foreground">nº {x.numero} · {dataHora(x.registrado_em)} · {x.registrado_por ?? "—"}</span>
                </div>
                <span className="text-xs">{x.observacao}</span>
                {x.cancelada_em ? (
                  <span className="text-xs text-alta">Cancelada por {x.cancelada_por ?? "—"} em {dataHora(x.cancelada_em)}: {x.motivo_cancelamento}</span>
                ) : cancela ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground hover:underline">Cancelar (lançada por engano)</summary>
                    <FormAcao acao={cancelarSaida.bind(null, x.id)} className="mt-2 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                      <Entrada name="motivo" required minLength={3} maxLength={500} placeholder="Motivo do cancelamento" aria-label="Motivo do cancelamento" className="h-10" />
                      <BotaoEnviar variant="destructive" className="h-10 px-3" enviando="Cancelando…">Cancelar saída</BotaoEnviar>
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
