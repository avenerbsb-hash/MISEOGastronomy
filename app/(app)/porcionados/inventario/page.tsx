import type { Metadata } from "next"
import Link from "next/link"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, podeVerCustos, temFuncao } from "@/lib/sessao"
import { dataCurta, dataHora, hojeSP, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { AreaTexto, Campo, Entrada, Selecao } from "@/components/campos"
import { registrarInventario } from "../actions"
import { campoQtd, nomeCorte, type Controle } from "../comum"

export const metadata: Metadata = { title: "Inventário de porções" }

type CorteContagem = { corte_id: string; nome: string; controle: Controle; gramatura_g: number | null }
type Inventario = { id: string; numero: number; contado_em: string; contador: string | null; vendas_ate: string; cortes: number
  vendas_chegaram: boolean; divergencias: number | null }

function diaAntes(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

// Contagem cega: quem conta não vê o saldo. Nutrição e gerência veem o resultado depois que as vendas do dia chegam.
export default async function InventarioPorcoes({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await exigirFuncao(["inventario", "nutricao"], true)
  const aviso = await searchParams
  const conta = temFuncao(s, "inventario")
  const veResultado = temFuncao(s, "nutricao") || podeVerCustos(s)
  const supabase = await createClient()
  const [cortes, lista] = await Promise.all([
    conta ? supabase.rpc("cortes_para_inventario", { p_estab: s.casa.id }) : null,
    supabase.rpc("inventarios_porcionados_lista", { p_estab: s.casa.id, p_limite: 30 }),
  ])
  if (lista.error) return <p className="text-sm text-muted-foreground">O inventário ainda não está ativo nesta base (migração 0038).</p>
  const paraContar = (cortes?.data ?? []) as CorteContagem[]
  const inventarios = (lista.data ?? []) as Inventario[]
  const hoje = hojeSP()
  const hora = Number(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }))
  const padrao = hora < 15 ? diaAntes(hoje, 1) : hoje

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-xl font-semibold">Inventário de porções</h1>
        <p className="text-sm text-muted-foreground">
          {conta ? "Conte o que há na câmara, corte por corte. Você não vê o saldo do sistema: conte de verdade, inclusive os zeros."
            : "Contagens cegas feitas pela equipe de inventário, comparadas com o saldo esperado."}
        </p>
      </div>
      {aviso.enviado ? <p role="status" className="rounded-md bg-queda-fundo px-3 py-2 text-sm text-queda">Contagem enviada. Obrigado!</p> : null}

      {conta ? (
        <section className="grid gap-3 rounded-xl border p-4">
          <h2 className="text-base font-semibold">Nova contagem</h2>
          {!paraContar.length ? <p className="text-sm text-muted-foreground">Nenhum corte cadastrado nesta casa.</p> : (
            <FormAcao acao={registrarInventario} limparAoSalvar={false} className="gap-3">
              <Campo rotulo="Quando você está contando?">
                <Selecao name="vendas_ate" defaultValue={padrao} className="h-11 sm:max-w-md">
                  <option value={diaAntes(hoje, 1)}>Antes do serviço de hoje (vendas até {dataCurta(diaAntes(hoje, 1))})</option>
                  <option value={hoje}>Depois do serviço de hoje (vendas até {dataCurta(hoje)})</option>
                </Selecao>
              </Campo>
              <div className="overflow-hidden rounded-xl border">
                <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2 border-b bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                  <span>Corte</span><span className="text-center">Contado</span>
                </div>
                <ul className="divide-y">
                  {paraContar.map((c) => {
                    const f = campoQtd(c.controle)
                    return (
                      <li key={c.corte_id} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-2 px-3 py-2">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{nomeCorte({ nome: c.nome, gramatura_g: c.gramatura_g, controle: c.controle })}</span>
                          <span className="block text-xs text-muted-foreground">em {f.rotulo}</span>
                        </span>
                        <Entrada name={`qtd_${c.corte_id}`} required inputMode={f.modo} placeholder={f.dica}
                          aria-label={`Contado em ${f.rotulo}: ${c.nome}`} className="h-11 text-center" />
                      </li>
                    )
                  })}
                </ul>
              </div>
              <Campo rotulo="Observação (opcional)"><AreaTexto name="observacao" maxLength={500} className="min-h-11" /></Campo>
              <div><BotaoEnviar className="h-11 px-5" enviando="Enviando…">Enviar contagem</BotaoEnviar></div>
              <p className="text-xs text-muted-foreground">Depois de enviada, a contagem não pode ser alterada.</p>
            </FormAcao>
          )}
        </section>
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
