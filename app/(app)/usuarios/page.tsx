import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { inicioDoPapel, obterSessao } from "@/lib/sessao"
import { dataHora } from "@/lib/formato"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada, Selecao } from "@/components/campos"
import { cn } from "@/lib/utils"
import { alternarUsuario, criarUsuario, pedirNovaSenha, salvarFuncoes, salvarNiveis } from "./actions"

export const metadata: Metadata = { title: "Usuários" }

const NIVEIS = [
  { valor: 1, papel: "contagem", nome: "1 · Contagem", descricao: "Só a contagem de estoque." },
  { valor: 2, papel: "estoquista", nome: "2 · Estoque", descricao: "Contagem + pedido da semana e estoque (sem R$)." },
  { valor: 3, papel: "gerente", nome: "3 · Gerência", descricao: "Estoque + painel de CMV, preço das fichas e estoque mínimo." },
  { valor: 4, papel: "gestor", nome: "4 · Proprietário", descricao: "Tudo na casa." },
  { valor: 5, papel: "producao", nome: "Produção", descricao: "Bartender e cozinheiro: fichas e preparos, sem nenhum valor em R$. Não inclui estoque." },
] as const
const NIVEL_DO_PAPEL: Record<string, number> = { contagem: 1, estoquista: 2, gerente: 3, gestor: 4, producao: 5 }
// Funções por setor (0037): não incluem umas às outras e somam-se ao nível
const FUNCOES_SETOR = [
  { valor: "acougue", nome: "Açougue", descricao: "Registra o beneficiamento. Vê só as próprias produções." },
  { valor: "nutricao", nome: "Nutrição", descricao: "Confere a produção, vê o estoque de porções e as aparas." },
  { valor: "cozinha", nome: "Cozinha", descricao: "Vê as porções disponíveis para o serviço." },
  { valor: "inventario", nome: "Inventário", descricao: "Conta as porções sem ver o saldo esperado." },
] as const

type Usuario = {
  user_id: string; nome: string; email: string | null; admin: boolean; ativo: boolean; ultimo_acesso: string | null
  acessos: { estab: string; papel: string }[]
}

// Usuários (só administrador): criar login, nível por casa, ativar/desativar
export default async function Usuarios() {
  const s = await obterSessao()
  if (!s.casa) redirect("/sem-acesso")
  if (!s.admin) redirect(inicioDoPapel(s))
  const supabase = await createClient()
  const [{ data, error }, funcoesRes] = await Promise.all([
    supabase.rpc("listar_usuarios_miseo"),
    supabase.from("funcoes_usuario").select("user_id, estabelecimento_id, funcao"),
  ])
  const usuarios = (data ?? []) as Usuario[]
  const comFuncoes = !funcoesRes.error
  const funcoesDe = new Set(((funcoesRes.data ?? []) as { user_id: string; estabelecimento_id: string; funcao: string }[])
    .map((f) => `${f.user_id}|${f.estabelecimento_id}|${f.funcao}`))

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="text-xl font-semibold">Usuários</h1>
        <p className="text-sm text-muted-foreground">Crie logins e defina o nível de acesso de cada pessoa em cada casa. Do 1 ao 4, cada nível inclui o anterior.</p>
      </div>

      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {NIVEIS.map((n) => (
          <li key={n.valor} className="rounded-xl border px-3 py-2.5">
            <div className="font-semibold">{n.nome}</div>
            <div className="text-sm text-muted-foreground">{n.descricao}</div>
          </li>
        ))}
      </ul>
      {comFuncoes ? (
        <div className="grid gap-2">
          <p className="text-sm text-muted-foreground">
            Funções por setor (proteínas porcionadas): cada função dá acesso só à parte daquele setor e não inclui as outras.
            Quem tem só funções numa casa não vê fichas, custos nem estoque geral. Quem registra uma produção nunca a confere.
          </p>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {FUNCOES_SETOR.map((f) => (
              <li key={f.valor} className="rounded-xl border border-dashed px-3 py-2.5">
                <div className="font-semibold">{f.nome}</div>
                <div className="text-sm text-muted-foreground">{f.descricao}</div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <section className="grid gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Novo usuário</h2>
        <FormAcao acao={criarUsuario} className="gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo rotulo="Nome"><Entrada name="nome" required maxLength={80} placeholder="ex.: Éder Henrique Leonel Cardoso" className="h-11" /></Campo>
            <Campo rotulo="E-mail (login)"><Entrada name="email" type="email" required autoComplete="off" className="h-11" /></Campo>
            <Campo rotulo="Senha provisória (mínimo 8 caracteres)"><Entrada name="senha" type="password" required minLength={8} autoComplete="new-password" className="h-11" /></Campo>
            <Campo rotulo="Casa">
              <Selecao name="casa" defaultValue={s.casa.id} className="h-11">
                {s.casas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                <option value="todas">Todas as casas</option>
              </Selecao>
            </Campo>
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Nível de acesso</legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {NIVEIS.map((n) => (
                <label key={n.valor} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 has-[:checked]:border-foreground has-[:checked]:bg-muted">
                  <input type="radio" name="nivel" value={n.valor} required defaultChecked={n.valor === 1} className="mt-1" />
                  <span><span className="block text-sm font-medium">{n.nome}</span><span className="block text-xs text-muted-foreground">{n.descricao}</span></span>
                </label>
              ))}
              {comFuncoes ? (
                <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-dashed px-3 py-2 has-[:checked]:border-foreground has-[:checked]:bg-muted">
                  <input type="radio" name="nivel" value={0} className="mt-1" />
                  <span><span className="block text-sm font-medium">Sem nível</span><span className="block text-xs text-muted-foreground">Só as funções do setor marcadas abaixo.</span></span>
                </label>
              ) : null}
            </div>
          </fieldset>
          {comFuncoes ? (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Funções do setor (opcional)</legend>
              <div className="flex flex-wrap gap-2">
                {FUNCOES_SETOR.map((f) => (
                  <label key={f.valor} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm has-[:checked]:border-foreground has-[:checked]:bg-muted">
                    <input type="checkbox" name="funcoes" value={f.valor} /> {f.nome}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div><BotaoEnviar className="h-11 px-5" enviando="Criando…">Criar usuário</BotaoEnviar></div>
        </FormAcao>
      </section>

      <section className="grid gap-2">
        <h2 className="text-base font-semibold">Usuários cadastrados</h2>
        {error ? <p className="text-sm text-muted-foreground">Não foi possível carregar os usuários agora. Atualize a página; se continuar, avise o suporte.</p> : (
          <ul className="divide-y rounded-xl border">
            {usuarios.map((u) => {
              const nivelEm = new Map(u.acessos.map((a) => [a.estab, NIVEL_DO_PAPEL[a.papel] ?? 0]))
              return (
                <li key={u.user_id} className={cn("grid gap-2 px-3 py-3", !u.ativo && "bg-muted/40 text-muted-foreground")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium">{u.nome}{u.admin ? <span className="ml-2 rounded-full bg-foreground px-2 py-0.5 text-xs text-background">Administrador</span> : null}{!u.ativo ? " · desativado" : ""}</div>
                      <div className="truncate text-xs text-muted-foreground">{u.email ?? "—"} · último acesso {u.ultimo_acesso ? dataHora(u.ultimo_acesso) : "nunca"}</div>
                    </div>
                    {!u.admin && u.user_id !== s.userId ? (
                      <div className="flex flex-wrap items-start gap-1">
                        {u.ativo ? (
                          <FormAcao acao={pedirNovaSenha.bind(null, u.user_id)} className="gap-1">
                            <BotaoEnviar variant="ghost" className="h-10 px-3 text-xs" enviando="…">Pedir nova senha no próximo acesso</BotaoEnviar>
                          </FormAcao>
                        ) : null}
                        <FormAcao acao={alternarUsuario.bind(null, u.user_id, u.nome, !u.ativo)} className="gap-1">
                          <BotaoEnviar variant="ghost" className="h-10 px-3 text-xs" enviando="…">{u.ativo ? "Desativar" : "Ativar"}</BotaoEnviar>
                        </FormAcao>
                      </div>
                    ) : null}
                  </div>
                  {u.admin ? <p className="text-xs text-muted-foreground">Administrador: acesso completo a todas as casas.</p> : (
                    <FormAcao acao={salvarNiveis.bind(null, u.user_id)} limparAoSalvar={false} className="gap-2">
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {s.casas.map((c) => (
                          <label key={c.id} className="grid gap-1 text-xs text-muted-foreground">{c.nome}
                            <Selecao name={`nivel_${c.id}`} defaultValue={String(nivelEm.get(c.id) ?? 0)} className="h-10 text-sm">
                              <option value="0">{comFuncoes ? "Sem nível" : "Sem acesso"}</option>
                              {NIVEIS.map((n) => <option key={n.valor} value={n.valor}>{n.nome}</option>)}
                            </Selecao>
                          </label>
                        ))}
                      </div>
                      <div><BotaoEnviar variant="outline" className="h-10 px-4">Salvar acessos</BotaoEnviar></div>
                    </FormAcao>
                  )}
                  {!u.admin && comFuncoes ? (
                    <details className="rounded-lg border px-3 py-2">
                      <summary className="cursor-pointer text-sm font-medium">
                        Funções do setor
                        <span className="ml-2 font-normal text-muted-foreground">
                          {s.casas.flatMap((c) => FUNCOES_SETOR.filter((f) => funcoesDe.has(`${u.user_id}|${c.id}|${f.valor}`)).map((f) => `${f.nome} (${c.nome})`)).join(", ") || "nenhuma"}
                        </span>
                      </summary>
                      <FormAcao acao={salvarFuncoes.bind(null, u.user_id)} limparAoSalvar={false} className="mt-2 gap-2">
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {s.casas.map((c) => (
                            <fieldset key={c.id} className="grid gap-1 rounded-lg border px-3 py-2">
                              <legend className="px-1 text-xs text-muted-foreground">{c.nome}</legend>
                              <input type="hidden" name={`casa_${c.id}`} value="1" />
                              <div className="flex flex-wrap gap-x-3 gap-y-1">
                                {FUNCOES_SETOR.map((f) => (
                                  <label key={f.valor} className="flex min-h-9 items-center gap-1.5 text-sm">
                                    <input type="checkbox" name={`funcao_${c.id}`} value={f.valor} defaultChecked={funcoesDe.has(`${u.user_id}|${c.id}|${f.valor}`)} /> {f.nome}
                                  </label>
                                ))}
                              </div>
                            </fieldset>
                          ))}
                        </div>
                        <div><BotaoEnviar variant="outline" className="h-10 px-4">Salvar funções</BotaoEnviar></div>
                      </FormAcao>
                    </details>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
