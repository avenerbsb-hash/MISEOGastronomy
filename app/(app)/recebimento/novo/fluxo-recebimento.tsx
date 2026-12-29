"use client"

import { useRouter } from "next/navigation"
import { Assistente, CampoPeso, CampoQuantidade, LinhaRevisao, OpcoesLado, type Etapa, type Valores } from "@/components/assistente"
import { Campo, Entrada, AreaTexto, Selecao } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { enviarParaArmazenamento } from "@/components/enviar-fotos"
import type { Estado } from "@/components/form-acao"
import { dataCurta, numero } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { confirmarFotos, registrarRecebimento, type FotoPedida } from "../actions"

export const MAX_PRODUTOS = 60
const LIMITE = { congelado: -12, resfriado: 7 } as const

// kg digitado ("1,85") → gramas; vazio → 0
function g(v: string | undefined): number {
  const n = Number(String(v ?? "").replace(",", "."))
  return v && Number.isFinite(n) ? Math.round(n * 1000) : 0
}
function inteiro(v: string | undefined): number {
  const n = Number(String(v ?? "").trim())
  return Number.isInteger(n) && n > 0 ? n : 0
}
function peso(gr: number): string {
  return gr >= 1000 ? `${numero(gr / 1000)} kg` : `${numero(gr)} g`
}
// temperatura efetiva: congelado é abaixo de zero; resfriado só se marcado
function temperatura(v: Valores, k: number): number | null {
  const t = String(v[`c${k}_temp`] ?? "").trim()
  if (!t) return null
  const n = Math.abs(Number(t.replace(",", ".")))
  if (!Number.isFinite(n)) return null
  return v[`c${k}_conservacao`] === "congelado" || v[`c${k}_negativa`] ? -n : n
}
function foraDoLimite(v: Valores, k: number): boolean {
  const t = temperatura(v, k)
  const c = v[`c${k}_conservacao`] as keyof typeof LIMITE | undefined
  return t != null && !!c && t > LIMITE[c]
}
const grau = (t: number | null) => t == null ? "—" : `${t < 0 ? "−" : ""}${numero(Math.abs(t))} °C`
const NOME_DECISAO: Record<string, string> = { aceita: "Aceito", ressalva: "Aceito com ressalva", recusada: "Recusado" }

// Separa as fotos do formulário (vão direto ao armazenamento) do resto dos dados
function separarFotos(dados: FormData): { semFotos: FormData; arquivos: File[]; pedidos: FotoPedida[] } {
  const semFotos = new FormData()
  const arquivos: File[] = []
  const pedidos: FotoPedida[] = []
  for (const [nome, valor] of dados.entries()) {
    if (typeof valor === "string") { semFotos.append(nome, valor); continue }
    if (!valor.size) continue
    const m = /^fotos_(?:nf|c(\d+)_(etiqueta|balanca))$/.exec(nome)
    if (!m) continue
    arquivos.push(valor)
    pedidos.push({ tipo: m[2] ? (m[2] as "etiqueta" | "balanca") : "nf", caixa: m[1] ? Number(m[1]) : null, mime: valor.type, tamanho: valor.size })
  }
  return { semFotos, arquivos, pedidos }
}

// Estoque: recebimento de proteínas em etapas (nota → uma tela por produto, em quilos → revisão)
export function FluxoRecebimento({ casa, insumos, hoje, rascunho }: {
  casa: string
  insumos: { id: string; nome: string }[]
  hoje: string
  rascunho?: { dados: Valores; etapa: number } | null
}) {
  const router = useRouter()
  const nomeInsumo = new Map(insumos.map((i) => [i.id, i.nome]))

  async function salvar(_: Estado, dados: FormData): Promise<Estado> {
    const { semFotos, arquivos, pedidos } = separarFotos(dados)
    const r = await registrarRecebimento(semFotos, pedidos)
    if ("erro" in r) return { erro: r.erro }
    const { ok, falhas } = await enviarParaArmazenamento(r.envios, arquivos)
    const erro = ok.length ? await confirmarFotos(r.id, ok.map((e) => ({ caminho: e.caminho, tipo: e.tipo, caixa: e.caixa }))) : null
    const faltou = falhas + (erro ? ok.length : 0)
    router.push(`/recebimento/${r.id}?novo=1${faltou ? `&fotos=${faltou}` : ""}`)
    return { ok: "Recebimento salvo." }
  }

  function etapas(v: Valores): Etapa[] {
    const n = Math.min(inteiro(v.caixas), MAX_PRODUTOS)
    const produtos: Etapa[] = Array.from({ length: n }, (_, j) => j + 1).flatMap((k) => {
      const secao = n > 1 ? `Produto ${k} de ${n}` : undefined
      // o produto anterior só sugere a conservação (o campo remonta quando ela muda: key)
      const ant = (campo: string) => k > 1 ? v[`c${k - 1}_${campo}`] : undefined
      const bruto = g(v[`c${k}_peso`]), papelao = g(v[`c${k}_papelao`])
      const validade = v[`c${k}_validade`]
      const vencida = !!validade && validade < hoje
      const fora = foraDoLimite(v, k)
      const cons = v[`c${k}_conservacao`] || ant("conservacao")
      return [
        {
          id: `c${k}`, secao, titulo: "Qual produto e quantos quilos?",
          dica: "Some todas as caixas do mesmo produto.",
          valida: (x) => {
            const dec = x[`c${k}_decisao`]
            if (g(x[`c${k}_peso`]) <= 0) return "Informe quantos quilos chegaram."
            if (g(x[`c${k}_papelao`]) >= g(x[`c${k}_peso`])) return "O papelão não pode pesar mais que o total."
            if (!!x[`c${k}_validade`] && x[`c${k}_validade`] < hoje && dec !== "recusada") return "Produto vencido: recuse."
            if (foraDoLimite(x, k) && dec === "aceita") return "Temperatura fora do limite: aceite com ressalva ou recuse."
            return null
          },
          conteudo: (
            <div className="grid gap-4">
              <Campo rotulo="Produto">
                <Selecao name={`c${k}_insumo`} required defaultValue={v[`c${k}_insumo`] ?? ""} className="h-14 text-base">
                  <option value="" disabled>Escolha o produto</option>
                  {insumos.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}
                </Selecao>
              </Campo>
              {!insumos.length ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">Nenhuma proteína cadastrada. Peça à gerência para colocar as carnes numa categoria de proteína (Bovino, Suíno, Aves, Pescados…).</p> : null}
              <div className="divide-y rounded-xl border">
                <CampoPeso name={`c${k}_peso`} rotulo="Peso total" descricao="Todas as caixas juntas" padrao={v[`c${k}_peso`]} />
                <CampoPeso name={`c${k}_papelao`} rotulo="Papelão" descricao="Só se pesou com a caixa" obrigatorio={false} padrao={v[`c${k}_papelao`]} />
                <p className="flex items-center justify-between px-3 py-2.5 text-sm">Entra no estoque <b className="text-lg tabular-nums">{peso(Math.max(bruto - papelao, 0))}</b></p>
              </div>
              <EntradaFotos name={`fotos_c${k}_balanca`} rotulo="Foto da balança" obrigatoria="Fotografe a balança." />
              <Campo rotulo="Validade (a mais próxima)">
                <Entrada type="date" name={`c${k}_validade`} required defaultValue={v[`c${k}_validade`]} className="h-14 text-base" />
              </Campo>
              {vencida ? <p className="rounded-xl bg-alta-fundo px-3 py-2 text-sm font-medium text-alta">Produto vencido: deve ser recusado.</p> : null}
              <EntradaFotos name={`fotos_c${k}_etiqueta`} rotulo="Foto da etiqueta" obrigatoria="Fotografe a etiqueta." />
              <OpcoesLado key={`cons${ant("conservacao") ?? ""}`} name={`c${k}_conservacao`} rotulo="Como chegou?" padrao={cons}
                opcoes={[{ valor: "congelado", rotulo: "Congelado" }, { valor: "resfriado", rotulo: "Resfriado" }]} />
              <div className="grid gap-1.5">
                <p className="text-sm font-medium">Temperatura medida <span className="font-normal text-muted-foreground">(até {cons === "congelado" ? `−${Math.abs(LIMITE.congelado)}` : cons === "resfriado" ? LIMITE.resfriado : `−${Math.abs(LIMITE.congelado)} congelado, ${LIMITE.resfriado} resfriado`} °C)</span></p>
                <label className="relative">
                  <span className="sr-only">Temperatura em graus</span>
                  {cons === "congelado" || v[`c${k}_negativa`] ? (
                    <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-2xl font-semibold">−</span>
                  ) : null}
                  <input name={`c${k}_temp`} required inputMode="decimal" pattern="[0-9]+([,.][0-9])?" autoComplete="off" placeholder="0"
                    defaultValue={v[`c${k}_temp`]}
                    className={cn("h-14 w-full rounded-xl border border-input bg-background px-10 text-center text-2xl font-semibold tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                      fora && "border-amber-500 text-amber-700 dark:text-amber-400")} />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">°C</span>
                </label>
                {cons === "resfriado" ? (
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" name={`c${k}_negativa`} value="1" defaultChecked={!!v[`c${k}_negativa`]} className="size-5" />
                    Abaixo de zero
                  </label>
                ) : null}
                {fora ? <p className="text-sm font-medium text-amber-700 dark:text-amber-400">Fora do limite ({grau(temperatura(v, k))}).</p> : null}
              </div>
              <OpcoesLado name={`c${k}_decisao`} rotulo="O produto foi aceito?" padrao={v[`c${k}_decisao`]}
                opcoes={[
                  { valor: "aceita", rotulo: "Aceito", tom: "ok" },
                  { valor: "ressalva", rotulo: "Com ressalva", tom: "alerta" },
                  { valor: "recusada", rotulo: "Recusado", tom: "alerta" },
                ]} />
              {v[`c${k}_decisao`] && v[`c${k}_decisao`] !== "aceita" ? (
                <Campo rotulo="O que houve? (obrigatório)">
                  <AreaTexto name={`c${k}_obs`} required maxLength={300} defaultValue={v[`c${k}_obs`]}
                    placeholder="ex.: embalagem rasgada; caixa amassada" className="min-h-20 text-base" />
                </Campo>
              ) : null}
            </div>
          ),
        },
      ]
    })

    const linhas = Array.from({ length: n }, (_, j) => j + 1).map((k) => ({
      k, insumo: nomeInsumo.get(v[`c${k}_insumo`] ?? "") ?? "—", liquido: g(v[`c${k}_peso`]) - g(v[`c${k}_papelao`]),
      temp: temperatura(v, k), fora: foraDoLimite(v, k), decisao: v[`c${k}_decisao`] ?? "",
    }))
    const aceito = linhas.filter((l) => l.decisao !== "recusada").reduce((a, l) => a + l.liquido, 0)

    return [
      {
        id: "nota", titulo: "Nota fiscal",
        dica: "As fotos não ficam no rascunho: ao continuar depois, fotografe de novo.",
        conteudo: (
          <div className="grid gap-3">
            <EntradaFotos name="fotos_nf" rotulo="Foto da nota fiscal" obrigatoria="Fotografe a nota fiscal." />
            <Campo rotulo="Número da nota">
              <Entrada name="nota" required maxLength={60} autoComplete="off" defaultValue={v.nota} placeholder="ex.: 1285" className="h-14 text-xl font-semibold" />
            </Campo>
            <Campo rotulo="Fornecedor">
              <Entrada name="fornecedor" required maxLength={120} defaultValue={v.fornecedor} className="h-14 text-base" />
            </Campo>
            <CampoQuantidade name="caixas" rotulo="Quantos produtos diferentes?" unidade="produtos" padrao={v.caixas || "1"} />
            <p className="-mt-1 text-sm text-muted-foreground">6 caixas de filé mignon contam como 1 produto.</p>
          </div>
        ),
        valida: (x) => {
          const q = inteiro(x.caixas)
          return q >= 1 && q <= MAX_PRODUTOS ? null : `Informe de 1 a ${MAX_PRODUTOS} produtos.`
        },
      },
      ...produtos,
      {
        id: "revisao", titulo: "Confira o recebimento",
        conteudo: (
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border p-3">
                <p className="text-xs text-muted-foreground">Entra no estoque</p>
                <p className="text-2xl font-semibold tabular-nums">{peso(aceito)}</p>
              </div>
              <div className="rounded-xl border p-3">
                <p className="text-xs text-muted-foreground">Produtos</p>
                <p className="text-2xl font-semibold tabular-nums">{n}</p>
              </div>
            </div>
            <ul className="divide-y rounded-xl border text-sm">
              {linhas.map((l) => (
                <li key={l.k} className={cn("grid gap-0.5 px-3 py-2", l.decisao === "recusada" && "bg-alta-fundo")}>
                  <div className="flex items-center justify-between gap-2">
                    <b>{l.insumo}</b>
                    <span className="tabular-nums">{peso(l.liquido)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-muted-foreground">
                    <span className={l.fora ? "font-medium text-amber-700 dark:text-amber-400" : ""}>{grau(l.temp)}</span>
                    <span className={cn(l.decisao === "aceita" && "text-queda", l.decisao === "ressalva" && "text-amber-700 dark:text-amber-400", l.decisao === "recusada" && "font-semibold text-alta")}>
                      {NOME_DECISAO[l.decisao] ?? "—"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
            <ul className="divide-y rounded-xl border">
              <LinhaRevisao rotulo="Nota" valor={v.nota || "—"} tom="neutro" />
              {v.fornecedor ? <LinhaRevisao rotulo="Fornecedor" valor={v.fornecedor} tom="neutro" /> : null}
              <LinhaRevisao rotulo="Recebido em" valor={dataCurta(hoje)} tom="neutro" />
            </ul>
            <Campo rotulo="Observação (opcional)">
              <AreaTexto name="observacao" maxLength={500} defaultValue={v.observacao} className="min-h-20 text-base" />
            </Campo>
          </div>
        ),
      },
    ]
  }

  return (
    <Assistente
      titulo="Recebimento" voltar="/recebimento" acao={salvar} etapas={etapas}
      rotuloFinal="Salvar recebimento" enviando="Salvando e enviando fotos…"
      rascunho={{ casa, tipo: "recebimento", dados: rascunho?.dados, etapa: rascunho?.etapa }}
    />
  )
}
