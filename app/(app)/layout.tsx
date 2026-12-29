import { ehGestor, obterSessao, podeVerCustos, temFuncao } from "@/lib/sessao"
import { createClient } from "@/lib/supabase/server"
import { descricaoUsuario, montarMenu } from "@/lib/menu"
import { EstruturaApp } from "@/components/estrutura-app"
import { DestravarTela } from "@/components/destravar-tela"
import { aceitarTermos, sair } from "./actions"
import { AceiteTermos } from "@/components/aceite-termos"
import { VERSAO_TERMOS } from "@/lib/empresa"
import { FormSenha } from "@/components/form-senha"

export default async function LayoutApp({ children }: { children: React.ReactNode }) {
  const s = await obterSessao()
  const supabase = await createClient()
  const custos = podeVerCustos(s)
  // as leituras do menu saem juntas
  const [aceite, conferencias, contagem, producoes, devolvidas, grupo] = await Promise.all([
    // aceite dos Termos e da Privacidade (0029); sem a migração, segue sem pedir
    supabase.from("aceites_termos").select("id").eq("user_id", s.userId).eq("versao", VERSAO_TERMOS).limit(1),
    // compras esperando conferência na casa (número em Compras)
    custos && s.casa
      ? supabase.from("conferencias_preco").select("id, historico_precos!conferencias_preco_historico_preco_id_fkey!inner(id)", { count: "exact", head: true }).eq("estabelecimento_id", s.casa.id).eq("status", "aberta").eq("historico_precos.status", "pendente")
      : null,
    // pedido da última contagem ainda não emitido (0056): aviso no Estoque
    s.casa && (ehGestor(s) || s.papel === "gerente" || s.papel === "estoquista")
      ? supabase.rpc("pedido_pendente", { p_estab: s.casa.id })
      : null,
    // produções do açougue aguardando conferência (0037): número em Carnes e nas tarefas da nutrição
    s.casa && temFuncao(s, "nutricao")
      ? supabase.from("producoes_porcionados").select("id", { count: "exact", head: true }).eq("estabelecimento_id", s.casa.id).eq("status", "aguardando")
      : null,
    // produções devolvidas ao próprio açougueiro para corrigir
    s.casa && temFuncao(s, "acougue")
      ? supabase.from("producoes_porcionados").select("id", { count: "exact", head: true })
          .eq("estabelecimento_id", s.casa.id).eq("status", "reconferencia").eq("produzido_por", s.userId)
      : null,
    // visão do grupo (0060): só pergunta a quem é proprietário em mais de uma casa
    ehGestor(s) && s.casas.length > 1 ? supabase.rpc("pode_ver_grupo") : null,
  ])
  if (s.trocarSenha) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md items-center px-4">
        <div className="grid w-full gap-4 rounded-xl border bg-card p-6 shadow-sm">
          <h1 className="text-xl font-semibold">Crie a sua senha</h1>
          <p className="text-sm text-muted-foreground">A senha atual é provisória. Escolha uma que só você saiba para continuar.</p>
          <FormSenha />
          <form action={sair}><button type="submit" className="min-h-11 text-sm text-muted-foreground underline">Sair</button></form>
        </div>
      </main>
    )
  }
  if (!aceite.error && !aceite.data?.length) return <AceiteTermos nome={s.nome} acao={aceitarTermos} sair={sair} />

  const menu = montarMenu(s, {
    compras: conferencias?.count ?? 0,
    pedidoEstoque: contagem?.data === true ? 1 : 0,
    aConferir: producoes?.count ?? 0,
    devolvidas: devolvidas?.count ?? 0,
  }, grupo?.data === true)

  return (
    <EstruturaApp menu={menu} casas={s.casa ? { casas: s.casas, atual: s.casa.id } : null} casa={s.casa}
      usuario={{ nome: s.nome || s.email, email: s.email, papel: descricaoUsuario(s) }} sair={sair}>
      <DestravarTela />
      {s.casa ? (
        children
      ) : (
        <div className="mx-auto max-w-md rounded-xl border p-6 text-sm">
          <h1 className="mb-2 text-base font-semibold">Sem acesso a nenhuma casa</h1>
          <p className="text-muted-foreground">
            Seu usuário ({s.email}) ainda não tem perfil ativo ou acesso a uma casa. Peça ao administrador para
            liberar o seu acesso.
          </p>
          <form action={sair} className="mt-4 hidden md:block">
            <button type="submit" className="min-h-11 rounded-lg border px-4 text-sm hover:bg-muted">Sair</button>
          </form>
        </div>
      )}
    </EstruturaApp>
  )
}
