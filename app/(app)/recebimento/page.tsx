import type { Metadata } from "next"
import Link from "next/link"
import { PackageCheck, Play } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { exigirRecebimento } from "@/lib/sessao"
import { dataHora, numero } from "@/lib/formato"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"
import { lerRascunho } from "../rascunho"

export const metadata: Metadata = { title: "Recebimento de proteínas" }

type Linha = {
  id: string; numero: number; nota: string; fornecedor: string | null; recebido_em: string; recebedor: string | null
  caixas: number; aceitas: number; ressalvas: number; recusadas: number; peso_liquido_g: number | null
}

// Estoque: registra a entrada das caixas de proteína e acompanha os recebimentos da casa
export default async function Recebimentos() {
  const s = await exigirRecebimento()
  const supabase = await createClient()
  const [lista, rascunho] = await Promise.all([
    supabase.rpc("recebimentos_proteina_lista", { p_estab: s.casa.id, p_limite: 50 }),
    lerRascunho(s.casa.id, "recebimento"),
  ])
  if (lista.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const linhas = (lista.data ?? []) as Linha[]
  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div>
        <h1 className="text-xl font-semibold">Recebimento de proteínas</h1>
        <p className="text-sm text-muted-foreground">Confira cada caixa na chegada: etiqueta, pesagem, temperatura e qualidade. Cada caixa ganha um código para o açougue.</p>
      </div>
      <GrupoAcoes>
        {rascunho ? (
          <AcaoGrande href="/recebimento/novo" tom="principal" icone={<Play />} rotulo="Continuar recebimento"
            descricao={`Rascunho salvo em ${dataHora(rascunho.atualizado_em)}`} />
        ) : null}
        <AcaoGrande href="/recebimento/novo?nova=1" tom={rascunho ? "padrao" : "principal"} icone={<PackageCheck />}
          rotulo="Novo recebimento" descricao={rascunho ? "Começa do zero (o rascunho é substituído)" : "Nota, caixas e pesagem"} />
      </GrupoAcoes>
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
                      {r.caixas} caixa(s)
                      {Number(r.ressalvas) ? <span className="text-amber-700 dark:text-amber-400"> · {r.ressalvas} com ressalva</span> : null}
                      {Number(r.recusadas) ? <span className="font-semibold text-alta"> · {r.recusadas} recusada(s)</span> : null}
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
