import type { Metadata } from "next"
import { PackageCheck, Truck } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataCurta, dataHora } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Entrada } from "@/components/campos"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"
import { devolverTransferencia } from "../actions"
import { VoltarCarnes, nomeCorte, qtd, type StatusTransferencia, type Transferencia } from "../comum"

export const metadata: Metadata = { title: "Transferências" }

const STATUS: Record<StatusTransferencia, { rotulo: string; classe: string }> = {
  enviada: { rotulo: "A caminho", classe: "bg-muted text-foreground" },
  recebida: { rotulo: "Recebida", classe: "bg-queda-fundo text-queda" },
  recebida_com_divergencia: { rotulo: "Recebida com diferença", classe: "bg-alta-fundo text-alta" },
  recusada: { rotulo: "Recusada", classe: "bg-alta-fundo text-alta" },
  cancelada: { rotulo: "Cancelada", classe: "bg-muted text-muted-foreground" },
}

// Porções que vão de uma casa para outra (0052): sai na hora do envio, entra quando a outra casa confere
export default async function Transferencias({ searchParams }: { searchParams: Promise<{ enviada?: string; recebida?: string }> }) {
  const s = await exigirFuncao(["nutricao"], true)
  const aviso = await searchParams
  const nutricao = temFuncao(s, "nutricao")
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("transferencias_porcoes_lista", { p_estab: s.casa.id, p_dias: 30 })
  if (error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const todas = (data ?? []) as Transferencia[]
  const receber = todas.filter((t) => t.status === "enviada" && t.sentido === "recebida")
  const outras = todas.filter((t) => !receber.includes(t))

  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Transferências</h1>
        <p className="text-sm text-muted-foreground">Porções que vão de uma casa para outra. Saem do estoque no envio e entram na outra casa quando ela confere.</p>
      </div>

      {aviso.enviada ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Transferência enviada. A outra casa precisa conferir e receber.</p> : null}
      {aviso.recebida ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Transferência recebida. As porções já estão no estoque.</p> : null}

      {receber.length ? (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Para receber</h2>
          <GrupoAcoes>
            {receber.map((t) => nutricao ? (
              <AcaoGrande key={t.id} href={`/porcionados/transferencias/${t.id}`} tom="principal" icone={<PackageCheck />} rotulo={`Receber de ${t.outra_casa}`}
                descricao={`nº ${t.numero} · ${t.itens.map((i) => `${nomeCorte(i)}: ${qtd(i.quantidade, i.controle)}`).join(" · ")}`} />
            ) : (
              <p key={t.id} className="rounded-xl border px-3 py-2.5 text-sm">nº {t.numero}, de <b>{t.outra_casa}</b>: esperando a nutrição desta casa conferir.</p>
            ))}
          </GrupoAcoes>
        </section>
      ) : null}

      {nutricao ? (
        <GrupoAcoes>
          <AcaoGrande href="/porcionados/transferencias/nova" tom={receber.length ? "padrao" : "principal"} icone={<Truck />} rotulo="Enviar para outra casa" descricao="Escolha a casa, os cortes e as quantidades" />
        </GrupoAcoes>
      ) : null}

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Últimos 30 dias</h2>
        {!outras.length ? <p className="text-sm text-muted-foreground">Nenhuma transferência.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {outras.map((t) => (
              <li key={t.id} className={cn("grid gap-1 px-3 py-2.5", ["recusada", "cancelada"].includes(t.status) && "text-muted-foreground")}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <b>{t.sentido === "enviada" ? `Para ${t.outra_casa}` : `De ${t.outra_casa}`}</b>
                  <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold", STATUS[t.status].classe)}>{STATUS[t.status].rotulo}</span>
                </div>
                <span className="text-xs text-muted-foreground">nº {t.numero} · enviada em {dataHora(t.enviado_em)} por {t.enviado_por ?? "—"}</span>
                <ul className="grid gap-0.5">
                  {t.itens.map((i) => (
                    <li key={i.id} className="flex justify-between gap-3">
                      <span>{nomeCorte(i)} <span className="text-xs text-muted-foreground">val. {dataCurta(i.validade)}</span></span>
                      <span className="text-right tabular-nums">
                        {qtd(i.quantidade, i.controle)}
                        {i.recebida != null && Number(i.recebida) !== Number(i.quantidade) ? <span className="font-semibold text-alta"> (chegou {qtd(i.recebida, i.controle)})</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
                {t.observacao ? <span className="text-xs">{t.observacao}</span> : null}
                {t.encerrado_em ? (
                  <span className="text-xs text-muted-foreground">
                    {STATUS[t.status].rotulo} em {dataHora(t.encerrado_em)} por {t.encerrado_por ?? "—"}{t.observacao_encerramento ? `: ${t.observacao_encerramento}` : ""}
                    {["recusada", "cancelada"].includes(t.status) ? " · voltou ao estoque de quem enviou" : ""}
                  </span>
                ) : nutricao || ehGestor(s) ? (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground hover:underline">Cancelar o envio</summary>
                    <FormAcao acao={devolverTransferencia.bind(null, t.id, "cancelar")} className="mt-2 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                      <Entrada name="motivo" required minLength={3} maxLength={500} placeholder="Motivo do cancelamento" aria-label="Motivo do cancelamento" className="h-10" />
                      <BotaoEnviar variant="destructive" className="h-10 px-3" enviando="Cancelando…">Cancelar envio</BotaoEnviar>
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
