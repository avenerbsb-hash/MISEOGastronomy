import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, temFuncao } from "@/lib/sessao"
import { dataCurta, dataHora } from "@/lib/formato"
import { VoltarCarnes, SeloStatus, type Resumo } from "../comum"

export const metadata: Metadata = { title: "Conferência da produção" }

// Nutrição: produções do açougue aguardando conferência e o histórico. Gerência acompanha sem conferir.
export default async function Conferencia({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await exigirFuncao(["nutricao"], true)
  const aviso = await searchParams
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("producoes_porcionados_resumo", { p_estab: s.casa.id, p_status: null, p_limite: 60 })
  if (error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const todas = (data ?? []) as Resumo[]
  const pendentes = todas.filter((p) => p.status === "aguardando")
  const devolvidas = todas.filter((p) => p.status === "reconferencia")
  const historico = todas.filter((p) => p.status !== "aguardando" && p.status !== "reconferencia")
  const confere = temFuncao(s, "nutricao")
  const mensagem = aviso.conferida ? "Conferência registrada. O que foi recebido já está no estoque de porções."
    : aviso.reconferencia ? "Reconferência pedida ao açougue." : aviso.recusada ? "Produção recusada. Nada entrou no estoque." : null

  const Linha = ({ p }: { p: Resumo }) => (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
      <Link href={`/porcionados/conferencia/${p.id}`} className="min-w-0 hover:underline">
        <b>Nº {p.numero}</b> · {dataHora(p.produzido_em)} · {p.produtor ?? "—"} · {p.cortes} {Number(p.cortes) === 1 ? "corte" : "cortes"} · validade {dataCurta(p.validade)}
        {p.conferente ? <span className="text-muted-foreground"> · conferida por {p.conferente}</span> : null}
        {p.status === "reconferencia" && p.motivo_reconferencia ? <span className="text-muted-foreground"> · {p.motivo_reconferencia}</span> : null}
      </Link>
      <SeloStatus status={p.status} />
    </li>
  )

  return (
    <div className="grid gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Conferência da produção</h1>
        <p className="text-sm text-muted-foreground">
          {confere ? "Confira cada produção do açougue. Só as porções que você confirmar entram no estoque da cozinha."
            : "Acompanhamento das conferências feitas pela nutrição."}
        </p>
      </div>
      {mensagem ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">{mensagem}</p> : null}

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Aguardando conferência ({pendentes.length})</h2>
        {pendentes.length ? <ul className="divide-y rounded-xl border">{pendentes.map((p) => <Linha key={p.id} p={p} />)}</ul>
          : <p className="text-sm text-muted-foreground">Nenhuma produção aguardando.</p>}
      </section>
      {devolvidas.length ? (
        <section className="grid gap-2">
          <h2 className="text-base font-semibold">Devolvidas ao açougue</h2>
          <ul className="divide-y rounded-xl border">{devolvidas.map((p) => <Linha key={p.id} p={p} />)}</ul>
        </section>
      ) : null}
      <section id="historico" className="grid scroll-mt-20 gap-2">
        <h2 className="text-base font-semibold">Conferidas</h2>
        {historico.length ? <ul className="divide-y rounded-xl border">{historico.map((p) => <Linha key={p.id} p={p} />)}</ul>
          : <p className="text-sm text-muted-foreground">Nenhuma conferência ainda.</p>}
      </section>
    </div>
  )
}
