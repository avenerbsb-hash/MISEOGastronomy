"use client"

import { vincularProduto } from "@/app/(app)/vendas/actions"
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

// Vendas por produto. Recebe só os dados e monta as linhas aqui: a lista de fichas vai uma vez só para a página
// (antes ia repetida em cada linha, e a tela chegava a 22 MB).
export function TabelaVendas({ lista, itens, meta, abertos }: { lista: ProdutoVendido[]; itens: Item[]; meta: number | null; abertos: boolean }) {
  return (
    <table className="w-full text-sm">
      <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
        <tr>
          <th className="px-3 py-2">Produto vendido</th>
          <th className="px-3 py-2 text-right">Qtd.</th>
          <th className="px-3 py-2 text-right">Vendas</th>
          <th className="hidden px-3 py-2 text-right md:table-cell">Preço médio</th>
          <th className="hidden px-3 py-2 text-right md:table-cell">Custo</th>
          <th className="px-3 py-2 text-right">CMV real</th>
          <th className="hidden px-3 py-2 text-right lg:table-cell">CMV teórico</th>
          <th className="px-3 py-2">Ficha no MISEO</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {lista.map((p) => (
          <tr key={p.chave} className="align-top hover:bg-muted/30">
            <td className="px-3 py-2">
              <span className="font-medium">{p.produto}</span>
              <span className="block text-xs text-muted-foreground">{[p.codigo ? `cód. ${p.codigo}` : null, p.tipo].filter(Boolean).join(" · ")}</span>
            </td>
            <td className="px-3 py-2 text-right tabular-nums">{numero(p.quantidade)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{reais(p.vendas_sem_servico)}</td>
            <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{reais(p.preco_medio)}</td>
            <td className="hidden px-3 py-2 text-right tabular-nums md:table-cell">{reais(p.custo_total)}</td>
            <td className="px-3 py-2 text-right tabular-nums">
              {p.cmv_real_pct == null ? <span className="text-muted-foreground">{ROTULO_SITUACAO[p.situacao]}</span>
                : <span className={cn("rounded px-1.5 py-0.5", meta != null && Number(p.cmv_real_pct) > meta ? "bg-alta-fundo text-alta" : "bg-queda-fundo text-queda")}>{percentual(p.cmv_real_pct)}</span>}
            </td>
            <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground lg:table-cell">{percentual(p.cmv_teorico_pct)}</td>
            <td className="min-w-56 px-3 py-2">
              {p.item_nome ? (
                <span className="block">{p.item_nome}{p.automatico ? <span className="ml-1 text-xs text-muted-foreground">(pelo nome)</span> : null}</span>
              ) : p.situacao === "ignorado" ? <span className="block text-muted-foreground">sem ficha</span> : null}
              <VincularVenda itens={itens} chave={p.chave} produto={p.produto} atual={p.item_id ?? (p.situacao === "ignorado" ? "ignorar" : "")}
                aberto={p.situacao === "sem_ligacao" && abertos} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// Liga o produto vendido a uma ficha (ou marca "sem ficha")
function VincularVenda({ itens, chave, produto, atual, aberto }: { itens: Item[]; chave: string; produto: string; atual: string; aberto: boolean }) {
  return (
    <DetalhesSobDemanda className="text-xs" resumo={atual ? "Trocar" : "Ligar à ficha"} aberto={aberto} conteudo={() => (
      <FormAcao acao={vincularProduto.bind(null, chave)} limparAoSalvar={false} className="gap-1.5">
        <Selecao name="item" defaultValue={atual} aria-label={`Ficha de ${produto}`} className="h-8 text-xs">
          <option value="">— sem ligação —</option>
          <option value="ignorar">Não tem ficha (ex.: evento, taxa)</option>
          {itens.map((i) => <option key={i.item_id} value={i.item_id}>{i.nome}</option>)}
        </Selecao>
        <BotaoEnviar variant="outline" className="h-8 w-fit px-3 text-xs">Salvar</BotaoEnviar>
      </FormAcao>
    )} />
  )
}
