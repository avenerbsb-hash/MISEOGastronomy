import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, inicioDoPapel, obterSessao, temFuncao } from "@/lib/sessao"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada, Selecao } from "@/components/campos"
import { salvarPreparo } from "../../actions"
import { cortesDaCasa, kgCampo, nomeCorte, peso, qtd, qtdCampo, type Corte, type Preparo } from "../../comum"

export const metadata: Metadata = { title: "Receitas dos preparos" }

const LINHAS = 6  // a feijoada, a maior receita, leva 5 carnes

// Quanto de cada corte entra em 1 lote de massa ou recheio (nutrição ou proprietário)
export default async function Receitas() {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!temFuncao(s, "nutricao") && !ehGestor(s)) redirect(inicioDoPapel(s))
  const supabase = await createClient()
  const [cortes, lista] = await Promise.all([
    cortesDaCasa(s.casa.id), supabase.rpc("preparos_porcionados_lista", { p_estab: s.casa.id, p_so_ativos: false }),
  ])
  if (lista.error) return <p className="text-sm text-muted-foreground">Não foi possível carregar esta tela. Recarregue a página; se continuar, avise o administrador.</p>
  const preparos = (lista.data ?? []) as Preparo[]

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-5">
      <div>
        <h1 className="text-xl font-semibold">Receitas dos preparos</h1>
        <p className="text-sm text-muted-foreground">
          Quanto de cada corte entra em 1 receita. Use o peso em que a carne <b>sai do estoque</b>, não o peso depois de cozida.
          O item vendido (ex.: coxinha) não deve ter corte ligado em Vendas: marque-o como sem proteína, para a carne não baixar duas vezes.
        </p>
      </div>

      <section className="grid gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Nova receita</h2>
        <FormAcao acao={salvarPreparo} className="gap-3">
          <Campos cortes={cortes} />
          <div><BotaoEnviar className="h-11 px-5">Cadastrar receita</BotaoEnviar></div>
        </FormAcao>
      </section>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Receitas desta casa</h2>
        {!preparos.length ? <p className="text-sm text-muted-foreground">Nenhuma receita cadastrada.</p> : (
          <ul className="divide-y rounded-xl border">
            {preparos.map((p) => (
              <li key={p.id} className={cn("px-3 py-2.5", !p.ativo && "bg-muted/40 text-muted-foreground")}>
                <details>
                  <summary className="cursor-pointer text-sm">
                    <b>{p.nome}</b>{p.rendimento_g ? ` · rende ${peso(p.rendimento_g)}` : ""}{p.ativo ? "" : " · inativa"}
                    <span className="block text-xs text-muted-foreground">{p.itens.map((i) => `${nomeCorte(i)}: ${qtd(i.quantidade, i.controle)}`).join(" · ")}</span>
                  </summary>
                  <FormAcao acao={salvarPreparo} limparAoSalvar={false} className="mt-3 gap-3">
                    <input type="hidden" name="id" value={p.id} />
                    <Campos cortes={cortes} p={p} />
                    <div><BotaoEnviar variant="outline" className="h-10 px-4">Salvar alterações</BotaoEnviar></div>
                  </FormAcao>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Campos({ cortes, p }: { cortes: Corte[]; p?: Preparo }) {
  // corte desativado depois continua na receita até ser trocado
  const fora = (p?.itens ?? []).filter((i) => !cortes.some((c) => c.id === i.corte_id))
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_8rem]">
        <Campo rotulo="Preparo"><Entrada name="nome" required minLength={2} maxLength={120} defaultValue={p?.nome} placeholder="ex.: Massa de coxinha" className="h-11" /></Campo>
        <Campo rotulo="Rende (kg)"><Entrada name="rendimento" inputMode="decimal" defaultValue={kgCampo(p?.rendimento_g)} placeholder="opcional" className="h-11" /></Campo>
        <Campo rotulo="Situação">
          <Selecao name="ativo" defaultValue={p && !p.ativo ? "nao" : "sim"} className="h-11">
            <option value="sim">Ativa</option><option value="nao">Inativa</option>
          </Selecao>
        </Campo>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1.5 text-sm font-medium">Cortes por receita</legend>
        {Array.from({ length: Math.max(LINHAS, p?.itens.length ?? 0) }, (_, k) => {
          const i = p?.itens[k]
          return (
            <div key={k} className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
              <Selecao name={`corte_${k}`} defaultValue={i?.corte_id ?? ""} aria-label={`Corte ${k + 1}`} className="h-11">
                <option value="">—</option>
                {cortes.map((c) => <option key={c.id} value={c.id}>{nomeCorte(c)}</option>)}
                {fora.map((c) => <option key={c.corte_id} value={c.corte_id}>{nomeCorte(c)} (inativo)</option>)}
              </Selecao>
              <Entrada name={`qtd_${k}`} inputMode="decimal" defaultValue={i ? qtdCampo(i.quantidade, i.controle) : ""} placeholder="qtd." aria-label={`Quantidade do corte ${k + 1}`} className="h-11" />
            </div>
          )
        })}
        <p className="text-xs text-muted-foreground">Cortes a peso em kg (ex.: 1,5). Porções e unidades em número inteiro.</p>
      </fieldset>
    </div>
  )
}
