"use client"

import { useState } from "react"
import { CampoPeso, OpcoesLado } from "@/components/assistente"
import { AreaTexto, Campo, Selecao } from "@/components/campos"
import { BotaoEnviar, FormAcao } from "@/components/form-acao"
import { numero } from "@/lib/formato"
import { registrarMovimento } from "../actions"

export function FormMovimento({ contagem, produtos, saldos }: {
  contagem: boolean; produtos: { id: string; nome: string }[]; saldos: { insumo_id: string; saldo_g: number }[]
}) {
  const [produto, setProduto] = useState("")
  const [motivo, setMotivo] = useState("")
  const saldo = saldos.find((x) => x.insumo_id === produto)
  const pede = motivo === "transferencia" ? "Para onde foi?" : motivo === "perda" ? "O que houve?" : null
  return (
    <FormAcao acao={registrarMovimento} limparAoSalvar={false} className="gap-4">
      <Campo rotulo="Produto">
        <Selecao name="insumo_id" required value={produto} onChange={(e) => setProduto(e.currentTarget.value)} className="h-14 text-base">
          <option value="" disabled>Escolha o produto</option>
          {produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </Selecao>
      </Campo>
      {saldo && !contagem ? <p className="-mt-2 px-1 text-sm text-muted-foreground">Saldo: {Number(saldo.saldo_g) < 0 ? "−" : ""}{numero(Math.abs(Number(saldo.saldo_g)) / 1000)} kg</p> : null}
      <div className="rounded-xl border">
        <CampoPeso name="peso" rotulo={contagem ? "Quanto há agora" : "Quanto saiu"} descricao={contagem ? "Escreva 0 se acabou" : undefined} />
      </div>
      {contagem ? <input type="hidden" name="tipo" value="contagem" /> : (
        <div onChange={(e) => { const t = e.target as HTMLInputElement; if (t.name === "tipo") setMotivo(t.value) }}>
          <OpcoesLado name="tipo" rotulo="Para quê?" opcoes={[
            { valor: "transferencia", rotulo: "Transferência" }, { valor: "funcionarios", rotulo: "Funcionários" }, { valor: "perda", rotulo: "Perda" },
          ]} />
        </div>
      )}
      <Campo rotulo={pede ? `${pede} (obrigatório)` : "Observação (opcional)"}>
        <AreaTexto name="observacao" required={!!pede} maxLength={300} placeholder={motivo === "transferencia" ? "ex.: Alma" : undefined} className="min-h-20 text-base" />
      </Campo>
      <BotaoEnviar className="h-14 text-base">{contagem ? "Salvar contagem" : "Salvar saída"}</BotaoEnviar>
    </FormAcao>
  )
}
