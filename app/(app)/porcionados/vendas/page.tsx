import type { Metadata } from "next"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao } from "@/lib/sessao"
import { dataCurta, hojeSP, numero } from "@/lib/formato"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada, Selecao } from "@/components/campos"
import { salvarInicioBaixa, vincularVenda } from "../actions"
import { VoltarCarnes } from "../comum"

export const metadata: Metadata = { title: "Vendas ligadas aos pratos" }

type Produto = { chave: string; produto: string; tipo: string | null; quantidade: number; ultima_venda: string;
  prato_id: string | null; prato: string | null; ignorar: boolean; automatico: boolean }
type Situacao = { baixa_desde: string | null; vendas_ate: string | null; produtos_sem_ligacao: number; quantidade_sem_ligacao: number }

// Produtos do Gibar → pratos (composição em cortes). Proprietário edita; nutrição e gerência acompanham.
export default async function BaixaPelasVendas() {
  const s = await exigirFuncao(["nutricao"], true)
  const edita = ehGestor(s)
  const supabase = await createClient()
  const [sit, produtos, pratos] = await Promise.all([
    supabase.rpc("porcionados_situacao", { p_estab: s.casa.id }),
    supabase.rpc("produtos_venda_porcionados", { p_estab: s.casa.id, p_dias: 60 }),
    supabase.from("pratos_porcionados").select("id, nome").eq("estabelecimento_id", s.casa.id).eq("ativo", true).order("nome"),
  ])
  if (sit.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const st = ((sit.data ?? []) as Situacao[])[0]
  const lista = (produtos.data ?? []) as Produto[]
  const pendentes = lista.filter((p) => !p.prato_id && !p.ignorar)
  const ligados = lista.filter((p) => p.prato_id)
  const ignorados = lista.filter((p) => p.ignorar)
  const opcoes = (pratos.data ?? []) as { id: string; nome: string }[]

  const Linha = ({ p }: { p: Produto }) => (
    <li className="grid gap-2 px-3 py-2 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] sm:items-center">
      <span className="min-w-0">
        <b>{p.produto}</b>
        <span className="block text-xs text-muted-foreground">
          {p.tipo ?? "—"} · {numero(p.quantidade)} vendido(s) · última venda {dataCurta(p.ultima_venda)}{p.automatico ? " · ligado pelo nome" : ""}
        </span>
      </span>
      {edita ? (
        <FormAcao acao={vincularVenda.bind(null, p.chave)} limparAoSalvar={false} className="grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <Selecao name="prato" defaultValue={p.ignorar ? "ignorar" : p.prato_id ?? ""} aria-label={`Prato de ${p.produto}`} className="h-10">
            <option value="">Sem ligação</option>
            <option value="ignorar">Não usa proteína</option>
            {opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
          </Selecao>
          <BotaoEnviar variant="outline" className="h-10 px-3">Salvar</BotaoEnviar>
        </FormAcao>
      ) : (
        <span className="text-muted-foreground">{p.ignorar ? "Não usa proteína" : p.prato ?? "Sem ligação"}</span>
      )}
    </li>
  )

  return (
    <div className="grid gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Vendas ligadas aos pratos</h1>
        <p className="text-sm text-muted-foreground">
          Cada produto vendido no Gibar é ligado a um prato, e o prato diz quanto sai de cada corte. As vendas chegam do Gibar todo dia às 11h;
          o estoque de porções baixa sozinho a partir da data de início.
        </p>
      </div>

      <section className="grid gap-3 rounded-xl border p-4">
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span>Início da baixa: <b>{st?.baixa_desde ? dataCurta(st.baixa_desde) : "não definido"}</b></span>
          <span>Vendas recebidas até: <b>{st?.vendas_ate ? dataCurta(st.vendas_ate) : "—"}</b></span>
          <span className={st && Number(st.produtos_sem_ligacao) > 0 ? "font-semibold text-alta" : ""}>
            Produtos sem ligação: <b>{numero(st?.produtos_sem_ligacao ?? 0)}</b>
          </span>
        </div>
        {!st?.baixa_desde ? (
          <p className="rounded-md bg-alta-fundo px-3 py-2 text-sm text-alta">
            Enquanto o início não for definido, as vendas não baixam o estoque. Defina o dia em que o estoque de porções começou a valer
            (normalmente o dia da primeira conferência).
          </p>
        ) : null}
        {edita ? (
          <FormAcao acao={salvarInicioBaixa} limparAoSalvar={false} className="grid-cols-[12rem_auto] items-end gap-2">
            <Campo rotulo="Baixar vendas a partir de">
              <Entrada type="date" name="baixa_desde" required max={hojeSP()} defaultValue={st?.baixa_desde ?? hojeSP()} className="h-10" />
            </Campo>
            <BotaoEnviar className="h-10 px-4">Salvar início</BotaoEnviar>
          </FormAcao>
        ) : null}
      </section>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Sem ligação ({pendentes.length})</h2>
        <p className="text-xs text-muted-foreground">
          Produto sem ligação não baixa nada, e a falta aparece depois na contagem. Ligue cada prato com proteína e marque o resto como &quot;não usa proteína&quot;.
          Produtos com o mesmo nome de um prato são ligados sozinhos.
        </p>
        {pendentes.length ? <ul className="divide-y rounded-xl border">{pendentes.map((p) => <Linha key={p.chave} p={p} />)}</ul>
          : <p className="text-sm text-muted-foreground">Todos os produtos vendidos estão resolvidos.</p>}
      </section>

      <details className="rounded-xl border">
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Ligados a pratos ({ligados.length})</summary>
        <ul className="divide-y border-t">{ligados.map((p) => <Linha key={p.chave} p={p} />)}</ul>
      </details>
      <details className="rounded-xl border">
        <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">Não usam proteína ({ignorados.length})</summary>
        <ul className="divide-y border-t">{ignorados.map((p) => <Linha key={p.chave} p={p} />)}</ul>
      </details>
    </div>
  )
}
