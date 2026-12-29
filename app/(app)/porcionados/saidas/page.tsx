import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataHora } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Plus } from "lucide-react"
import { Entrada } from "@/components/campos"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"
import { cancelarSaida } from "../actions"
import { VoltarCarnes, nomeCorte, qtd, type Controle } from "../comum"

export const metadata: Metadata = { title: "Perdas e saídas" }

const MOTIVOS: Record<string, string> = {
  vencimento: "Descarte por validade", perda: "Perda (queda, contaminação, erro de preparo)",
  refeicao_equipe: "Refeição da equipe", cortesia: "Cortesia ou degustação", outro: "Outro",
}

type Saida = { id: string; numero: number; registrado_em: string; corte: string; controle: Controle; gramatura_g: number | null
  quantidade: number; motivo: string; observacao: string; registrado_por: string | null
  cancelada_em: string | null; cancelada_por: string | null; motivo_cancelamento: string | null }

// Saídas que não passam pelo Gibar: a nutrição registra (a cozinha não, 0044); nutrição e proprietário cancelam
export default async function Saidas({ searchParams }: { searchParams: Promise<{ registrada?: string }> }) {
  const s = await exigirFuncao(["nutricao"], true)
  const aviso = await searchParams
  const registra = temFuncao(s, "nutricao")
  const cancela = temFuncao(s, "nutricao") || ehGestor(s)
  const supabase = await createClient()
  const lista = await supabase.rpc("saidas_porcionados_lista", { p_estab: s.casa.id, p_dias: 30 })
  if (lista.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const saidas = (lista.data ?? []) as Saida[]

  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Perdas e saídas</h1>
        <p className="text-sm text-muted-foreground">
          Tudo o que sai do estoque sem passar pelo Gibar: descarte por validade, perdas, refeição da equipe, cortesias. O que é vendido baixa sozinho.
        </p>
      </div>

      {aviso.registrada ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Saída registrada.</p> : null}
      {registra ? (
        <GrupoAcoes>
          <AcaoGrande href="/porcionados/saidas/nova" tom="principal" icone={<Plus />} rotulo="Registrar saída" descricao="Validade, perda, equipe, cortesia" />
        </GrupoAcoes>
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
