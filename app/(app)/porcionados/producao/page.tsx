import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao } from "@/lib/sessao"
import { Beef, Play, Plus } from "lucide-react"
import { dataCurta, dataHora } from "@/lib/formato"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"
import { lerRascunho } from "../../rascunho"
import { VoltarCarnes, SeloStatus, type Resumo } from "../comum"

export const metadata: Metadata = { title: "Produção do açougue" }

// Açougue: registra o beneficiamento finalizado e acompanha as próprias produções
export default async function ProducaoAcougue({ searchParams }: { searchParams: Promise<{ registrada?: string; corrigida?: string }> }) {
  const s = await exigirFuncao(["acougue"])
  const aviso = await searchParams
  const supabase = await createClient()
  const [resumo, rascunho, rascunhoBen] = await Promise.all([
    supabase.rpc("producoes_porcionados_resumo", { p_estab: s.casa.id, p_status: null, p_limite: 30 }),
    lerRascunho(s.casa.id, "producao"),
    lerRascunho(s.casa.id, "beneficiamento"),
  ])
  if (resumo.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  // só as próprias (quem também é da nutrição vê as da casa toda na Conferência)
  const minhas = ((resumo.data ?? []) as Resumo[]).filter((p) => p.produzido_por === s.userId)
  const corrigir = minhas.filter((p) => p.status === "reconferencia")

  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Produção do açougue</h1>
        <p className="text-sm text-muted-foreground">Registre o beneficiamento finalizado. A nutrição confere e só o que ela receber entra no estoque da cozinha.</p>
      </div>
      {aviso.registrada ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Produção registrada. A nutrição foi avisada para conferir.</p> : null}
      {aviso.corrigida ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Correção enviada. A produção voltou para a conferência.</p> : null}

      {corrigir.length ? (
        <section className="grid gap-2 rounded-xl border border-alta/40 bg-alta-fundo/40 p-4">
          <h2 className="text-base font-semibold">Reconferência pedida pela nutrição</h2>
          <ul className="grid gap-2 text-sm">
            {corrigir.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>Produção nº {p.numero} de {dataHora(p.produzido_em)}: <b>{p.motivo_reconferencia}</b></span>
                <Link href={`/porcionados/producao/${p.id}`} className="rounded-lg border bg-background px-3 py-2 font-medium hover:bg-muted">Corrigir</Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <GrupoAcoes>
        {rascunhoBen ? (
          <AcaoGrande href="/porcionados/producao/beneficiamento" tom="principal" icone={<Play />} rotulo="Continuar beneficiamento"
            descricao={`Rascunho salvo em ${dataHora(rascunhoBen.atualizado_em)}`} />
        ) : null}
        {rascunho ? (
          <AcaoGrande href="/porcionados/producao/nova" tom={rascunhoBen ? "padrao" : "principal"} icone={<Play />} rotulo="Continuar produção simples"
            descricao={`Rascunho salvo em ${dataHora(rascunho.atualizado_em)}`} />
        ) : null}
        <AcaoGrande href="/porcionados/producao/beneficiamento?nova=1" tom={rascunho || rascunhoBen ? "padrao" : "principal"} icone={<Beef />}
          rotulo="Novo beneficiamento" descricao={rascunhoBen ? "Começa do zero (o rascunho é substituído)" : "Produto, peças, cortes e rendimento de cada peça"} />
        <AcaoGrande href="/porcionados/producao/nova?nova=1" icone={<Plus />}
          rotulo="Produção simples" descricao={rascunho ? "Começa do zero (o rascunho é substituído)" : "Só as quantidades, sem pesar peça a peça"} />
      </GrupoAcoes>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Minhas produções</h2>
        {!minhas.length ? <p className="text-sm text-muted-foreground">Nenhuma produção registrada ainda.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {minhas.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <Link href={`/porcionados/producao/${p.id}`} className="min-w-0 hover:underline">
                  <b>Nº {p.numero}</b> · {dataHora(p.produzido_em)} · {p.cortes} {Number(p.cortes) === 1 ? "corte" : "cortes"} · validade {dataCurta(p.validade)}
                  {p.conferente && p.status !== "aguardando" && p.status !== "reconferencia"
                    ? <span className="text-muted-foreground"> · conferida por {p.conferente}</span> : null}
                </Link>
                <SeloStatus status={p.status} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
