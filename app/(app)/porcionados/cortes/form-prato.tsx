"use client"

import { useState } from "react"
import { Plus, X } from "lucide-react"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada, Selecao } from "@/components/campos"
import { salvarPrato } from "../actions"
import { campoQtd, nomeCorte, qtdCampo, type Corte } from "../formatos"

export type Prato = { id: string; nome: string; executivo: boolean; ativo: boolean; pratos_porcionados_itens: { corte_id: string; quantidade: number }[] }

// Monta o prato: quanto sai de cada corte a cada venda
export function FormPrato({ cortes, prato }: { cortes: Corte[]; prato?: Prato }) {
  const [linhas, setLinhas] = useState(() => (prato?.pratos_porcionados_itens.length
    ? prato.pratos_porcionados_itens.map((i, n) => ({ n, corte: i.corte_id, qtd: qtdCampo(i.quantidade, cortes.find((c) => c.id === i.corte_id)?.controle ?? "porcao") }))
    : [{ n: 0, corte: "", qtd: "" }]))
  const [proxima, setProxima] = useState(linhas.length)
  return (
    <FormAcao acao={salvarPrato} limparAoSalvar={false} className="gap-3">
      {prato ? <input type="hidden" name="id" value={prato.id} /> : null}
      <Campo rotulo="Nome do prato (igual ao do Gibar, para ligar sozinho)">
        <Entrada name="nome" required minLength={2} maxLength={120} defaultValue={prato?.nome} placeholder="ex.: Picanha com fritas" className="h-11" />
      </Campo>
      <div className="grid gap-2">
        <span className="text-sm font-medium">A cada prato vendido sai</span>
        {linhas.map((l) => {
          const corte = cortes.find((c) => c.id === l.corte)
          return (
            <div key={l.n} className="grid grid-cols-[minmax(0,1fr)_5.5rem_2.75rem] items-center gap-2">
              <Selecao name={`corte_${l.n}`} aria-label="Corte" value={l.corte} className="h-11"
                onChange={(e) => { const corteId = e.target.value; setLinhas((x) => x.map((y) => (y.n === l.n ? { ...y, corte: corteId } : y))) }}>
                <option value="">Escolha o corte</option>
                {cortes.map((c) => <option key={c.id} value={c.id}>{nomeCorte(c)}</option>)}
              </Selecao>
              <Entrada name={`qtd_${l.n}`} aria-label={`Quantidade em ${campoQtd(corte?.controle ?? "porcao").rotulo}`} inputMode={campoQtd(corte?.controle ?? "porcao").modo}
                defaultValue={l.qtd} placeholder={campoQtd(corte?.controle ?? "porcao").rotulo} className="h-11 text-center" />
              <button type="button" aria-label="Tirar este corte" disabled={linhas.length === 1} onClick={() => setLinhas((x) => x.filter((y) => y.n !== l.n))}
                className="flex size-11 items-center justify-center rounded-md border hover:bg-muted disabled:opacity-30"><X className="size-4" /></button>
            </div>
          )
        })}
        <button type="button" onClick={() => { setLinhas((x) => [...x, { n: proxima, corte: "", qtd: "" }]); setProxima(proxima + 1) }}
          className="flex h-11 w-fit items-center gap-2 rounded-md border px-3 text-sm hover:bg-muted"><Plus className="size-4" /> Outro corte</button>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name="executivo" defaultChecked={prato?.executivo} className="size-5" /> Prato executivo</label>
        {prato ? (
          <label className="flex items-center gap-2">Situação
            <Selecao name="ativo" defaultValue={prato.ativo ? "sim" : "nao"} className="h-11 w-32"><option value="sim">Ativo</option><option value="nao">Inativo</option></Selecao>
          </label>
        ) : null}
      </div>
      <div><BotaoEnviar variant={prato ? "outline" : "default"} className="h-11 px-5">{prato ? "Salvar prato" : "Cadastrar prato"}</BotaoEnviar></div>
    </FormAcao>
  )
}
