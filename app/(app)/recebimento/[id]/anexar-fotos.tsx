"use client"

import { useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Campo, Selecao } from "@/components/campos"
import { EntradaFotos } from "@/components/entrada-fotos"
import { enviarParaArmazenamento } from "@/components/enviar-fotos"
import { confirmarFotos, pedirEnvioFotos, type FotoPedida } from "../actions"

// Anexa mais fotos ao recebimento (as que faltaram ou novas), direto do aparelho ao armazenamento
export function AnexarFotosRecebimento({ recebimento, produtos, padrao }: {
  recebimento: string; produtos: { numero: number; nome: string }[]; padrao: { tipo: FotoPedida["tipo"]; caixa?: number }
}) {
  const [tipo, setTipo] = useState<FotoPedida["tipo"]>(padrao.tipo)
  const router = useRouter()
  const form = useRef<HTMLFormElement>(null)
  const [msg, setMsg] = useState<{ erro?: string; ok?: string } | null>(null)
  const [enviando, iniciar] = useTransition()

  function enviar() {
    const f = form.current
    if (!f) return
    const dados = new FormData(f)
    const arquivos = dados.getAll("fotos").filter((x): x is File => x instanceof File && x.size > 0)
    const caixa = tipo === "nf" ? null : Number(dados.get("caixa"))
    if (!arquivos.length) { setMsg({ erro: "Escolha pelo menos uma foto." }); return }
    iniciar(async () => {
      const r = await pedirEnvioFotos(recebimento, arquivos.map((a) => ({ tipo, caixa, mime: a.type, tamanho: a.size })))
      if ("erro" in r) { setMsg({ erro: r.erro }); return }
      const { ok, falhas } = await enviarParaArmazenamento(r.envios, arquivos)
      const erro = ok.length ? await confirmarFotos(recebimento, ok.map((e) => ({ caminho: e.caminho, tipo: e.tipo, caixa: e.caixa }))) : null
      if (erro || falhas) setMsg({ erro: erro ?? `${falhas === 1 ? "1 foto não foi enviada" : `${falhas} fotos não foram enviadas`}. Tente de novo.` })
      else { setMsg({ ok: "Fotos anexadas." }); f.reset() }
      router.refresh()
    })
  }

  return (
    <form ref={form} className="grid gap-2 print:hidden" onSubmit={(e) => { e.preventDefault(); enviar() }}>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Foto de">
          <Selecao name="tipo" value={tipo} onChange={(e) => setTipo(e.currentTarget.value as FotoPedida["tipo"])} className="h-11">
            <option value="nf">Nota fiscal</option>
            <option value="etiqueta">Etiqueta</option>
            <option value="balanca">Balança</option>
          </Selecao>
        </Campo>
        {tipo !== "nf" ? (
          <Campo rotulo="Produto">
            <Selecao name="caixa" defaultValue={String(padrao.caixa ?? 1)} className="h-11">
              {produtos.map((p) => <option key={p.numero} value={p.numero}>{p.nome}</option>)}
            </Selecao>
          </Campo>
        ) : null}
      </div>
      <EntradaFotos rotulo="Anexar fotos" />
      <div><Button type="submit" variant="outline" className="h-10 px-4" disabled={enviando}>{enviando ? "Enviando…" : "Enviar fotos"}</Button></div>
      {msg?.erro ? <p role="alert" className="text-sm text-destructive">{msg.erro}</p> : null}
      {msg?.ok ? <p role="status" className="text-sm text-queda">{msg.ok}</p> : null}
    </form>
  )
}
