"use client"

import { marcarRodizio, vincularProduto } from "@/app/(app)/vendas/actions"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Selecao } from "@/components/campos"
import { DetalhesSobDemanda } from "@/components/detalhes-sob-demanda"
import { numero, percentual, reais } from "@/lib/formato"
import { cn } from "@/lib/utils"

export type ProdutoVendido = {
  chave: string; codigo: string | null; produto: string; tipo: string | null; quantidade: number; vendas: number
  vendas_sem_servico: number; preco_medio: number | null; item_id: string | null; item_nome: string | null; automatico: boolean
  custo_total: number | null; custo_porcao_atual: number | null; preco_publicado: number | null
  cmv_real_pct: number | null; cmv_teorico_pct: number | null; situacao: "ok" | "sem_ligacao" | "sem_custo" | "ignorado" | "rodizio"
}
type Item = { item_id: string; nome: string }

const ROTULO_SITUACAO: Record<ProdutoVendido["situacao"], string> = {
  ok: "com CMV", sem_ligacao: "sem ligação", sem_custo: "ficha sem custo", ignorado: "sem ficha", rodizio: "no rodízio",
}
const RODIZIO: [string, string][] = [
  ["nenhum", "Não é do rodízio"],
  ["ingresso", "Ingresso: só comida"], ["ingresso_sem", "Ingresso: comida + bebida sem álcool"],
  ["ingresso_alcool", "Ingresso: comida + drinks com álcool"], ["ingresso_tudo", "Ingresso: comida + todas as bebidas"],
  ["comida", "Consumo: comida"], ["sem_alcool", "Consumo: bebida sem álcool"], ["alcool", "Consumo: drink com álcool"],
]
const COLUNAS = "md:grid-cols-[minmax(0,1.6fr)_4.5rem_7rem_6.5rem_7rem_6.5rem_minmax(0,1.4fr)] lg:grid-cols-[minmax(0,1.6fr)_4.5rem_7rem_6.5rem_7rem_6.5rem_6.5rem_minmax(0,1.4fr)]"

// Vendas por produto: tabela no computador, cartões no celular. Recebe só os dados e monta as linhas aqui:
// a lista de fichas vai uma vez só para a página (antes ia repetida em cada linha, e a tela chegava a 22 MB).
export function TabelaVendas({ lista, itens, meta, abertos, rodizio }: {
  lista: ProdutoVendido[]; itens: Item[]; meta: number | null; abertos: boolean; rodizio: Record<string, string>
}) {
  return (
    <div className="text-sm">
      <div className={cn("hidden gap-3 bg-muted/50 px-4 py-2 text-xs text-muted-foreground md:grid", COLUNAS)} aria-hidden>
        <span>Produto vendido</span><span className="text-right">Qtd.</span><span className="text-right">Vendas</span>
        <span className="text-right">Preço médio</span><span className="text-right">Custo</span>
        <span className="text-right">CMV das vendas</span><span className="hidden text-right lg:block">CMV do cardápio</span><span>Ficha no MISEO</span>
      </div>
      <ul className="divide-y">
        {lista.map((p) => (
          <li key={p.chave} className={cn("grid grid-cols-2 gap-x-3 gap-y-1.5 px-4 py-3 hover:bg-muted/30 md:py-2", COLUNAS)}>
            <div className="col-span-2 min-w-0 md:col-span-1">
              <span className="font-medium">{p.produto}</span>
              <span className="block text-xs text-muted-foreground">{[p.codigo ? `cód. ${p.codigo}` : null, p.tipo].filter(Boolean).join(" · ")}</span>
            </div>
            <Valor rotulo="Qtd.">{numero(p.quantidade)}</Valor>
            <Valor rotulo="Vendas">{reais(p.vendas_sem_servico)}</Valor>
            <Valor rotulo="Preço médio">{reais(p.preco_medio)}</Valor>
            <Valor rotulo="Custo">{reais(p.custo_total)}</Valor>
            <Valor rotulo="CMV das vendas">
              {p.cmv_real_pct == null ? <span className="text-muted-foreground">{ROTULO_SITUACAO[p.situacao]}</span>
                : <span className={cn("rounded px-1.5 py-0.5", meta != null && Number(p.cmv_real_pct) > meta ? "bg-alta-fundo text-alta" : "bg-queda-fundo text-queda")}>{percentual(p.cmv_real_pct)}</span>}
            </Valor>
            <Valor rotulo="CMV do cardápio" className="md:hidden lg:block">{percentual(p.cmv_teorico_pct)}</Valor>
            <div className="col-span-2 min-w-0 md:col-span-1">
              {p.item_nome ? (
                <span className="block">{p.item_nome}{p.automatico ? <span className="ml-1 text-xs text-muted-foreground">(pelo nome)</span> : null}</span>
              ) : p.situacao === "ignorado" ? <span className="block text-muted-foreground">sem ficha</span> : null}
              <VincularVenda itens={itens} chave={p.chave} produto={p.produto} atual={p.item_id ?? (p.situacao === "ignorado" ? "ignorar" : "")}
                rodizio={rodizio[p.chave] ?? "nenhum"} aberto={p.situacao === "sem_ligacao" && abertos} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Valor({ rotulo, className, children }: { rotulo: string; className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("tabular-nums md:text-right", className)}>
      <span className="mr-1 text-xs text-muted-foreground md:sr-only">{rotulo}</span>{children}
    </span>
  )
}

// Liga o produto vendido a uma ficha (ou marca "sem ficha") e diz o papel dele no rodízio
function VincularVenda({ itens, chave, produto, atual, rodizio, aberto }: {
  itens: Item[]; chave: string; produto: string; atual: string; rodizio: string; aberto: boolean
}) {
  return (
    <DetalhesSobDemanda className="text-xs" resumo={atual ? "Trocar ficha ou rodízio" : "Ligar à ficha ou ao rodízio"} aberto={aberto} conteudo={() => (
      <div className="grid gap-3">
        <FormAcao acao={vincularProduto.bind(null, chave)} limparAoSalvar={false} className="gap-1.5">
          <Selecao name="item" defaultValue={atual} aria-label={`Ficha de ${produto}`} className="h-11 text-sm md:h-9 md:text-xs">
            <option value="">— sem ligação —</option>
            <option value="ignorar">Não tem ficha (ex.: evento, taxa)</option>
            {itens.map((i) => <option key={i.item_id} value={i.item_id}>{i.nome}</option>)}
          </Selecao>
          <BotaoEnviar variant="outline" className="h-11 w-fit px-3 text-xs md:h-8">Salvar ficha</BotaoEnviar>
        </FormAcao>
        <FormAcao acao={marcarRodizio.bind(null, chave)} limparAoSalvar={false} className="gap-1.5">
          <Selecao name="rodizio" defaultValue={rodizio} aria-label={`Rodízio: papel de ${produto}`} className="h-11 text-sm md:h-9 md:text-xs">
            {RODIZIO.map(([v, r]) => <option key={v} value={v}>{r}</option>)}
          </Selecao>
          <BotaoEnviar variant="outline" className="h-11 w-fit px-3 text-xs md:h-8">Salvar rodízio</BotaoEnviar>
        </FormAcao>
      </div>
    )} />
  )
}
