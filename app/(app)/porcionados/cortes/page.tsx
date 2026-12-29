import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, inicioDoPapel, obterSessao } from "@/lib/sessao"
import { numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada, Selecao } from "@/components/campos"
import { salvarCorte } from "../actions"
import { VoltarCarnes, cortesDaCasa, nomeCorte, qtd, type Corte } from "../comum"
import { listarProteinas } from "@/lib/proteinas"
import { FormPrato, type Prato } from "./form-prato"

export const metadata: Metadata = { title: "Cortes e pratos" }

// Cortes e gramaturas (administrador: do grupo ou da casa; proprietário: da casa)
export default async function Cortes() {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!ehGestor(s)) redirect(inicioDoPapel(s))
  const supabase = await createClient()
  // proteína de origem: só proteínas (0043); a origem já gravada de um corte continua aparecendo
  const [cortes, listaInsumos] = await Promise.all([cortesDaCasa(s.casa.id, false), listarProteinas()])
  const semCategoria = cortes.map((c) => c.insumo_id).filter((id): id is string => !!id && !listaInsumos.some((i) => i.id === id))
  const extras = semCategoria.length
    ? ((await supabase.from("insumos").select("id, nome").in("id", [...new Set(semCategoria)])).data ?? []) as { id: string; nome: string }[]
    : []
  const { data: pratosDados } = await supabase.from("pratos_porcionados")
    .select("id, nome, executivo, ativo, pratos_porcionados_itens(corte_id, quantidade)")
    .eq("estabelecimento_id", s.casa.id).order("nome")
  const pratos = (pratosDados ?? []) as Prato[]
  const cortesAtivos = cortes.filter((c) => c.ativo)
  const corteId = new Map(cortes.map((c) => [c.id, c]))
  const nomeInsumo = new Map([...listaInsumos, ...extras].map((i) => [i.id, i.nome]))

  const Campos = ({ c }: { c?: Corte }) => (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_8rem_7rem_minmax(0,1.2fr)_minmax(0,1fr)_7rem]">
      <Campo rotulo="Corte"><Entrada name="nome" required maxLength={80} defaultValue={c?.nome} placeholder="ex.: Ancho" className="h-11" /></Campo>
      <Campo rotulo="Controle">
        <Selecao name="controle" defaultValue={c?.controle ?? "porcao"} className="h-11">
          <option value="porcao">Porção</option><option value="peso">Peso (kg)</option><option value="unidade">Unidade</option>
        </Selecao>
      </Campo>
      <Campo rotulo="Gramatura (g)"><Entrada name="gramatura" inputMode="decimal" defaultValue={c?.gramatura_g != null ? String(c.gramatura_g).replace(".", ",") : ""} placeholder="200" className="h-11" /></Campo>
      <Campo rotulo="Proteína de origem">
        <Selecao name="insumo_id" defaultValue={c?.insumo_id ?? ""} className="h-11">
          <option value="">—</option>
          {listaInsumos.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
          {c?.insumo_id && !listaInsumos.some((i) => i.id === c.insumo_id) ? (
            <option value={c.insumo_id}>{nomeInsumo.get(c.insumo_id) ?? "Origem atual"} (sem categoria de proteína)</option>
          ) : null}
        </Selecao>
      </Campo>
      <Campo rotulo="Vale para">
        <Selecao name="escopo" defaultValue={c && !c.estabelecimento_id ? "todas" : "casa"} className="h-11">
          <option value="casa">Só {s.casa!.nome}</option>
          {s.admin ? <option value="todas">Todas as casas</option> : null}
        </Selecao>
      </Campo>
      <Campo rotulo="Situação">
        <Selecao name="ativo" defaultValue={c && !c.ativo ? "nao" : "sim"} className="h-11">
          <option value="sim">Ativo</option><option value="nao">Inativo</option>
        </Selecao>
      </Campo>
    </div>
  )

  return (
    <div className="grid gap-5">
      <div>
        <VoltarCarnes s={s} />
        <h1 className="text-xl font-semibold">Cortes e pratos</h1>
        <p className="text-sm text-muted-foreground">
          Tudo o que o açougue entrega é um corte, controlado por <b>porção</b> (gramatura fixa, ex.: Ancho 200 g), por <b>peso</b> (ex.: costela desfiada, aparas do hambúrguer)
          ou por <b>unidade</b> (ex.: camarão; a gramatura, opcional, é o peso médio). Depois que um corte tem produção, a gramatura e o controle não mudam: cadastre um novo corte.
        </p>
      </div>

      <section className="grid gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Novo corte</h2>
        <FormAcao acao={salvarCorte} className="gap-3">
          <Campos />
          <div><BotaoEnviar className="h-11 px-5">Cadastrar corte</BotaoEnviar></div>
        </FormAcao>
      </section>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Cortes desta casa</h2>
        {!cortes.length ? <p className="text-sm text-muted-foreground">Nenhum corte cadastrado.</p> : (
          <ul className="divide-y rounded-xl border">
            {cortes.map((c) => {
              const editavel = s.admin || c.estabelecimento_id === s.casa!.id
              return (
                <li key={c.id} className={cn("px-3 py-2.5", !c.ativo && "bg-muted/40 text-muted-foreground")}>
                  <details>
                    <summary className={cn("flex flex-wrap items-center justify-between gap-2 text-sm", editavel && "cursor-pointer")}>
                      <span><b>{nomeCorte(c)}</b>{c.controle === "unidade" && c.gramatura_g ? ` · ~${numero(c.gramatura_g)} g/un.` : ""}{c.insumo_id ? ` · ${nomeInsumo.get(c.insumo_id) ?? ""}` : ""}</span>
                      <span className="text-xs text-muted-foreground">{c.estabelecimento_id ? "só nesta casa" : "todas as casas"}{c.ativo ? "" : " · inativo"}</span>
                    </summary>
                    {editavel ? (
                      <FormAcao acao={salvarCorte} limparAoSalvar={false} className="mt-3 gap-3">
                        <input type="hidden" name="id" value={c.id} />
                        <Campos c={c} />
                        <div><BotaoEnviar variant="outline" className="h-10 px-4">Salvar alterações</BotaoEnviar></div>
                      </FormAcao>
                    ) : <p className="mt-2 text-xs text-muted-foreground">Corte do grupo: só o administrador altera.</p>}
                  </details>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Pratos e cortes que consomem</h2>
        <p className="text-sm text-muted-foreground">Quanto de cada corte sai a cada prato vendido. Prato com o mesmo nome do Gibar é ligado sozinho; os outros se ligam em <Link href="/porcionados/vendas" className="underline">Vendas ligadas aos pratos</Link>.</p>
        {cortesAtivos.length ? (
          <details className="rounded-xl border p-3">
            <summary className="min-h-8 cursor-pointer text-sm font-semibold">Novo prato</summary>
            <div className="mt-3"><FormPrato key={pratos.length} cortes={cortesAtivos} /></div>
          </details>
        ) : <p className="text-sm text-muted-foreground">Cadastre um corte antes de montar pratos.</p>}
        {!pratos.length ? <p className="text-sm text-muted-foreground">Nenhum prato cadastrado nesta casa.</p> : (
          <ul className="divide-y rounded-xl border text-sm">
            {pratos.map((p) => (
              <li key={p.id} className={cn("px-3 py-2", !p.ativo && "bg-muted/40 text-muted-foreground")}>
               <details>
                <summary className="grid min-h-10 cursor-pointer gap-0.5 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] sm:items-center sm:gap-3">
                <span className="font-medium">{p.nome}{p.executivo ? <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal">executivo</span> : null}{p.ativo ? "" : " · inativo"}</span>
                <span className="text-muted-foreground">
                  {p.pratos_porcionados_itens.map((i) => {
                    const c = corteId.get(i.corte_id)
                    return c ? `${c.controle === "porcao" ? `${numero(i.quantidade)} × ` : ""}${nomeCorte(c)}${c.controle === "porcao" ? "" : ` · ${qtd(i.quantidade, c.controle)}`}` : "corte"
                  }).join(" + ") || "sem cortes"}
                </span>
                </summary>
                <div className="mt-3"><FormPrato prato={p} cortes={cortes.filter((c) => c.ativo || p.pratos_porcionados_itens.some((i) => i.corte_id === c.id))} /></div>
               </details>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
