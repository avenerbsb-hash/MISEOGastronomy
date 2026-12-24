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

  const supabase = await createClient()
  // com a loja já ligada (0059), vale o nome exato dela; sem isso, o nome parecido
  const { data: ligada } = await supabase.from("estabelecimentos").select("loja_gibar_nome").eq("id", s.casa.id).maybeSingle()
  const nomeLoja = ligada?.loja_gibar_nome?.trim().toLowerCase()
  const ehDaCasa = (loja: string) => (nomeLoja && leitura.lojas.some((l) => l.toLowerCase() === nomeLoja) ? loja.toLowerCase() === nomeLoja : lojaEhDaCasa(loja, s.casa.nome))

  // planilha com várias lojas: só as linhas desta casa
  let linhas = leitura.linhas
  if (leitura.lojas.length > 1) {
    const daCasa = leitura.lojas.filter((l) => ehDaCasa(l))
    if (!daCasa.length) {
      return { erro: `A planilha tem as lojas ${leitura.lojas.join(", ")}, e nenhuma parece ser ${s.casa.nome}. Troque a casa no topo ou filtre a loja no GMR.` }
    }
    linhas = linhas.filter((l) => l.loja && daCasa.includes(l.loja))
  } else if (leitura.lojas.length === 1 && !ehDaCasa(leitura.lojas[0]) && dados.get("confirmar_loja") !== "sim") {
    return { erro: `A planilha é da loja "${leitura.lojas[0]}", e a casa escolhida é ${s.casa.nome}. Se estiver certo, marque "Importar mesmo se o nome da loja for diferente" e importe de novo.` }
  }

  const { data, error } = await supabase.rpc("importar_vendas", {
    p_estab: s.casa.id,
    p_arquivo: arquivo.name,
    p_linhas: linhas.map((l) => ({ ...l, loja: undefined })),
    ...(dados.get("repetida") === "on" ? { p_confirmar: true } : {}),
  })
  if (error?.hint === "queda_vendas") return { erro: `${error.message} Confira o arquivo. Se estiver certo, escolha o arquivo de novo, marque a opção abaixo e importe.`, campo: "repetida" }
  if (error) return { erro: traduzirErro(error) }
  const r = data as { linhas: number; inicio: string; fim: string; valor_total: number; ligados_automaticamente: number; linhas_substituidas: number }
  revalidatePath("/vendas")
  return {
    ok: `${numero(r.linhas)} ${Number(r.linhas) === 1 ? "linha importada" : "linhas importadas"} (${dataCurta(r.inicio)} a ${dataCurta(r.fim)}, ${reais(r.valor_total)}).`
      + (r.linhas_substituidas ? ` Substituiu ${numero(r.linhas_substituidas)} linhas já importadas desse período.` : "")
      + (r.ligados_automaticamente ? ` ${r.ligados_automaticamente} produtos ligados sozinhos às fichas pelo nome.` : ""),
  }
}

// Papel do produto no rodízio: ingresso (com o que ele dá direito), consumo ou nenhum
const PAPEIS: Record<string, { papel: string | null; sem?: boolean; alcool?: boolean }> = {
  nenhum: { papel: null }, comida: { papel: "comida" }, sem_alcool: { papel: "sem_alcool" }, alcool: { papel: "alcool" },
  ingresso: { papel: "ingresso" }, ingresso_sem: { papel: "ingresso", sem: true },
  ingresso_alcool: { papel: "ingresso", alcool: true }, ingresso_tudo: { papel: "ingresso", sem: true, alcool: true },
}
export async function marcarRodizio(chave: string, _: Estado, dados: FormData): Promise<Estado> {
  const s = await exigirGerencia()
  const p = PAPEIS[String(dados.get("rodizio") ?? "")]
  if (!p) return { erro: "Escolha uma opção." }
  const supabase = await createClient()
  const { error } = await supabase.rpc("marcar_rodizio", {
    p_estab: s.casa.id, p_chave: chave, p_papel: p.papel, p_inclui_sem_alcool: !!p.sem, p_inclui_alcool: !!p.alcool,
  })
  if (error) return { erro: traduzirErro(error) }
  revalidatePath("/vendas")
  return { ok: p.papel ? "Marcado no rodízio." : "Fora do rodízio." }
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
