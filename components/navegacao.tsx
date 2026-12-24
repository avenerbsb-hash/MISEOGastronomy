"use client"

import { useCallback, useEffect, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  ArrowUpRight, Beef, Bell, BookOpen, Boxes, Building2, ChefHat, ChevronDown, ChevronsLeft, ChevronsRight, ClipboardCheck,
  ClipboardList, Drumstick, FileUp, House, LayoutGrid, ListChecks, LogOut, Menu as IconeMenu, MessageSquareText, Package, PackageCheck, PieChart, Plus,
  ShoppingCart, Store, TrendingUp, Users, X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { LogoMiseo, SimboloMiseo } from "@/components/logo-miseo"
import { SeletorCasa } from "@/components/seletor-casa"

// Ícones por nome (o servidor monta o menu; o navegador desenha)
const ICONES = {
  inicio: House, alertas: Bell, cmv: PieChart, vendas: TrendingUp, fichas: BookOpen, preparos: ChefHat, insumos: Package,
  compras: ShoppingCart, estoque: Boxes, contagem: ClipboardList, proteinas: Drumstick, tarefas: LayoutGrid, casa: Store,
  casas: Building2, usuarios: Users, beneficiamento: Beef, conferencia: ClipboardCheck, saida: ArrowUpRight,
  inventario: ListChecks, notas: FileUp, novo: Plus, recebimento: PackageCheck, pesquisa: MessageSquareText,
} as const
export type NomeIcone = keyof typeof ICONES

export type ItemMenu = {
  href: string
  rotulo: string
  icone: NomeIcone
  contador?: number
  aviso?: string
  ativoEm?: string[]  // outros endereços que acendem este item (ex.: /porcionados/* acende Proteínas)
  exceto?: string[]   // endereços que não acendem (ex.: /porcionados/inicio é Tarefas do setor)
}
export type GrupoMenu = { id: string; rotulo: string; itens: ItemMenu[] }
export type AcaoRapida = { href: string; rotulo: string; descricao?: string; icone: NomeIcone }
export type Casas = { casas: { id: string; nome: string; papel: "admin" | "gestor" | "gerente" | "producao" | "estoquista" | "contagem" | "setor" }[]; atual: string }
export type Usuario = { nome: string; email: string; papel: string }
type Sair = () => Promise<void>

const CHAVE_RECOLHIDO = "miseo_menu_recolhido"
const CHAVE_GRUPOS = "miseo_menu_grupos"

function dentro(atual: string, href: string): boolean {
  return atual === href || atual.startsWith(href + "/")
}
// item aceso: o de endereço mais específico que contém a página
function itemAtivo(itens: ItemMenu[], atual: string): string | undefined {
  let melhor: { href: string; n: number } | undefined
  for (const i of itens) {
    if (i.exceto?.some((e) => dentro(atual, e))) continue
    for (const h of [i.href, ...(i.ativoEm ?? [])]) {
      if (dentro(atual, h) && (!melhor || h.length > melhor.n)) melhor = { href: i.href, n: h.length }
    }
  }
  return melhor?.href
}

function Contador({ n, aviso, compacto }: { n: number; aviso?: string; compacto?: boolean }) {
  const texto = `${n} ${aviso ?? "pendências"}`
  if (compacto) return <span className="absolute right-2 top-2 size-2.5 rounded-full bg-laranja ring-2 ring-painel" title={texto}><span className="sr-only">{texto}</span></span>
  return (
    <span className="ml-auto flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-laranja px-1.5 text-[11px] font-bold leading-none tabular-nums text-painel" title={texto}>
      {n > 99 ? "99+" : n}<span className="sr-only"> {aviso ?? "pendências"}</span>
    </span>
  )
}

type Dica = { texto: string; y: number } | null
type MostrarDica = (d: Dica) => void

function LinkMenu({ i, ativo, recolhido, aoEscolher, dica }: { i: ItemMenu; ativo: boolean; recolhido: boolean; aoEscolher?: () => void; dica?: MostrarDica }) {
  const Icone = ICONES[i.icone]
  const mostrar = (e: React.SyntheticEvent<HTMLElement>) => {
    if (!recolhido || !dica) return
    const r = e.currentTarget.getBoundingClientRect()
    dica({ texto: i.rotulo + (i.contador ? ` · ${i.contador}` : ""), y: r.top + r.height / 2 })
  }
  const esconder = () => dica?.(null)
  return (
    <Link href={i.href} onClick={aoEscolher} aria-current={ativo ? "page" : undefined}
      onMouseEnter={mostrar} onMouseLeave={esconder} onFocus={mostrar} onBlur={esconder}
      className={cn(
        "group/item relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-laranja/70",
        recolhido && "justify-center px-0",
        ativo ? "bg-white/15 text-white before:absolute before:inset-y-0 before:left-0 before:w-1 before:rounded-l-xl before:bg-laranja" : "text-painel-texto hover:bg-white/[0.06] hover:text-white",
      )}>
      <Icone className={cn("size-5 shrink-0", ativo ? "text-laranja" : "text-painel-texto group-hover/item:text-white")} aria-hidden />
      {recolhido ? (
        <>
          <span className="sr-only">{i.rotulo}</span>
          {i.contador ? <Contador n={i.contador} aviso={i.aviso} compacto /> : null}
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{i.rotulo}</span>
          {i.contador ? <Contador n={i.contador} aviso={i.aviso} /> : null}
        </>
      )}
    </Link>
  )
}

// Categorias que abrem e fecham; a da página atual fica sempre aberta. A escolha fica guardada neste navegador.
function Categorias({ grupos, recolhido, aoEscolher, dica }: { grupos: GrupoMenu[]; recolhido: boolean; aoEscolher?: () => void; dica?: MostrarDica }) {
  const atual = usePathname()
  const todos = grupos.flatMap((g) => g.itens)
  const ativoHref = itemAtivo(todos, atual)
  const grupoAtivo = grupos.find((g) => g.itens.some((i) => i.href === ativoHref))?.id
  const [fechados, setFechados] = useState<string[]>([])
  useEffect(() => { try { setFechados(JSON.parse(localStorage.getItem(CHAVE_GRUPOS) ?? "[]")) } catch {} }, [])
  const alternar = (id: string) => setFechados((f) => {
    const novo = f.includes(id) ? f.filter((x) => x !== id) : [...f, id]
    try { localStorage.setItem(CHAVE_GRUPOS, JSON.stringify(novo)) } catch {}
    return novo
  })
  const [nav, setNav] = useState<HTMLElement | null>(null)
  useEffect(() => { nav?.querySelector("[aria-current=page]")?.scrollIntoView({ block: "nearest" }) }, [nav, atual, recolhido])
  // poucos itens: sem cabeçalhos de categoria (ex.: quem é só do açougue)
  const semCabecalho = todos.length <= 4

  return (
    <nav ref={setNav} aria-label="Menu principal" className="grid gap-1">
      {grupos.map((g, k) => {
        const aberto = recolhido || semCabecalho || g.id === grupoAtivo || !fechados.includes(g.id)
        const pendentes = g.itens.reduce((a, i) => a + (i.contador ?? 0), 0)
        return (
          <div key={g.id} className={cn("grid gap-0.5", k > 0 && (recolhido ? "mt-1 border-t border-white/10 pt-2" : semCabecalho ? "" : "mt-1"))}>
            {recolhido || semCabecalho ? null : (
              <button type="button" onClick={() => alternar(g.id)} aria-expanded={aberto} aria-controls={`grupo-${g.id}`}
                className="flex h-8 items-center gap-2 rounded-lg px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-painel-texto/70 transition-colors hover:text-white">
                <span className="min-w-0 flex-1 truncate text-left">{g.rotulo}</span>
                {!aberto && pendentes ? <span className="size-2 rounded-full bg-laranja" aria-label={`${pendentes} pendências`} /> : null}
                <ChevronDown className={cn("size-4 transition-transform duration-200", !aberto && "-rotate-90")} aria-hidden />
              </button>
            )}
            <div id={`grupo-${g.id}`} hidden={!aberto} className="grid gap-0.5">
              {g.itens.map((i) => <LinkMenu key={i.href} i={i} ativo={i.href === ativoHref} recolhido={recolhido} aoEscolher={aoEscolher} dica={dica} />)}
            </div>
          </div>
        )
      })}
    </nav>
  )
}

function Iniciais({ nome }: { nome: string }) {
  const p = nome.trim().split(/\s+/)
  const t = ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase() || "?"
  return <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-laranja/20 text-sm font-semibold text-laranja">{t}</span>
}

function Rodape({ usuario, sair, recolhido }: { usuario: Usuario; sair: Sair; recolhido: boolean }) {
  return (
    <div className={cn("flex items-center gap-2 border-t border-white/10 pt-3", recolhido ? "flex-col" : "px-1")}>
      <span title={recolhido ? `${usuario.nome} · ${usuario.papel}` : usuario.email}><Iniciais nome={usuario.nome} /></span>
      {recolhido ? null : (
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block truncate text-sm font-medium text-white">{usuario.nome}</span>
          <span className="block truncate text-xs text-painel-texto">{usuario.papel} · <Link href="/senha" className="underline underline-offset-2 hover:text-white">trocar senha</Link></span>
        </span>
      )}
      <form action={sair}>
        <button type="submit" aria-label="Sair" title="Sair"
          className="flex size-10 items-center justify-center rounded-xl text-painel-texto transition-colors hover:bg-white/[0.06] hover:text-white">
          <LogOut className="size-5" aria-hidden />
        </button>
      </form>
    </div>
  )
}

// Computador: barra lateral fixa, recolhível (260 px ↔ 72 px). Lembra a escolha neste navegador.
export function MenuLateral({ grupos, casas, usuario, sair, inicio }: { grupos: GrupoMenu[]; casas: Casas; usuario: Usuario; sair: Sair; inicio: string }) {
  const [recolhido, setRecolhido] = useState(false)
  const [dica, setDica] = useState<Dica>(null)
  useEffect(() => { try { setRecolhido(localStorage.getItem(CHAVE_RECOLHIDO) === "1") } catch {} }, [])
  const alternar = () => { setDica(null); setRecolhido((r) => { try { localStorage.setItem(CHAVE_RECOLHIDO, r ? "0" : "1") } catch {} return !r }) }
  return (
    <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col bg-painel text-white transition-[width] duration-200 md:flex print:hidden",
      recolhido ? "w-[72px]" : "w-[260px]")}>
      <div className={cn("flex h-16 shrink-0 items-center", recolhido ? "justify-center" : "justify-between pl-5 pr-2")}>
        <Link href={inicio} className="flex items-center" aria-label="MISEO, início">
          {recolhido ? <SimboloMiseo className="h-5 w-auto" /> : <LogoMiseo negativa className="h-6 w-auto" />}
        </Link>
        {recolhido ? null : (
          <button type="button" onClick={alternar} aria-label="Recolher menu" title="Recolher menu"
            className="flex size-9 items-center justify-center rounded-lg text-painel-texto hover:bg-white/[0.06] hover:text-white">
            <ChevronsLeft className="size-5" />
          </button>
        )}
      </div>
      {recolhido ? (
        <button type="button" onClick={alternar} aria-label="Abrir menu" title="Abrir menu"
          className="mx-auto mb-2 flex size-11 items-center justify-center rounded-xl bg-painel-2 text-painel-texto hover:text-white">
          <ChevronsRight className="size-5" />
        </button>
      ) : (
        <div className="px-3 pb-3"><SeletorCasa casas={casas.casas} atual={casas.atual} escuro /></div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3 [scrollbar-width:thin]" onScroll={() => setDica(null)}>
        <Categorias grupos={grupos} recolhido={recolhido} dica={setDica} />
      </div>
      {recolhido && dica ? (
        // dica do menu recolhido: fica por cima do conteúdo, ao lado do ícone
        <span aria-hidden className="pointer-events-none fixed left-[80px] z-50 -translate-y-1/2 whitespace-nowrap rounded-lg bg-painel-2 px-2.5 py-1.5 text-xs font-medium text-white shadow-lg ring-1 ring-white/10 animate-in fade-in duration-150"
          style={{ top: dica.y }}>
          {dica.texto}
        </span>
      ) : null}
      <div className="shrink-0 px-3 pb-3"><Rodape usuario={usuario} sair={sair} recolhido={recolhido} /></div>
    </aside>
  )
}

// Painel que sobe de baixo (ações rápidas) ou gaveta lateral (menu completo)
function Folha({ aberto, fechar, lado, rotulo, children }: { aberto: boolean; fechar: () => void; lado: "baixo" | "esquerda"; rotulo: string; children: React.ReactNode }) {
  const atual = usePathname()
  useEffect(() => { fechar() }, [atual, fechar])
  useEffect(() => {
    if (!aberto) return
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") fechar() }
    document.addEventListener("keydown", tecla)
    document.body.style.overflow = "hidden"
    return () => { document.removeEventListener("keydown", tecla); document.body.style.overflow = "" }
  }, [aberto, fechar])
  if (!aberto) return null
  return createPortal(
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={rotulo}>
      <button type="button" aria-label="Fechar" onClick={fechar} className="absolute inset-0 bg-black/50 animate-in fade-in duration-200" />
      <div className={cn("absolute flex flex-col bg-painel text-white shadow-2xl",
        lado === "baixo"
          ? "inset-x-0 bottom-0 max-h-[85dvh] rounded-t-3xl px-4 pt-2 animate-in slide-in-from-bottom duration-300"
          : "inset-y-0 left-0 w-[300px] max-w-[86vw] px-3 animate-in slide-in-from-left duration-300")}
        style={lado === "baixo"
          ? { paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }
          : { paddingTop: "max(0.75rem, env(safe-area-inset-top))", paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
        {children}
      </div>
    </div>,
    document.body,
  )
}

function BotaoBarra({ href, rotulo, icone, contador, aceso }: { href: string; rotulo: string; icone: NomeIcone; contador?: number; aceso: boolean }) {
  const Icone = ICONES[icone]
  return (
    <Link href={href} aria-current={aceso ? "page" : undefined}
      className={cn("relative flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium", aceso ? "text-laranja" : "text-painel-texto")}>
      <Icone className="size-[22px]" aria-hidden />
      {rotulo}
      {contador ? <span className="absolute left-1/2 top-1.5 ml-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-laranja px-1 text-[10px] font-bold text-painel">{contador > 99 ? "99+" : contador}</span> : null}
    </Link>
  )
}

// Celular: barra inferior fixa (Início, Estoque, Novo, Alertas, Menu); some nas telas em etapas
export function NavInferior({ grupos, casas, usuario, sair, inicio, estoque, alertas, acoes }: {
  grupos: GrupoMenu[]; casas: Casas; usuario: Usuario; sair: Sair
  inicio: string; estoque?: ItemMenu; alertas?: ItemMenu; acoes: AcaoRapida[]
}) {
  const [menu, setMenu] = useState(false)
  const [novo, setNovo] = useState(false)
  const fecharMenu = useCallback(() => setMenu(false), [])
  const fecharNovo = useCallback(() => setNovo(false), [])
  const atual = usePathname()
  const todos = grupos.flatMap((g) => g.itens)
  const pendentes = todos.reduce((a, i) => a + (i.contador ?? 0), 0)
  const ativoHref = itemAtivo(todos, atual)
  const aceso = (href: string) => (ativoHref ? ativoHref === href : dentro(atual, href))

  return (
    <>
      <nav aria-label="Navegação rápida"
        className="nav-inferior fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-painel/95 backdrop-blur md:hidden print:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="mx-auto flex h-16 max-w-lg items-stretch px-1">
          <BotaoBarra href={inicio} rotulo="Início" icone="inicio" aceso={aceso(inicio)} />
          {estoque ? <BotaoBarra href={estoque.href} rotulo="Estoque" icone={estoque.icone} contador={estoque.contador} aceso={aceso(estoque.href)} /> : null}
          {acoes.length ? (
            <div className="flex flex-1 items-center justify-center">
              <button type="button" onClick={() => setNovo(true)} aria-label="Novo" aria-expanded={novo}
                className="-mt-6 flex size-14 items-center justify-center rounded-2xl bg-laranja text-painel shadow-lg shadow-laranja/30 ring-4 ring-painel transition-transform active:scale-95">
                <Plus className="size-7" aria-hidden />
              </button>
            </div>
          ) : null}
          {alertas ? <BotaoBarra href={alertas.href} rotulo="Alertas" icone="alertas" contador={alertas.contador} aceso={aceso(alertas.href)} /> : null}
          <button type="button" onClick={() => setMenu(true)} aria-expanded={menu}
            className="relative flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium text-painel-texto">
            <IconeMenu className="size-[22px]" aria-hidden />
            Menu
            {pendentes ? <span className="absolute left-1/2 top-2 ml-2 size-2.5 rounded-full bg-laranja" aria-label={`${pendentes} pendências`} /> : null}
          </button>
        </div>
      </nav>

      <Folha aberto={novo} fechar={fecharNovo} lado="baixo" rotulo="Ações rápidas">
        <span className="mx-auto mb-3 h-1.5 w-10 shrink-0 rounded-full bg-white/20" aria-hidden />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">O que você vai fazer?</h2>
          <button type="button" onClick={fecharNovo} aria-label="Fechar" className="flex size-10 items-center justify-center rounded-xl text-painel-texto hover:bg-white/[0.06]"><X className="size-5" /></button>
        </div>
        <div className="grid gap-2 overflow-y-auto">
          {acoes.map((a, k) => {
            const Icone = ICONES[a.icone]
            return (
              <Link key={a.href} href={a.href}
                className={cn("flex min-h-16 items-center gap-3 rounded-2xl px-4 py-3 transition-colors active:scale-[0.99]",
                  k === 0 ? "bg-laranja text-painel" : "bg-painel-2 text-white hover:bg-white/[0.08]")}>
                <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", k === 0 ? "bg-painel/10" : "bg-white/[0.06] text-laranja")}>
                  <Icone className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 leading-tight">
                  <span className="block font-semibold">{a.rotulo}</span>
                  {a.descricao ? <span className={cn("block text-xs", k === 0 ? "text-painel" : "text-painel-texto")}>{a.descricao}</span> : null}
                </span>
              </Link>
            )
          })}
        </div>
      </Folha>

      <Folha aberto={menu} fechar={fecharMenu} lado="esquerda" rotulo="Menu">
        <div className="flex h-12 shrink-0 items-center justify-between pl-2">
          <LogoMiseo negativa className="h-6 w-auto" />
          <button type="button" onClick={fecharMenu} aria-label="Fechar menu"
            className="flex size-11 items-center justify-center rounded-xl text-painel-texto hover:bg-white/[0.06]"><X className="size-5" /></button>
        </div>
        <div className="py-3"><SeletorCasa casas={casas.casas} atual={casas.atual} escuro /></div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-3"><Categorias grupos={grupos} recolhido={false} aoEscolher={fecharMenu} /></div>
        <Rodape usuario={usuario} sair={sair} recolhido={false} />
      </Folha>
    </>
  )
}
