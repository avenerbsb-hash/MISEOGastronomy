import type { Metadata } from "next"
import { ArrowUpRight, Beef, ClipboardCheck, CookingPot, Layers, ListChecks, Play, Plus, Receipt, RotateCcw, Scissors, Truck } from "lucide-react"
import { createClient } from "@/lib/supabase/server"
import { exigirFuncao, temFuncao } from "@/lib/sessao"
import { AcaoGrande, GrupoAcoes } from "@/components/acoes-grandes"

export const metadata: Metadata = { title: "Início" }

// Tela inicial de quem trabalha no setor: só as ações da própria função, em botões grandes
export default async function InicioSetor() {
  const s = await exigirFuncao(["acougue", "nutricao", "cozinha", "inventario"])
  const supabase = await createClient()
  const acougue = temFuncao(s, "acougue")
  const nutricao = temFuncao(s, "nutricao")
  const cozinha = temFuncao(s, "cozinha")
  const inventario = temFuncao(s, "inventario")
  const [aguardando, devolvidas, rascunhos, receber] = await Promise.all([
    nutricao
      ? supabase.from("producoes_porcionados").select("id", { count: "exact", head: true })
          .eq("estabelecimento_id", s.casa.id).eq("status", "aguardando").neq("produzido_por", s.userId)
      : null,
    acougue
      ? supabase.from("producoes_porcionados").select("id", { count: "exact", head: true })
          .eq("estabelecimento_id", s.casa.id).eq("status", "reconferencia").eq("produzido_por", s.userId)
      : null,
    supabase.from("rascunhos").select("tipo, chave").eq("estabelecimento_id", s.casa.id),
    nutricao
      ? supabase.from("transferencias_porcoes").select("id", { count: "exact", head: true }).eq("destino_id", s.casa.id).eq("status", "enviada")
      : null,
  ])
  const meus = (rascunhos.data ?? []) as { tipo: string; chave: string }[]
  const tem = (tipo: string) => meus.some((r) => r.tipo === tipo)
  const conferenciasAbertas = meus.filter((r) => r.tipo === "conferencia")
  const nAguardando = aguardando?.count ?? 0
  const nReceber = receber?.count ?? 0
  const nDevolvidas = devolvidas?.count ?? 0
  const varias = [acougue, nutricao, cozinha, inventario].filter(Boolean).length > 1
  const Titulo = ({ children }: { children: React.ReactNode }) => varias ? <h2 className="mt-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{children}</h2> : null

  return (
    <div className="mx-auto grid w-full max-w-xl gap-3">
      <div className="mb-2">
        <h1 className="text-2xl font-semibold">Olá, {s.nome.split(" ")[0] || "equipe"}!</h1>
        <p className="text-sm text-muted-foreground">{s.casa.nome}</p>
      </div>

      {acougue ? (
        <>
          <Titulo>Açougue</Titulo>
          <GrupoAcoes>
            {tem("beneficiamento") ? <AcaoGrande href="/porcionados/producao/beneficiamento" tom="principal" icone={<Play />} rotulo="Continuar beneficiamento" descricao="Você parou no meio" /> : null}
            {tem("producao") ? <AcaoGrande href="/porcionados/producao/nova" tom={tem("beneficiamento") ? "padrao" : "principal"} icone={<Play />} rotulo="Continuar produção simples" descricao="Você parou no meio" /> : null}
            <AcaoGrande href="/porcionados/producao/beneficiamento?nova=1" tom={tem("producao") || tem("beneficiamento") ? "padrao" : "principal"} icone={<Plus />} rotulo="Novo beneficiamento" descricao="Produto, peças e cortes" />
            <AcaoGrande href="/porcionados/producao/nova?nova=1" icone={<Plus />} rotulo="Produção simples" descricao="Só as quantidades" />
            {nDevolvidas ? <AcaoGrande href="/porcionados/producao" tom="alerta" icone={<RotateCcw />} rotulo="Corrigir produção" descricao="A nutrição pediu reconferência" contador={nDevolvidas} /> : null}
            <AcaoGrande href="/porcionados/producao" icone={<Beef />} rotulo="Minhas produções" />
          </GrupoAcoes>
        </>
      ) : null}

      {nutricao ? (
        <>
          <Titulo>Nutrição</Titulo>
          <GrupoAcoes>
            {conferenciasAbertas.length ? (
              <AcaoGrande href={`/porcionados/conferencia/${conferenciasAbertas[0].chave}`} tom="principal" icone={<Play />} rotulo="Continuar conferência" descricao="Você parou no meio" />
            ) : null}
            <AcaoGrande href="/porcionados/conferencia" tom={nAguardando && !conferenciasAbertas.length ? "principal" : "padrao"} icone={<ClipboardCheck />}
              rotulo="Conferir produções" descricao={nAguardando ? "Produções do açougue esperando você" : "Nenhuma pendente"} contador={nAguardando} />
            {nReceber ? <AcaoGrande href="/porcionados/transferencias" tom="alerta" icone={<Truck />} rotulo="Receber de outra casa" descricao="Porções esperando você" contador={nReceber} /> : null}
            <AcaoGrande href="/porcionados" icone={<Layers />} rotulo="Estoque de porções" />
            <AcaoGrande href="/porcionados/saidas/nova" icone={<ArrowUpRight />} rotulo="Registrar perda ou descarte" descricao="Validade, perda, equipe, cortesia" />
          </GrupoAcoes>
          <details className="rounded-2xl border">
            <summary className="flex min-h-14 cursor-pointer items-center px-4 text-base font-semibold">Mais opções</summary>
            <GrupoAcoes className="border-t p-3">
            <AcaoGrande href="/porcionados/inventario" icone={<ListChecks />} rotulo="Contagens" descricao="Contado contra o esperado" />
            <AcaoGrande href="/porcionados/preparos" icone={<CookingPot />} rotulo="Massas e recheios" descricao="Coxinha, croqueta, pastel, feijoada" />
            <AcaoGrande href="/porcionados/transferencias" icone={<Truck />} rotulo="Transferências" descricao="Enviar e receber de outra casa" />
            <AcaoGrande href="/porcionados/aparas" icone={<Scissors />} rotulo="Destino das aparas" descricao="Hambúrguer, preparo, equipe ou descarte" />
            <AcaoGrande href="/porcionados/saidas" icone={<ArrowUpRight />} rotulo="Perdas e saídas registradas" />
            <AcaoGrande href="/porcionados/vendas" icone={<Receipt />} rotulo="Vendas ligadas aos pratos" descricao="O que cada venda desconta" />
            </GrupoAcoes>
          </details>
        </>
      ) : null}

      {/* a cozinha só consulta: o consumo das porções baixa sozinho pelas vendas do Gibar */}
      {cozinha ? (
        <>
          <Titulo>Cozinha</Titulo>
          <GrupoAcoes>
            <AcaoGrande href="/porcionados" icone={<Layers />} rotulo="Porções disponíveis" descricao="O que é vendido baixa sozinho pelo Gibar" />
          </GrupoAcoes>
        </>
      ) : null}

      {inventario ? (
        <>
          <Titulo>Inventário</Titulo>
          <GrupoAcoes>
            {tem("inventario") ? <AcaoGrande href="/porcionados/inventario/contar" tom="principal" icone={<Play />} rotulo="Continuar contagem" descricao="Você parou no meio" /> : null}
            <AcaoGrande href="/porcionados/inventario/contar?nova=1" tom={tem("inventario") ? "padrao" : "principal"} icone={<Plus />} rotulo="Nova contagem" />
            <AcaoGrande href="/porcionados/inventario" icone={<ListChecks />} rotulo="Minhas contagens" />
          </GrupoAcoes>
        </>
      ) : null}
    </div>
  )
}
