"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  ArrowUpRight, Beef, Bell, BookOpen, ListChecks, Receipt, Boxes, Building2, ChefHat, ClipboardCheck, ClipboardList, Layers, Ruler, Store, Users, ChevronsLeft, ChevronsRight, House, Menu as IconeMenu, Package, PieChart, ShoppingCart, TrendingUp, X,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { LogoMiseo } from "@/components/logo-miseo"

export type ItemMenu = { href: string; rotulo: string; contador?: number; aviso?: string }

const ICONES: Record<string, typeof House> = {
  "/inicio": House, "/cmv": PieChart, "/vendas": TrendingUp, "/fichas": BookOpen, "/subprodutos": ChefHat,
  "/insumos": Package, "/pendencias": ShoppingCart, "/estoque": Boxes, "/estoque/contagem": ClipboardList, "/porcionados/producao": Beef, "/porcionados/conferencia": ClipboardCheck, "/porcionados": Layers, "/porcionados/cortes": Ruler, "/porcionados/saidas": ArrowUpRight, "/porcionados/inventario": ListChecks, "/porcionados/vendas": Receipt, "/porcionados/inicio": House,
  "/alertas": Bell, "/casa": Store, "/casas": Building2, "/usuarios": Users,
}
const CHAVE = "miseo_menu_recolhido"

function Itens({ itens, recolhido, aoEscolher }: { itens: ItemMenu[]; recolhido: boolean; aoEscolher?: () => void }) {
  const atual = usePathname()
  // ativo: o item de endereço mais longo que contém a página (/porcionados não acende em /porcionados/producao)
  const ativoHref = itens.map((i) => i.href).filter((h) => atual === h || atual.startsWith(h + "/")).sort((x, y) => y.length - x.length)[0]
  return (
    <nav aria-label="Menu principal" className="grid gap-1">
      {itens.map((i) => {
        const ativo = i.href === ativoHref
        const Icone = ICONES[i.href] ?? House
        return (
          <Link key={i.href} href={i.href} onClick={aoEscolher} aria-current={ativo ? "page" : undefined}
            title={recolhido ? i.rotulo : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
              recolhido && "justify-center px-0",
              ativo ? "bg-white/12 text-white shadow-[inset_3px_0_0_var(--painel-queda)]" : "text-white/65 hover:bg-white/8 hover:text-white",
            )}>
            <span className="relative shrink-0">
              <Icone className="size-5" aria-hidden />
              {i.contador ? (
                <span className="absolute -right-2.5 -top-2 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-alta px-1 text-[10px] font-bold leading-none tabular-nums text-white ring-2 ring-painel"
                  title={`${i.contador} ${i.aviso ?? "pendências"}`}>
                  {i.contador > 99 ? "99+" : i.contador}
                  <span className="sr-only"> {i.aviso ?? "pendências"}</span>
                </span>
              ) : null}
            </span>
            {recolhido ? <span className="sr-only">{i.rotulo}</span> : <span className="truncate">{i.rotulo}</span>}
          </Link>
        )
      })}
    </nav>
  )
}

// Computador: menu lateral recolhível (lembra a escolha neste navegador)
export function MenuLateral({ itens }: { itens: ItemMenu[] }) {
  const [recolhido, setRecolhido] = useState(false)
  useEffect(() => { try { setRecolhido(localStorage.getItem(CHAVE) === "1") } catch {} }, [])
  const alternar = () => {
    setRecolhido((r) => { try { localStorage.setItem(CHAVE, r ? "0" : "1") } catch {} return !r })
  }
  return (
    <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col justify-between bg-painel px-2 pb-3 text-white md:flex print:hidden",
      recolhido ? "w-16" : "w-56")}>
      <div className="grid gap-3">
        {/* marca na mesma altura do cabeçalho */}
        <Link href={itens[0]?.href ?? "/"} className={cn("flex h-14 items-center gap-2.5 border-b border-white/10 font-semibold tracking-[0.2em] text-white", recolhido ? "justify-center" : "px-3")}>
          <LogoMiseo className="size-8 shrink-0" />
          {recolhido ? null : "MISEO"}
        </Link>
        <Itens itens={itens} recolhido={recolhido} />
      </div>
      <button type="button" onClick={alternar} aria-label={recolhido ? "Abrir menu" : "Recolher menu"}
        className="flex min-h-11 items-center justify-center gap-2 rounded-lg text-sm text-white/60 hover:bg-white/8 hover:text-white">
        {recolhido ? <ChevronsRight className="size-5" /> : <><ChevronsLeft className="size-5" /> Recolher menu</>}
      </button>
    </aside>
  )
}

// Celular: botão "Menu" no cabeçalho abre a gaveta por cima do conteúdo
export function MenuCelular({ itens }: { itens: ItemMenu[] }) {
  const [aberto, setAberto] = useState(false)
  const atual = usePathname()
  useEffect(() => { setAberto(false) }, [atual])
  useEffect(() => {
    if (!aberto) return
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false) }
    document.addEventListener("keydown", tecla)
    document.body.style.overflow = "hidden"
    return () => { document.removeEventListener("keydown", tecla); document.body.style.overflow = "" }
  }, [aberto])
  const pendentes = itens.reduce((a, i) => a + (i.contador ?? 0), 0)
  return (
    <div className="md:hidden">
      <button type="button" onClick={() => setAberto(true)} aria-expanded={aberto} aria-controls="menu-celular"
        className="relative flex min-h-11 min-w-11 items-center gap-1.5 rounded-lg px-2 text-sm font-medium hover:bg-muted">
        <IconeMenu className="size-5" aria-hidden /> Menu
        {pendentes ? <span className="absolute right-0.5 top-1 size-2.5 rounded-full bg-alta" aria-label={`${pendentes} pendências`} /> : null}
      </button>
      {aberto ? createPortal(
        <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Fechar menu" onClick={() => setAberto(false)} className="absolute inset-0 bg-black/40" />
          <div id="menu-celular" className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col gap-3 bg-painel p-3 text-white shadow-xl"
            style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}>
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 px-2 font-semibold tracking-wide"><LogoMiseo className="size-8" />MISEO</span>
              <button type="button" onClick={() => setAberto(false)} aria-label="Fechar menu"
                className="flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-white/10"><X className="size-5" /></button>
            </div>
            <Itens itens={itens} recolhido={false} aoEscolher={() => setAberto(false)} />
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  )
}
