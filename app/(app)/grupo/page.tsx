import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { inicioDoPapel, obterSessao } from "@/lib/sessao"
import { dataCurta, hojeSP, numero, percentual, reais } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { abrirCasa } from "./actions"

export const metadata: Metadata = { title: "Grupo" }

type Linha = {
  id: string; nome: string; meta_pct: number | null; itens_acima: number; itens_cardapio: number; compras_para_conferir: number
  ultima_venda: string | null; ultima_compra: string | null; ultima_contagem: string | null
}
type Venda = { vendas_sem_servico: number; vendas_com_custo: number; custo_real: number; cmv_real_pct: number | null; cobertura_pct: number | null }

const DIAS = 30
const menos = (s: string, n: number) => new Date(Date.parse(s) - n * 86400000).toISOString().slice(0, 10)

// Todas as casas lado a lado, do CMV mais distante da meta para o mais próximo.
// Só para quem tem acesso a todas (o banco confere de novo em painel_grupo).
export default async function Grupo() {
  const s = await obterSessao()
  const supabase = await createClient()
  const { data: pode, error: erroPode } = await supabase.rpc("pode_ver_grupo")
  if (erroPode) throw erroPode
  if (!pode) redirect(inicioDoPapel(s))
  const { data, error } = await supabase.rpc("painel_grupo")
  if (error) throw error
  const hoje = hojeSP()
  const vendasDaCasa = (id: string, inicio: string, fim: string) =>
    supabase.rpc("vendas_da_casa_no_grupo", { p_estab: id, p_inicio: inicio, p_fim: fim })
  // um período por vez: com todas as contas juntas o banco passava do limite de tempo
  const linhas = (data ?? []) as Linha[]
  const atuais = await Promise.all(linhas.map((c) => vendasDaCasa(c.id, menos(hoje, DIAS - 1), hoje)))
  const anteriores = await Promise.all(linhas.map((c) => vendasDaCasa(c.id, menos(hoje, 2 * DIAS - 1), menos(hoje, DIAS))))
  const casas = linhas.map((c, i) => {
    // mesmo cálculo e período de Vendas › Últimos 30 dias
    const atual = atuais[i], antes = anteriores[i]
    const v = ((atual.data ?? []) as Venda[])[0], a = ((antes.data ?? []) as Venda[])[0]
    const cmv = v?.cmv_real_pct != null ? Number(v.cmv_real_pct) : null
    const meta = Number(c.meta_pct ?? 30) // sem meta própria vale o padrão, como no resto do app
    return {
      ...c, meta, cmv, falhou: !!atual.error, vendas: Number(v?.vendas_sem_servico ?? 0), comCusto: Number(v?.vendas_com_custo ?? 0), custo: Number(v?.custo_real ?? 0),
      cobertura: v?.cobertura_pct ?? null, variacao: cmv != null && a?.cmv_real_pct != null ? Math.round((cmv - Number(a.cmv_real_pct)) * 10) / 10 : null,
      desvio: cmv != null ? cmv - meta : null,
    }
  })
  casas.sort((x, y) => (y.desvio ?? -999) - (x.desvio ?? -999) || x.nome.localeCompare(y.nome, "pt-BR"))
  const soma = (k: "vendas" | "comCusto" | "custo") => casas.reduce((t, c) => t + c[k], 0)
  const semResposta = casas.filter((c) => c.falhou).map((c) => c.nome)
  const cmvGrupo = !semResposta.length && soma("comCusto") > 0 ? (100 * soma("custo")) / soma("comCusto") : null

  return (
    <div className="grid max-w-6xl gap-4">
      <div>
        <h1 className="text-xl font-semibold">Grupo</h1>
        <p className="text-sm text-muted-foreground">Últimos {DIAS} dias · casas mais acima da meta primeiro. Toque na casa para abrir.</p>
      </div>

      {semResposta.length > 0 && (
        <p role="alert" className="rounded-xl border border-aviso/40 px-4 py-3 text-sm text-aviso">
          Não consegui ler as vendas de {semResposta.join(", ")}. O total do grupo não aparece para não sair incompleto. Atualize a página para tentar de novo.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:max-w-xl">
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="text-2xl font-semibold tabular-nums">{percentual(cmvGrupo)}</p>
          <p className="text-sm text-muted-foreground">CMV teórico das vendas</p>
        </div>
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="text-2xl font-semibold tabular-nums">{semResposta.length ? "—" : reais(soma("vendas"))}</p>
          <p className="text-sm text-muted-foreground">vendas sem serviço</p>
        </div>
      </div>

      <ul className="grid gap-3 lg:grid-cols-2">
        {casas.map((c) => (
          <li key={c.id}>
            <form action={abrirCasa.bind(null, c.id)}>
              <button type="submit" className="grid w-full gap-3 rounded-xl border bg-card p-4 text-left hover:bg-muted/40">
                <span className="flex items-start justify-between gap-3">
                  <span className="font-semibold">{c.nome}</span>
                  <span className="text-right">
                    <span className={cn("block text-xl font-semibold tabular-nums", c.desvio == null ? "text-muted-foreground" : c.desvio > 0 ? "text-alta" : "text-queda")}>
                      {c.falhou ? "falhou" : c.cmv == null ? (c.vendas > 0 ? "sem custo" : "sem vendas") : percentual(c.cmv)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      meta {percentual(c.meta)}{c.variacao ? ` · ${c.variacao > 0 ? "▲ +" : "▼ −"}${numero(Math.abs(c.variacao))} p.p.` : ""}
                    </span>
                  </span>
                </span>
                <span className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-4">
                  <Dado rotulo="Vendas" valor={c.falhou ? "—" : reais(c.vendas)} />
                  <Dado rotulo="Vendas com custo" valor={percentual(c.cobertura)} alerta={c.vendas > 0 && Number(c.cobertura ?? 0) < 50} />
                  <Dado rotulo="Itens acima da meta" valor={`${c.itens_acima} de ${c.itens_cardapio}`} />
                  <Dado rotulo="Compras p/ conferir" valor={numero(c.compras_para_conferir)} alerta={c.compras_para_conferir > 0} />
                </span>
                <span className="text-xs text-muted-foreground">
                  Última venda {c.ultima_venda ? dataCurta(c.ultima_venda) : "—"} · compra {c.ultima_compra ? dataCurta(c.ultima_compra) : "—"} · contagem {c.ultima_contagem ? dataCurta(c.ultima_contagem) : "—"}
                </span>
              </button>
            </form>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        CMV teórico das vendas = custo das receitas do que foi vendido ÷ venda sem serviço, só dos produtos ligados a ficha com custo
        (“vendas com custo”). Casa com poucas vendas cobertas ainda não serve para comparar.
      </p>
    </div>
  )
}

function Dado({ rotulo, valor, alerta }: { rotulo: string; valor: string; alerta?: boolean }) {
  return (
    <span>
      <span className="block text-xs text-muted-foreground">{rotulo}</span>
      <span className={cn("block font-medium tabular-nums", alerta && "text-aviso")}>{valor}</span>
    </span>
  )
}
