import Link from "next/link"
import {
  ArrowUpRight, Beef, ChartPie, CookingPot, Scissors, Boxes, ChevronRight, ClipboardCheck, History, ListChecks, Receipt, Ruler, Truck, type LucideIcon,
} from "lucide-react"
import { ehGestor, podeVerCustos, temFuncao, type Funcao, type Sessao } from "@/lib/sessao"
import { cn } from "@/lib/utils"

type Cartao = {
  href: string
  titulo: string
  descricao: string
  icone: LucideIcon
  contador?: number
  aviso?: string
  de?: Funcao[]  // funções para as quais é a rotina principal (vai para o começo)
}

// Central de Proteínas: tudo do açougue à cozinha num só lugar. Cada pessoa vê só o que a sua função abre
// (as mesmas regras das telas), e as rotinas da própria função vêm primeiro.
export function Central({ s, nAguardando, nDevolvidas, nReceber }: { s: Sessao; nAguardando: number; nDevolvidas: number; nReceber: number }) {
  const gerencia = podeVerCustos(s)
  const acougue = temFuncao(s, "acougue")
  const nutricao = temFuncao(s, "nutricao")
  const operacao: Cartao[] = [
    ...(acougue ? [{ href: "/porcionados/producao", titulo: "Beneficiamento", descricao: "Caixa, peças, cortes e rendimento", icone: Beef, de: ["acougue"] as Funcao[],
      contador: nDevolvidas, aviso: "para corrigir" }] : []),
    ...(nutricao || gerencia ? [{ href: "/porcionados/conferencia", titulo: "Conferência", descricao: "Receber a produção do açougue", icone: ClipboardCheck, de: ["nutricao"] as Funcao[],
      contador: nAguardando, aviso: "aguardando" }] : []),
    ...(temFuncao(s, "nutricao", "cozinha") || gerencia ? [{ href: "/porcionados", titulo: "Estoque de porções", descricao: "Saldo por corte, lotes e validade", icone: Boxes, de: ["cozinha"] as Funcao[] }] : []),
    ...(nutricao || gerencia ? [{ href: "/porcionados/saidas", titulo: "Movimentações", descricao: "Saídas por perda, validade e equipe", icone: ArrowUpRight, de: ["nutricao"] as Funcao[] }] : []),
    ...(nutricao || gerencia ? [{ href: "/porcionados/preparos", titulo: "Massas e recheios", descricao: "A carne baixa pelo lote produzido", icone: CookingPot, de: ["nutricao"] as Funcao[] }] : []),
    ...(nutricao || gerencia ? [{ href: "/porcionados/transferencias", titulo: "Transferências", descricao: "Enviar e receber de outra casa", icone: Truck, de: ["nutricao"] as Funcao[],
      contador: nReceber, aviso: "para receber" }] : []),
    ...(nutricao || gerencia ? [{ href: "/porcionados/aparas", titulo: "Aparas", descricao: "Hambúrguer, preparo, equipe ou descarte", icone: Scissors, de: ["nutricao"] as Funcao[] }] : []),
    ...(temFuncao(s, "inventario", "nutricao") || gerencia ? [{ href: "/porcionados/inventario", titulo: "Inventário", descricao: "Contagem cega das porções", icone: ListChecks, de: ["inventario"] as Funcao[] }] : []),
  ]
  const gestao: Cartao[] = [
    ...(gerencia ? [{ href: "/porcionados/aproveitamento", titulo: "Aproveitamento", descricao: "Rendimento, perdas e desperdício em R$", icone: ChartPie }] : []),
    ...(nutricao || gerencia ? [{ href: "/porcionados/vendas", titulo: "Auditoria de vendas", descricao: "Vendas do Gibar que baixam as porções", icone: Receipt }] : []),
    ...(nutricao || gerencia ? [{ href: "/porcionados/conferencia#historico", titulo: "Histórico", descricao: "Produções conferidas e recebidas", icone: History }]
      : acougue ? [{ href: "/porcionados/producao", titulo: "Histórico", descricao: "Minhas produções e o que a nutrição recebeu", icone: History }] : []),
    ...(ehGestor(s) ? [{ href: "/porcionados/cortes", titulo: "Cortes e pratos", descricao: "Cadastro dos cortes e da composição dos pratos", icone: Ruler }] : []),
  ]
  // a rotina da própria função primeiro (a ordem entre elas é mantida)
  const minha = (c: Cartao) => (c.de ?? []).some((f) => s.funcoes.includes(f)) && !ehGestor(s)
  operacao.sort((a, b) => Number(minha(b)) - Number(minha(a)))

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Proteínas</h1>
        <p className="text-sm text-muted-foreground">Do beneficiamento no açougue ao estoque de porções da cozinha.</p>
      </div>
      <Secao titulo="Operação" cartoes={operacao} destaque={!ehGestor(s)} />
      {gestao.length ? <Secao titulo="Gestão e inteligência" cartoes={gestao} /> : null}
    </div>
  )
}


function Secao({ titulo, cartoes, destaque = false }: { titulo: string; cartoes: Cartao[]; destaque?: boolean }) {
  if (!cartoes.length) return null
  return (
    <section className="grid gap-3" aria-label={titulo}>
      <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">{titulo}</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        {cartoes.map((c, k) => <CartaoCentral key={c.titulo} c={c} principal={destaque && k === 0} />)}
      </div>
    </section>
  )
}

function CartaoCentral({ c, principal }: { c: Cartao; principal: boolean }) {
  const Icone = c.icone
  return (
    <Link href={c.href}
      className={cn("group relative flex min-h-36 flex-col gap-3 rounded-2xl border p-4 transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.99] sm:min-h-40",
        principal ? "border-laranja bg-laranja text-painel shadow-sm shadow-laranja/20" : "bg-card hover:border-laranja/40")}>
      <span className={cn("flex size-11 items-center justify-center rounded-xl", principal ? "bg-painel/10 text-painel" : "bg-laranja/10 text-laranja")}>
        <Icone className="size-[22px]" aria-hidden />
      </span>
      {c.contador ? (
        <span className={cn("absolute right-3 top-3 flex h-6 min-w-6 items-center justify-center rounded-full px-2 text-xs font-bold tabular-nums",
          principal ? "bg-painel text-white" : "bg-laranja text-painel")} title={`${c.contador} ${c.aviso ?? ""}`}>
          {c.contador}<span className="sr-only"> {c.aviso}</span>
        </span>
      ) : null}
      <span className="mt-auto grid gap-0.5">
        <span className="flex items-center gap-1 text-[15px] font-semibold leading-tight">
          {c.titulo}<ChevronRight className="size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" aria-hidden />
        </span>
        <span className={cn("text-xs leading-snug", principal ? "text-painel" : "text-muted-foreground")}>{c.descricao}</span>
      </span>
    </Link>
  )
}
