"use client"

import { createContext, useContext } from "react"
import { alternarItemCardapio, moverItemSecao } from "@/app/(app)/cmv/actions"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Entrada, Selecao } from "@/components/campos"
import { DetalhesSobDemanda } from "@/components/detalhes-sob-demanda"

const Secoes = createContext<string[]>([])

// A lista de seções vai uma vez só para a página; cada linha usa a mesma
export function SecoesDoCardapio({ secoes, children }: { secoes: string[]; children: React.ReactNode }) {
  return <Secoes.Provider value={secoes}>{children}</Secoes.Provider>
}

export function MoverItem({ itemId, secao }: { itemId: string; secao: string }) {
  const secoes = useContext(Secoes)
  return (
    <DetalhesSobDemanda className="mt-1 text-right text-xs" resumo="Mover de seção" conteudo={() => (
      <FormAcao acao={moverItemSecao.bind(null, itemId)} limparAoSalvar={false} className="justify-items-end gap-1.5">
        <Selecao name="secao" defaultValue={secao} aria-label="Seção" className="h-11 w-56 text-sm md:h-8 md:text-xs">
          <option value="">Escolha a seção…</option>
          {secoes.map((n) => <option key={n} value={n}>{n}</option>)}
        </Selecao>
        <Entrada name="nova" maxLength={80} placeholder="ou nome de seção nova" aria-label="Seção nova" className="h-11 w-56 text-sm md:h-8 md:text-xs" />
        <BotaoEnviar variant="outline" className="h-11 px-3 text-xs md:h-8" enviando="Movendo…">Mover</BotaoEnviar>
      </FormAcao>
    )} />
  )
}

export function AlternarItem({ itemId, ativar }: { itemId: string; ativar: boolean }) {
  return (
    <FormAcao acao={alternarItemCardapio.bind(null, itemId, ativar)} className="gap-1">
      <BotaoEnviar variant={ativar ? "outline" : "ghost"} enviando={ativar ? "Ativando…" : "Desativando…"}
        className={ativar ? "h-11 px-3 text-sm md:h-8" : "h-11 px-2 text-xs text-muted-foreground md:h-8"}>
        {ativar ? "Ativar" : "Desativar"}
      </BotaoEnviar>
    </FormAcao>
  )
}
