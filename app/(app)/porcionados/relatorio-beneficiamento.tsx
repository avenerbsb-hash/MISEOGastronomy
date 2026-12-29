import { createClient } from "@/lib/supabase/server"
import { dataCurta, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { nomeCorte, peso, qtd, type Controle } from "./formatos"

type CorteDaPeca = { corte_id: string; nome: string; controle: Controle; gramatura_g: number | null; quantidade: number; peso_total_g: number | null; peso_g: number | null }
type Peca = { numero: number; peso_g: number; limpeza_g: number; aparas_g: number; observacao: string | null; cortes_g: number; diferenca_g: number; rendimento: number; cortes: CorteDaPeca[] }
export type Beneficiamento = {
  codigo_caixa: string | null; peso_retirada_g: number | null; descongelamento: string | null; descongelamento_horas: number | null
  plastico_g: number | null; liquido_g: number | null; pecas: Peca[]
  caixa?: { peso_liquido_g: number; recebido_em: string; nota: string; validade_fabricante: string | null } | null  // recebimento (0041)
}

const DESCONGELAMENTO: Record<string, string> = {
  nao_precisou: "não precisou", geladeira: "na geladeira", agua_corrente: "em água corrente", outro: "outro jeito",
}
const pct = (x: number) => `${numero(Math.round(x * 1000) / 10)}%`
const pesoD = (x: number) => (x < -0.5 ? "−" : "") + peso(Math.abs(Math.round(x)))
function cor(dif: number, base: number): string {
  if (!base) return ""
  if (dif < -0.10 * base) return "text-alta"
  return Math.abs(dif) > 0.05 * base ? "text-amber-700 dark:text-amber-400" : "text-queda"
}

// Lê o beneficiamento de uma produção (null se a produção foi registrada sem peças ou a 0040 não foi aplicada)
export async function lerBeneficiamento(producao: string): Promise<Beneficiamento | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc("beneficiamento_porcionados", { p_producao: producao })
  if (error || !data) return null
  return data as Beneficiamento
}

// Relatório de rendimento: a caixa, o total e cada peça
export function RelatorioBeneficiamento({ b }: { b: Beneficiamento }) {
  const t = b.pecas.reduce((a, p) => ({
    peso: a.peso + Number(p.peso_g), cortes: a.cortes + Number(p.cortes_g), limpeza: a.limpeza + Number(p.limpeza_g),
    aparas: a.aparas + Number(p.aparas_g), dif: a.dif + Number(p.diferenca_g),
  }), { peso: 0, cortes: 0, limpeza: 0, aparas: 0, dif: 0 })
  const carne = b.peso_retirada_g != null ? Number(b.peso_retirada_g) - Number(b.plastico_g ?? 0) - Number(b.liquido_g ?? 0) : null
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl border p-3">
          <p className="text-xs text-muted-foreground">Rendimento</p>
          <p className="text-2xl font-semibold tabular-nums">{t.peso ? pct(t.cortes / t.peso) : "—"}</p>
        </div>
        <div className="rounded-xl border p-3">
          <p className="text-xs text-muted-foreground">Limpeza</p>
          <p className="text-2xl font-semibold tabular-nums">{t.peso ? pct(t.limpeza / t.peso) : "—"}</p>
        </div>
        <div className="rounded-xl border p-3">
          <p className="text-xs text-muted-foreground">Não explicado</p>
          <p className={cn("text-2xl font-semibold tabular-nums", cor(t.dif, t.peso))}>{pesoD(t.dif)}</p>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {b.codigo_caixa ? <>Caixa <b className="text-foreground">{b.codigo_caixa}</b> · </> : null}
        {b.peso_retirada_g != null ? <>Retirada {peso(b.peso_retirada_g)}</> : null}
        {Number(b.plastico_g) || Number(b.liquido_g) ? <> · plástico {peso(Number(b.plastico_g ?? 0))} e líquido {peso(Number(b.liquido_g ?? 0))}</> : null}
        {carne != null ? <> · carne {peso(carne)}</> : null}
        {b.descongelamento ? <> · descongelou {DESCONGELAMENTO[b.descongelamento] ?? b.descongelamento}{b.descongelamento_horas ? ` (${numero(b.descongelamento_horas)} h)` : ""}</> : null}
        {" "}· {b.pecas.length === 1 ? "1 peça" : `${b.pecas.length} peças`} somando {peso(t.peso)}{carne && Math.abs(t.peso - carne) > 0.05 * carne
          ? <b className="text-amber-700 dark:text-amber-400"> ({pesoD(t.peso - carne)} da carne retirada)</b> : null}
      </p>
      {b.caixa ? (
        <p className="text-sm text-muted-foreground">
          Recebida pelo estoque em {dataCurta(b.caixa.recebido_em.slice(0, 10))} (NF {b.caixa.nota}) com <b className="text-foreground">{peso(b.caixa.peso_liquido_g)}</b> sem papelão
          {b.peso_retirada_g != null ? <> · na retirada pesou {peso(b.peso_retirada_g)} ({pesoD(Number(b.peso_retirada_g) - Number(b.caixa.peso_liquido_g))})</> : null}
        </p>
      ) : null}
      <ul className="grid gap-2">
        {b.pecas.map((p) => (
          <li key={p.numero} className="grid gap-1 rounded-xl border p-3 text-sm break-inside-avoid">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b>Peça {p.numero} · {peso(p.peso_g)}</b>
              <span className="tabular-nums">
                {pct(Number(p.rendimento))} em cortes · <span className={cor(Number(p.diferenca_g), Number(p.peso_g))}>{pesoD(Number(p.diferenca_g))} não explicado</span>
              </span>
            </div>
            <p className="text-muted-foreground">
              {p.cortes.map((c) => `${qtd(c.quantidade, c.controle)} de ${nomeCorte(c)}`).join(" · ")}
              {" "}· limpeza {peso(p.limpeza_g)} · aparas {peso(p.aparas_g)}
            </p>
            {p.observacao ? <p>Explicação: {p.observacao}</p> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
