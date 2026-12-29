import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, podeVerCustos, temFuncao } from "@/lib/sessao"
import { Play, Plus } from "lucide-react"
import { dataCurta, dataHora, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"
import { lerRascunho } from "../../rascunho"
import { VoltarCarnes } from "../comum"

export const metadata: Metadata = { title: "Contagem das porções" }

type Inventario = { id: string; numero: number; contado_em: string; contador: string | null; vendas_ate: string; cortes: number
  vendas_chegaram: boolean; divergencias: number | null }

// Contagem cega: quem conta não vê o saldo. Nutrição e gerência veem o resultado depois que as vendas do dia chegam.
export default async function InventarioPorcoes({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await exigirFuncao(["inventario", "nutricao"], true)
  const aviso = await searchParams
  const conta = temFuncao(s, "inventario")
  const veResultado = temFuncao(s, "nutricao") || podeVerCustos(s)
  const supabase = await createClient()
  const [rascunho, lista] = await Promise.all([
    conta ? lerRascunho(s.casa.id, "inventario") : null,
    supabase.rpc("inventarios_porcionados_lista", { p_estab: s.casa.id, p_limite: 30 }),
  ])
  if (lista.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const inventarios = (lista.data ?? []) as Inventario[]

  return (
    <div className="mx-auto grid w-full max-w-xl gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Contagem das porções</h1>
        <p className="text-sm text-muted-foreground">
          {conta ? "Conte o que há na câmara, corte por corte. Você não vê o saldo do sistema: conte de verdade, inclusive os zeros."
            : "Contagens cegas feitas pela equipe de inventário, comparadas com o saldo esperado."}
        </p>
      </div>
      {aviso.enviado ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Contagem enviada. Obrigado!</p> : null}

      {conta ? (
        <GrupoAcoes>
          {rascunho ? (
            <AcaoGrande href="/porcionados/inventario/contar" tom="principal" icone={<Play />} rotulo="Continuar contagem"
              descricao={`Rascunho salvo em ${dataHora(rascunho.atualizado_em)}`} />
          ) : null}
          <AcaoGrande href="/porcionados/inventario/contar?nova=1" tom={rascunho ? "padrao" : "principal"} icone={<Plus />}
            rotulo="Nova contagem" descricao={rascunho ? "Começa do zero (o rascunho é substituído)" : "Contagem cega da câmara, corte por corte"} />
        </GrupoAcoes>
      ) : null}

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">{veResultado ? "Contagens" : "Suas contagens"}</h2>
        {!inventarios.length ? <p className="text-sm text-muted-foreground">Nenhuma contagem ainda.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {inventarios.map((i) => {
              const texto = <><b>Nº {i.numero}</b> · {dataHora(i.contado_em)} · {i.contador ?? "—"} · {i.cortes} corte(s) · vendas até {dataCurta(i.vendas_ate)}</>
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                  {veResultado ? <Link href={`/porcionados/inventario/${i.id}`} className="min-w-0 hover:underline">{texto}</Link> : <span>{texto}</span>}
                  {!veResultado ? null : !i.vendas_chegaram ? (
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs">aguardando vendas do Gibar</span>
                  ) : (
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold",
                      Number(i.divergencias) ? "bg-alta-fundo text-alta" : "bg-queda-fundo text-queda")}>
                      {Number(i.divergencias) ? `${numero(i.divergencias)} divergência(s)` : "bateu"}
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
