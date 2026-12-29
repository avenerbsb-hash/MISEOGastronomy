import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { createClient } from "@/lib/supabase/server"
import { ehGestor, exigirFuncao, podeVerCustos, temFuncao } from "@/lib/sessao"
import { diasAntes, hojeSP } from "@/lib/formato"
import { resumoPerdas, somar, type Caixa, type Perda } from "../porcionados/aproveitamento/calculo"
import { Painel } from "./painel"
import { pendencias, type Contagem, type LinhaEstoque, type Situacao } from "./resumo"

export const metadata: Metadata = { title: "Controle de carnes" }

// Painel do proprietário e da gerência: o que falta fazer, como está e o caminho da carne.
// Quem é do setor (açougue, nutrição, cozinha, inventário) trabalha em Minhas tarefas.
export default async function ControleCarnes() {
  const s = await exigirFuncao(["acougue", "nutricao", "cozinha", "inventario"], true)
  if (!podeVerCustos(s)) redirect("/porcionados/inicio")
  const casa = s.casa.id
  const hoje = hojeSP()
  const de = diasAntes(hoje, 29)
  const supabase = await createClient()
  const [estoque, situacao, contagens, aparas, aguardando, receber, devolvidas, caixas, perdas] = await Promise.all([
    supabase.rpc("estoque_porcoes", { p_estab: casa }),
    supabase.rpc("porcionados_situacao", { p_estab: casa }),
    supabase.rpc("inventarios_porcionados_lista", { p_estab: casa, p_limite: 1 }),
    supabase.from("aparas_porcionados").select("peso_g").eq("estabelecimento_id", casa).is("destinacao", null),
    supabase.from("producoes_porcionados").select("id", { count: "exact", head: true }).eq("estabelecimento_id", casa).eq("status", "aguardando"),
    supabase.from("transferencias_porcoes").select("id", { count: "exact", head: true }).eq("destino_id", casa).eq("status", "enviada"),
    temFuncao(s, "acougue")
      ? supabase.from("producoes_porcionados").select("id", { count: "exact", head: true })
          .eq("estabelecimento_id", casa).eq("status", "reconferencia").eq("produzido_por", s.userId)
      : null,
    supabase.rpc("aproveitamento_beneficiamentos", { p_estab: casa, p_de: de, p_ate: hoje }),
    supabase.rpc("perdas_porcoes_periodo", { p_estab: casa, p_de: de, p_ate: hoje }),
  ])
  // leitura que falhou não pode virar "tudo em dia"
  const falhou = [estoque, situacao, contagens, aparas, aguardando, receber, devolvidas].some((r) => r?.error)
  const linhas = estoque.error ? null : (estoque.data ?? []) as LinhaEstoque[]
  const sit = situacao.error ? null : ((situacao.data ?? []) as Situacao[])[0] ?? null
  const contagem = contagens.error ? null : ((contagens.data ?? []) as Contagem[])[0] ?? null
  const aConferir = aguardando.count ?? 0

  return (
    <Painel
      casa={s.casa.nome}
      falhou={falhou}
      lista={pendencias({
        estoque: linhas, situacao: sit, contagem: contagens.error ? undefined : contagem, aConferir, aReceber: receber.count ?? 0, aCorrigir: devolvidas?.count ?? 0,
        aparasG: ((aparas.data ?? []) as { peso_g: number }[]).reduce((a, x) => a + Number(x.peso_g), 0),
      }, { nutricao: temFuncao(s, "nutricao"), gestor: ehGestor(s) })}
      estoque={linhas}
      situacao={sit}
      contagem={contagens.error ? undefined : contagem}
      aConferir={aConferir}
      acougue={caixas.error ? null : somar("Total", (caixas.data ?? []) as Caixa[])}
      perdas={caixas.error || perdas.error ? null : resumoPerdas((caixas.data ?? []) as Caixa[], (perdas.data ?? []) as Perda[])}
      produz={temFuncao(s, "acougue")}
      cadastra={ehGestor(s)}
    />
  )
}
