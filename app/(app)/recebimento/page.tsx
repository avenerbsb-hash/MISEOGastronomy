import type { Metadata } from "next"
import Link from "next/link"
import { ArrowUpRight, ClipboardList, PackageCheck, Play } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { exigirRecebimento } from "@/lib/sessao"
import { dataHora, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"
import { lerRascunho } from "../rascunho"

export const metadata: Metadata = { title: "Recebimento de carnes" }

type Linha = {
  id: string; numero: number; nota: string; fornecedor: string | null; recebido_em: string; recebedor: string | null
  caixas: number; aceitas: number; ressalvas: number; recusadas: number; peso_liquido_g: number | null
}

type Saldo = { insumo_id: string; insumo: string; saldo_g: number }

// Estoque: quanto há de cada carne em quilos, com entrada, saída e contagem
export default async function Recebimentos({ searchParams }: { searchParams: Promise<{ salvo?: string }> }) {
  const s = await exigirRecebimento()
  const supabase = await createClient()
  const { salvo } = await searchParams
  const [lista, saldos, rascunho] = await Promise.all([
    supabase.rpc("recebimentos_proteina_lista", { p_estab: s.casa.id, p_limite: 50 }),
    supabase.rpc("saldo_proteinas", { p_estab: s.casa.id }),
    lerRascunho(s.casa.id, "recebimento"),
  ])
  if (lista.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const linhas = (lista.data ?? []) as Linha[]
  const carnes = (saldos.data ?? []) as Saldo[]
  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div>
        <h1 className="text-xl font-semibold">Carnes em quilos</h1>
        <p className="text-sm text-muted-foreground">Entrada, saída e saldo de cada produto, em quilos.</p>
      </div>
      {salvo ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Registrado.</p> : null}
      <GrupoAcoes>
        {rascunho ? (
          <AcaoGrande href="/recebimento/novo" tom="principal" icone={<Play />} rotulo="Continuar recebimento"
            descricao={`Rascunho salvo em ${dataHora(rascunho.atualizado_em)}`} />
        ) : null}
        <AcaoGrande href="/recebimento/novo?nova=1" tom={rascunho ? "padrao" : "principal"} icone={<PackageCheck />}
          rotulo="Novo recebimento" descricao={rascunho ? "Começa do zero (o rascunho é substituído)" : "Nota, produto e quilos"} />
        <AcaoGrande href="/recebimento/movimento" icone={<ArrowUpRight />} rotulo="Registrar saída" descricao="Transferência, funcionários ou perda" />
        <AcaoGrande href="/recebimento/movimento?tipo=contagem" icone={<ClipboardList />} rotulo="Contar um produto" descricao="Acerta o saldo com o que há de verdade" />
      </GrupoAcoes>
      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Quanto tem agora</h2>
        {saldos.error ? <p role="alert" className="text-sm text-alta">Não foi possível ler o saldo. Recarregue a página.</p>
          : !carnes.length ? <p className="text-sm text-muted-foreground">O saldo aparece depois do primeiro recebimento ou contagem.</p> : (
          <ul className="divide-y rounded-xl border">
            {carnes.map((c) => (
              <li key={c.insumo_id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="min-w-0 text-sm font-medium">{c.insumo}
                  {Number(c.saldo_g) < 0 ? <span className="block text-xs font-normal text-alta">Saiu mais do que entrou: falta lançar uma entrada ou contar.</span> : null}</span>
                <span className={cn("shrink-0 text-lg font-semibold tabular-nums", Number(c.saldo_g) < 0 && "text-alta")}>{Number(c.saldo_g) < 0 ? "−" : ""}{numero(Math.abs(Number(c.saldo_g)) / 1000)} kg</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Recebimentos</h2>
        {!linhas.length ? <p className="text-sm text-muted-foreground">Nenhum recebimento registrado ainda.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {linhas.map((r) => (
              <li key={r.id}>
                <Link href={`/recebimento/${r.id}`} className="grid gap-0.5 px-3 py-2.5 hover:bg-muted/50">
                  <span className="flex items-center justify-between gap-2">
                    <b>Nº {r.numero} · NF {r.nota}</b>
                    <span className="tabular-nums">{r.peso_liquido_g != null ? `${numero(Number(r.peso_liquido_g) / 1000)} kg` : "—"}</span>
                  </span>
                  <span className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                    <span>{dataHora(r.recebido_em)}{r.fornecedor ? ` · ${r.fornecedor}` : ""}{r.recebedor ? ` · ${r.recebedor}` : ""}</span>
                    <span>
                      {Number(r.caixas) === 1 ? "1 produto" : `${r.caixas} itens`}
                      {Number(r.ressalvas) ? <span className="text-amber-700 dark:text-amber-400"> · {r.ressalvas} com ressalva</span> : null}
                      {Number(r.recusadas) ? <span className="font-semibold text-alta"> · {r.recusadas} {Number(r.recusadas) === 1 ? "recusado" : "recusados"}</span> : null}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
