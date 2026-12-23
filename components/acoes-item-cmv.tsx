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
        <Selecao name="secao" defaultValue={secao} aria-label="Seção" className="h-8 w-56 text-xs">
          <option value="">Escolha a seção…</option>
          {secoes.map((n) => <option key={n} value={n}>{n}</option>)}
        </Selecao>
        <Entrada name="nova" maxLength={80} placeholder="ou nome de seção nova" aria-label="Seção nova" className="h-8 w-56 text-xs" />
        <BotaoEnviar variant="outline" className="h-8 px-3 text-xs" enviando="Movendo…">Mover</BotaoEnviar>
      </FormAcao>
    )} />
  )
}

export function AlternarItem({ itemId, ativar }: { itemId: string; ativar: boolean }) {
  return (
    <FormAcao acao={alternarItemCardapio.bind(null, itemId, ativar)} className="gap-1">
      <BotaoEnviar variant={ativar ? "outline" : "ghost"} enviando={ativar ? "Ativando…" : "Desativando…"}
        className={ativar ? "h-8 px-3 text-sm" : "h-8 px-2 text-xs text-muted-foreground"}>
        {ativar ? "Ativar" : "Desativar"}
      </BotaoEnviar>
    </FormAcao>
  )
}
