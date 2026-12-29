import "server-only"
import { ehGestor, inicioDoPapel, podeVerCustos, temFuncao, type Funcao, type Sessao } from "@/lib/sessao"
import type { AcaoRapida, GrupoMenu, ItemMenu } from "@/components/navegacao"

// Números do menu (pendências), lidos pelo layout
export type Contadores = { compras: number; pedidoEstoque: number; aConferir: number; devolvidas: number }

const NOME_PAPEL = { admin: "Administrador", gestor: "Proprietário", gerente: "Gerência", producao: "Produção", estoquista: "Estoque", contagem: "Contagem", setor: "Setor" } as const
const NOME_FUNCAO = { acougue: "Açougue", nutricao: "Nutrição", cozinha: "Cozinha", inventario: "Inventário" } as const

// "Proprietário", "Gerência · Nutrição", "Açougue, Cozinha"
export function descricaoUsuario(s: Sessao): string {
  const papel = s.papel ? NOME_PAPEL[s.papel] : ""
  if (s.papel === "setor" || (!ehGestor(s) && s.funcoes.length)) {
    const f = s.funcoes.map((x) => NOME_FUNCAO[x]).join(", ")
    return s.papel === "setor" ? f : `${papel} · ${f}`
  }
  return papel
}

// Menu por categorias, barra inferior e ações rápidas. Cada item só aparece para quem pode abrir a página
// (as mesmas regras de exigirCustos / exigirGerencia / exigirProducao / exigirFuncao das telas).
export function montarMenu(s: Sessao, n: Contadores, grupo = false): {
  grupos: GrupoMenu[]; inicio: string; estoque?: ItemMenu; alertas?: ItemMenu; acoes: AcaoRapida[]
} {
  const custos = podeVerCustos(s)
  const gestor = ehGestor(s)
  const setor = s.papel === "setor"
  const veEstoque = gestor || s.papel === "gerente" || s.papel === "estoquista"

  const estoque: ItemMenu = { href: "/estoque", rotulo: "Estoque", icone: "estoque", contador: n.pedidoEstoque, aviso: "pedido da última contagem para emitir" }
  const pendentes = {
    contador: (temFuncao(s, "nutricao") ? n.aConferir : 0) + (temFuncao(s, "acougue") ? n.devolvidas : 0),
    aviso: temFuncao(s, "nutricao") ? "produções para conferir" : "produções para corrigir",
  }
  const proteinas: ItemMenu = {
    href: "/proteinas", rotulo: "Carnes", icone: "proteinas", ...pendentes,
    ativoEm: ["/porcionados"], exceto: ["/porcionados/inicio"],
  }
  // quem é do setor trabalha numa tela só: as suas tarefas (o painel de carnes é da gerência)
  const tarefas: ItemMenu = { href: "/porcionados/inicio", rotulo: setor ? "Minhas tarefas" : "Tarefas do setor", icone: "tarefas",
    ...(custos ? {} : { ...pendentes, ativoEm: ["/porcionados"] }) }
  const grupos = ([
    { id: "inicio", rotulo: "Início", itens: [
      ...(gestor ? [{ href: "/inicio", rotulo: "Visão geral", icone: "inicio" }] : []),
      ...(grupo ? [{ href: "/grupo", rotulo: "Grupo", icone: "casas" }] : []),
      ...(setor && s.funcoes.length ? [tarefas] : []),
      ...(gestor ? [{ href: "/alertas", rotulo: "Alertas", icone: "alertas" }] : []),
    ] },
    { id: "gestao", rotulo: "Gestão", itens: custos ? [
      { href: "/cmv", rotulo: "CMV", icone: "cmv" },
      { href: "/vendas", rotulo: "Vendas", icone: "vendas" },
    ] : [] },
    { id: "cardapio", rotulo: "Engenharia de cardápio", itens: [
      ...(gestor || s.papel === "gerente" || s.papel === "producao" ? [{ href: "/fichas", rotulo: "Fichas técnicas", icone: "fichas" }] : []),
      ...(gestor || s.papel === "producao" ? [{ href: "/subprodutos", rotulo: "Preparos e bases", icone: "preparos" }] : []),
      ...(gestor ? [{ href: "/insumos", rotulo: "Insumos", icone: "insumos" }] : []),
    ] },
    { id: "suprimentos", rotulo: "Suprimentos", itens: [
      ...(gestor ? [{ href: "/pendencias", rotulo: "Compras", icone: "compras", contador: n.compras, aviso: "compras para conferir" }] : []),
      ...(veEstoque ? [estoque, { href: "/recebimento", rotulo: "Recebimento de carnes", icone: "recebimento" }] : []),
      ...(s.papel === "contagem" ? [{ href: "/estoque/contagem", rotulo: "Contagem", icone: "contagem" }] : []),
    ] },
    { id: "operacoes", rotulo: "Operações", itens: [
      ...(custos ? [proteinas] : []),
      ...(s.funcoes.length && !setor && !gestor ? [tarefas] : []),
    ] },
    { id: "admin", rotulo: "Administração", itens: [
      ...(gestor ? [{ href: "/casa", rotulo: "Dados da casa", icone: "casa" }] : []),
      ...(s.admin ? [{ href: "/casas", rotulo: "Casas", icone: "casas" }, { href: "/usuarios", rotulo: "Usuários", icone: "usuarios" }, { href: "/pesquisa-clima", rotulo: "Pesquisa de clima", icone: "pesquisa" }] : []),
    ] },
  ] as GrupoMenu[]).filter((g) => g.itens.length)

  // barra inferior do celular: Estoque (o da casa ou o de porções) e Alertas só para quem tem
  const estoqueBarra: ItemMenu | undefined = veEstoque ? estoque
    : s.papel === "contagem" ? { href: "/estoque/contagem", rotulo: "Estoque", icone: "contagem" }
    : temFuncao(s, "nutricao", "cozinha") ? { href: "/porcionados", rotulo: "Estoque", icone: "estoque" }
    : undefined
  const alertas: ItemMenu | undefined = gestor ? { href: "/alertas", rotulo: "Alertas", icone: "alertas" } : undefined

  // botão "+": as ações mais usadas por cada perfil (a primeira é a principal; o proprietário começa pelas suas)
  const doGestor = (gestor ? [
    { href: "/pendencias/notas", rotulo: "Importar notas de compra", icone: "notas" },
    { href: "/fichas/nova", rotulo: "Nova ficha técnica", icone: "fichas" },
    { href: "/subprodutos/novo", rotulo: "Novo preparo", icone: "preparos" },
    { href: "/insumos/novo", rotulo: "Novo insumo", icone: "insumos" },
  ] : []) as AcaoRapida[]
  // o administrador recebe todas as funções de setor; nas ações rápidas, fica só com as dele
  const f = (...x: Funcao[]) => !s.admin && temFuncao(s, ...x)
  const acoes = ([
    ...doGestor,
    ...(f("acougue") ? [
      { href: "/porcionados/producao/beneficiamento?nova=1", rotulo: "Novo beneficiamento", descricao: "Produto, peças e cortes", icone: "beneficiamento" },
      { href: "/porcionados/producao/nova?nova=1", rotulo: "Produção simples", descricao: "Só as quantidades", icone: "novo" },
    ] : []),
    ...(f("nutricao") ? [{ href: "/porcionados/conferencia", rotulo: "Conferir produção", descricao: n.aConferir ? `${n.aConferir} aguardando` : "Produções do açougue", icone: "conferencia" }] : []),
    ...(f("inventario", "nutricao") ? [{ href: "/porcionados/inventario/contar", rotulo: "Contar porções", descricao: "Inventário cego", icone: "inventario" }] : []),
    ...(f("nutricao") ? [{ href: "/porcionados/saidas/nova", rotulo: "Registrar perda ou descarte", descricao: "Perda, validade, equipe", icone: "saida" }] : []),
    ...(veEstoque ? [{ href: "/recebimento/novo?nova=1", rotulo: "Novo recebimento", descricao: "Carnes: nota, produto e quilos", icone: "recebimento" }] : []),
    ...(veEstoque || s.papel === "contagem" ? [{ href: "/estoque/contagem", rotulo: "Contagem de estoque", icone: "contagem" }] : []),
  ] as AcaoRapida[]).slice(0, 6)

  return { grupos, inicio: inicioDoPapel(s), estoque: estoqueBarra, alertas, acoes }
}
