"use server"

import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { exigirGerencia } from "@/lib/sessao"
import { traduzirErro } from "@/lib/erros"
import { CASA_DEMO } from "@/lib/importacao"
import { lerPlanilhaVendas, lojaEhDaCasa } from "@/lib/vendas-planilha"
import { numero, reais, dataCurta } from "@/lib/formato"
import type { Estado } from "@/components/form-acao"

const LIMITE_TAMANHO = 3_500_000
const dataValida = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)

// Importa a planilha de vendas por produto do GMR para a casa escolhida
export async function importarVendas(_: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirGerencia()
  if (s.casa.nome === CASA_DEMO) return { erro: "A Casa Demo não recebe vendas reais." }
  const arquivo = dados.get("arquivo")
  if (!(arquivo instanceof File) || arquivo.size === 0) return { erro: "Escolha a planilha (.xlsx) exportada do GMR." }
  if (!/\.xlsx$/i.test(arquivo.name)) return { erro: "O arquivo precisa ser .xlsx (Excel)." }
  if (arquivo.size > LIMITE_TAMANHO) return { erro: "Planilha grande demais. Exporte um período menor (até um mês)." }
  const de = String(dados.get("de") ?? "")
  const ate = String(dados.get("ate") ?? "")
  const periodo = dataValida(de) && dataValida(ate) ? { inicio: de, fim: ate } : undefined
  if (periodo && periodo.fim < periodo.inicio) return { erro: "A data final do período está antes da inicial." }

  let leitura
  try {
    leitura = await lerPlanilhaVendas(await arquivo.arrayBuffer(), periodo)
  } catch (e) {
    return { erro: e instanceof Error ? e.message : "Não consegui ler a planilha." }
  }

  // planilha com várias lojas: só as linhas desta casa
  let linhas = leitura.linhas
  if (leitura.lojas.length > 1) {
    const daCasa = leitura.lojas.filter((l) => lojaEhDaCasa(l, s.casa.nome))
    if (!daCasa.length) {
      return { erro: `A planilha tem as lojas ${leitura.lojas.join(", ")}, e nenhuma parece ser ${s.casa.nome}. Troque a casa no topo ou filtre a loja no GMR.` }
    }
    linhas = linhas.filter((l) => l.loja && daCasa.includes(l.loja))
  } else if (leitura.lojas.length === 1 && !lojaEhDaCasa(leitura.lojas[0], s.casa.nome) && dados.get("confirmar_loja") !== "sim") {
    return { erro: `A planilha é da loja "${leitura.lojas[0]}", e a casa escolhida é ${s.casa.nome}. Se estiver certo, marque "Importar mesmo se o nome da loja for diferente" e importe de novo.` }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc("importar_vendas", {
    p_estab: s.casa.id,
    p_arquivo: arquivo.name,
    p_linhas: linhas.map((l) => ({ ...l, loja: undefined })),
  })
  if (error) return { erro: traduzirErro(error) }
  const r = data as { linhas: number; inicio: string; fim: string; valor_total: number; ligados_automaticamente: number; linhas_substituidas: number }
  revalidatePath("/vendas")
  return {
    ok: `${numero(r.linhas)} linhas importadas (${dataCurta(r.inicio)} a ${dataCurta(r.fim)}, ${reais(r.valor_total)}).`
      + (r.linhas_substituidas ? ` Substituiu ${numero(r.linhas_substituidas)} linhas já importadas desse período.` : "")
      + (r.ligados_automaticamente ? ` ${r.ligados_automaticamente} produtos ligados sozinhos às fichas pelo nome.` : ""),
  }
}

// Liga um produto vendido a um item do cardápio (ou marca "sem ficha")
export async function vincularProduto(chave: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirGerencia()
  const escolha = String(dados.get("item") ?? "")
  const ignorar = escolha === "ignorar"
  const item = !ignorar && /^[0-9a-f-]{36}$/.test(escolha) ? escolha : null
  const supabase = await createClient()
  const { error } = await supabase.rpc("vincular_produto_venda", {
    p_estab: s.casa.id, p_chave: chave, p_item: item, p_ignorar: ignorar,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/vendas")
  return { ok: ignorar ? "Marcado como sem ficha." : item ? "Ligado." : "Ligação removida." }
}
