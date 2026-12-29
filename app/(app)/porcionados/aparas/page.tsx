import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataCurta, dataHora, hojeSP } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada, Selecao } from "@/components/campos"
import { destinarAparas } from "../actions"
import { peso } from "../formatos"
import { VoltarCarnes } from "../comum"

export const metadata: Metadata = { title: "Destino das aparas" }

type Apara = { id: string; producao_numero: number; proteina: string | null; peso_g: number; validade: string; recebido_em: string; bovina: boolean
  destinacao: string | null; observacao_destino: string | null; destinado_em: string | null; destinado_por: string | null }

const DESTINOS: Record<string, string> = {
  hamburguer: "Hambúrguer (entra no estoque de aparas)", preparo: "Preparo da cozinha", refeicao_equipe: "Refeição da equipe", descarte: "Descarte",
}

// A nutrição diz para onde foi cada apara recebida do açougue; a gerência acompanha
export default async function Aparas() {
  const s = await exigirFuncao(["nutricao"], true)
  const edita = temFuncao(s, "nutricao") || ehGestor(s)
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("aparas_porcionados_lista", { p_estab: s.casa.id, p_dias: 30 })
  if (error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const lista = (data ?? []) as Apara[]
  const pendentes = lista.filter((a) => !a.destinacao)
  const definidas = lista.filter((a) => a.destinacao)
  const hoje = hojeSP()

  return (
    <div className="mx-auto grid w-full max-w-xl gap-6">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Destino das aparas</h1>
        <p className="text-sm text-muted-foreground">
          Diga para onde foi cada apara recebida do açougue. As do hambúrguer entram no estoque e baixam pelas vendas. O destino não muda depois de salvo.
        </p>
      </div>

      <section className="grid gap-3">
        <h2 className="text-base font-semibold">Esperando destino</h2>
        {!pendentes.length ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nenhuma apara esperando destino.</p> : pendentes.map((a) => {
          const vencida = a.validade < hoje
          return (
            <article key={a.id} className="grid gap-3 rounded-xl border p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-2xl font-semibold tabular-nums">{peso(a.peso_g)}</p>
                  <p className="text-sm">{a.proteina ?? "Proteína não informada"}</p>
                </div>
                <p className={cn("text-right text-xs", vencida ? "font-semibold text-alta" : "text-muted-foreground")}>
                  {vencida ? "venceu em" : "validade"} {dataCurta(a.validade)}<span className="block font-normal text-muted-foreground">produção nº {a.producao_numero}</span>
                </p>
              </div>
              {edita ? (
                <FormAcao acao={destinarAparas.bind(null, a.id)} limparAoSalvar={false}>
                  <Campo rotulo="Destino" dica={!a.bovina ? "Hambúrguer usa só aparas bovinas." : vencida ? "Aparas vencidas não vão para o hambúrguer." : undefined}>
                    <Selecao name="destino" required defaultValue="" aria-label={`Destino de ${peso(a.peso_g)} de ${a.proteina ?? "aparas"}`} className="h-12">
                      <option value="" disabled>Escolha</option>
                      {Object.entries(DESTINOS).filter(([v]) => v !== "hamburguer" || (a.bovina && !vencida)).map(([v, r]) => <option key={v} value={v}>{r}</option>)}
                    </Selecao>
                  </Campo>
                  <Campo rotulo="Observação" dica="Obrigatória no descarte.">
                    <Entrada name="observacao" maxLength={300} aria-label="Observação" className="h-12" />
                  </Campo>
                  <BotaoEnviar className="h-12">Salvar destino</BotaoEnviar>
                </FormAcao>
              ) : null}
            </article>
          )
        })}
      </section>

      {definidas.length ? (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Recebidas nos últimos 30 dias, já com destino</h2>
          <ul className="divide-y rounded-xl border text-sm">
            {definidas.map((a) => (
              <li key={a.id} className="grid gap-0.5 px-3 py-2">
                <span><b>{peso(a.peso_g)}</b> · {a.proteina ?? "—"} → <b>{DESTINOS[a.destinacao!] ?? a.destinacao}</b></span>
                <span className="text-xs text-muted-foreground">
                  Produção nº {a.producao_numero} · {dataHora(a.destinado_em)} · {a.destinado_por ?? "—"}{a.observacao_destino ? ` · ${a.observacao_destino}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
