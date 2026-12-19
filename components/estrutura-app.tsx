import { MenuLateral, NavInferior, type AcaoRapida, type Casas, type GrupoMenu, type ItemMenu, type Usuario } from "@/components/navegacao"
import { LogoCasa } from "@/components/logo-casa"
import { LogoMiseo } from "@/components/logo-miseo"

// Moldura das telas logadas: menu lateral (computador), faixa da marca e barra inferior (celular)
export function EstruturaApp({ menu, casas, casa, usuario, sair, children }: {
  menu: { grupos: GrupoMenu[]; inicio: string; estoque?: ItemMenu; alertas?: ItemMenu; acoes: AcaoRapida[] }
  casas: Casas | null
  casa: { nome: string; logo: string | null } | null
  usuario: Usuario
  sair: () => Promise<void>
  children: React.ReactNode
}) {
  return (
    <div className="nav-raiz flex min-h-dvh">
      {casas ? <MenuLateral grupos={menu.grupos} casas={casas} usuario={usuario} sair={sair} inicio={menu.inicio} /> : null}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* celular: faixa da marca (no computador a marca e a casa ficam no menu lateral) */}
        <header className="sticky top-0 z-30 bg-painel text-white md:hidden print:hidden" style={{ paddingTop: "env(safe-area-inset-top)" }}>
          <div className="flex h-14 items-center gap-2.5 px-4">
            <LogoMiseo className="size-8 shrink-0" />
            <span className="text-[15px] font-semibold tracking-[0.22em]">MISEO</span>
            {casa ? (
              <span className="ml-auto flex min-w-0 items-center gap-2 text-sm text-painel-texto">
                {casa.logo ? <LogoCasa url={casa.logo} nome={casa.nome} className="h-7 rounded bg-white" /> : null}
                <span className="truncate">{casa.nome}</span>
              </span>
            ) : (
              <form action={sair} className="ml-auto">
                <button type="submit" className="min-h-11 rounded-lg px-3 text-sm text-painel-texto hover:bg-white/10">Sair</button>
              </form>
            )}
          </div>
        </header>
        <main className="min-w-0 flex-1 px-3 pb-[calc(var(--nav-inferior)+1rem)] pt-4 sm:px-6 print:p-0">{children}</main>
      </div>
      {casas ? <NavInferior grupos={menu.grupos} casas={casas} usuario={usuario} sair={sair} inicio={menu.inicio}
        estoque={menu.estoque} alertas={menu.alertas} acoes={menu.acoes} /> : null}
    </div>
  )
}
