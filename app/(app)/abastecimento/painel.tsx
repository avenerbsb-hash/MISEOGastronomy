"use client"
import { useEffect, useRef, useState } from "react"
import { calc, naoContados, excessos, nf, brl, conv, avisoContagemVelha, listaText, parsePaste, repetidos, semPalpite, norm, type PurchaseItem, type PurchaseStock, type PasteRow } from "@/lib/compras"
import { sugerirTransferencias } from "@/lib/transferencias"
import { operar } from "./actions"
import "./painel.css"

type Item = PurchaseItem & PurchaseStock & { codigo: string }
type Rede = { id: string, name: string, countedAt: string | null, fim: string | null, itens: (Item & { falta: number, unidade: string })[] | null }
type Config = { grupo: string, categoria: string, minimo: number, unidade: string, fator: number, caixa: number, ativo: boolean }
type Estado = {
  restrito?: boolean, gestor: boolean, recebe: boolean, emitido: boolean,
  ciclo: { id: string, data: string, origem: string, fim: string | null, revisao: number } | null,
  itens: Item[] | null, rede: Rede[] | null,
  catalogo: { id: string, nome: string, codigo: string, base: string, estoque: Pick<Config,'minimo'|'fator'|'unidade'> | null, config: Config | null }[] | null,
  equipe: { id: string, nome: string, liberado: boolean }[] | null,
  historico: { ciclo: string, criado: string, data: string, origem: string, itens: { id: string, nome: string, unidade: string, grupo: Item['grp'], categoria: string, caixa: number, pedido: number, sugerido: number, recebido: number | null, preco: number | null }[] }[] | null
}
const data = (d: string) => new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
const numero = (s: string) => /^\d{1,10}([.,]\d{1,2})?$/.test(s) ? Number(s.replace(",", ".")) : NaN
type Campo = "e" | "b" | "q"
type Draft = Record<string, string>
export default function Painel({ casa, setor, inicial }: { casa: { id: string, nome: string }, setor: string, inicial: Estado }) {
  const [db, setDb] = useState(inicial)
  const [aba, abrir] = useState("Contagem")
  const [passo, ir] = useState(0)
  const [filtro, filtrar] = useState(false)
  const [alvo, escolher] = useState("")
  const [edicao, editar] = useState<Draft>({})
  const [ajustes, ajustar] = useState<Draft>({})
  const [texto, digitar] = useState("")
  const [previa, revisar] = useState<PasteRow[]>([])
  const [erro, falha] = useState("")
  const [ocupado, aguardar] = useState(false)
  const [salvando, indicar] = useState(false)
  const c = db.ciclo, itens = db.itens ?? [], bar = setor === "bar"
  const rev = useRef(c?.revisao ?? 0)
  const fila = useRef(Promise.resolve())
  const parou = useRef(false)
  const pendentes = useRef(0)
  const ultimo = useRef<Draft>({})
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const alterados = useRef(new Set<string>())
  const invalido = Object.values(edicao).some(s => s !== "" && isNaN(numero(s)))
  const trava = ocupado || salvando || invalido || parou.current
  useEffect(() => {
    function sair(e: BeforeUnloadEvent) { if (trava) { e.preventDefault(); e.returnValue = true } }
    window.addEventListener("beforeunload", sair)
    return () => window.removeEventListener("beforeunload", sair)
  }, [trava])
  function valor(i: Item, k: Campo, d = edicao) {
    return d[i.id + k] ?? String(i[k] ?? "").replace(".", ",")
  }
  function ler(i: Item, k: Campo, d = edicao) {
    const v = valor(i, k, d)
    return v === "" || isNaN(numero(v)) ? null : numero(v)
  }
  function linha(i: Item, d = edicao) { return { item: i.id, item_id: i.id, e: ler(i, "e", d), b: ler(i, "b", d), q: ler(i, "q", d), updated_at: "" } }
  const mapa = new Map(itens.map(i => [i.id, linha(i)]))
  const faltam = naoContados(itens, mapa), excessosLista = excessos(itens, mapa)
  function persistir() {
    clearTimeout(timer.current)
    const d = ultimo.current
    if (Object.values(d).some(s => s !== "" && isNaN(numero(s)))) { indicar(false); return }
    const lote = itens.filter(i => alterados.current.has(i.id)).map(i => linha(i, d))
    if (!lote.length) return
    alterados.current.clear()
    pendentes.current++
    fila.current = fila.current.then(async () => {
      try {
        if (parou.current) return
        const r = await operar(casa.id, setor, "salvar", { ciclo: c?.id, rev: rev.current, itens: lote })
        if (r.erro || r.data?.rev == null) throw Error(r.erro || "Sem acesso ao setor.")
        rev.current = r.data.rev
      } catch (e) { parou.current = true; falha((e as Error).message + " Copie as alterações antes de recarregar.") }
      finally { if (--pendentes.current === 0 && !alterados.current.size) indicar(false) }
    })
  }
  function mudar(i: Item, k: Campo, s: string) {
    ultimo.current = { ...ultimo.current, [i.id + k]: s }
    editar(ultimo.current); alterados.current.add(i.id); indicar(true)
    clearTimeout(timer.current); timer.current = setTimeout(persistir, 450)
  }
  async function enviar(acao: string, dados: Record<string, unknown> = {}) {
    if (trava) return
    aguardar(true); falha("")
    try {
      const r = await operar(casa.id, setor, acao, { ciclo: c?.id, rev: rev.current, ...dados })
      if (r.erro || r.data?.restrito) throw Error(r.erro || "Sem acesso ao setor.")
      let novo = r.data
      if (novo.rev != null) {
        const leitura = await operar(casa.id, setor, "ler")
        if (!leitura.data) throw Error("Salvo. Recarregue a página para atualizar.")
        novo = leitura.data
      }
      setDb(novo); rev.current = novo.ciclo?.revisao ?? 0; editar({}); ultimo.current = {}; revisar([]); digitar(""); filtrar(false)
      if (acao === "nova") { ir(0); abrir("Contagem"); ajustar({}) }
      if (acao === "finalizar") abrir("Lista")
      if (acao === "pedir") abrir("Histórico")
    } catch (e) { falha((e as Error).message) } finally { aguardar(false) }
  }
  const etapas = Array.from(new Set(itens.map(i => i.grp + " · " + i.category))).flatMap(cat => (bar ? ["e", "b"] as const : ["q"] as const).map(k => ({ cat, k })))
  const etapa = etapas[passo]
  const aviso = c?.id ? avisoContagemVelha(c.data) : ""
  const lista = itens.map(i => {
    const s = mapa.get(i.id)!
    const sugerido = bar ? calc(i, s).falta : s.q ?? 0
    const q = ajustes[i.id] === undefined ? sugerido : numero(ajustes[i.id])
    return { i, sugerido, q }
  }).filter(x => x.sugerido > 0)
  const pedido = lista.filter(x => x.q > 0)
  const saida = listaText(casa.nome, pedido.map(({ i, q }) => ({ g: i.grp, cat: i.category, n: i.name, un: q, p: i.price, q: [nf(q), i.unit_label, conv(q, i.pack, i.unit_label)].filter(Boolean).join(" ") })), c?.id ? c.origem + " · " + data(c.data) : "", new Date(), aviso)
  const selecionado = db.catalogo?.find(i => i.id === alvo)
  const cfg = selecionado?.config
  const antigo = selecionado?.estoque
  function textoHistorico(h: NonNullable<Estado['historico']>[number]) {
    return listaText(casa.nome, h.itens.map(i => ({g:i.grupo,cat:i.categoria,n:i.nome,p:i.preco,un:i.pedido,q:[nf(i.pedido),i.unidade,conv(i.pedido,i.caixa,i.unidade)].filter(Boolean).join(' ')})), h.origem+' · '+data(h.data),new Date(h.criado),avisoContagemVelha(h.data))
  }
  const menu = ["Contagem", "Lista", ...(db.recebe ? [db.gestor ? "Histórico" : "Recebimento"] : []), ...(db.gestor ? ["Cadastro", "Acessos"] : []), ...((db.rede?.length ?? 0) > 1 ? ["Consolidado"] : [])]
  function campo(i: Item, k: Campo) {
    const v = valor(i, k)
    return <label>{k === "e" ? "Estoque" : k === "b" ? "Bar" : "Pedido"}<input inputMode="decimal" aria-label={i.name + " " + k} value={v} aria-invalid={!!v && isNaN(numero(v))} onChange={e => mudar(i, k, e.target.value)} onBlur={persistir} /></label>
  }
  return <main className="abast">
    <header><small>{casa.nome}</small><h1>Abastecimento</h1>
      <nav>{["bar", "ceasa"].map(s => <button key={s} aria-pressed={setor === s} disabled={trava} onClick={() => location.assign("/abastecimento?setor=" + s)}>{s === "bar" ? "Bebidas e copos" : "CEASA"}</button>)}</nav></header>
    {db.restrito ? <p>Peça à gestão acesso a este setor da casa.</p> : <>
      <nav>{menu.map(a => <button key={a} disabled={trava} aria-pressed={a === aba} onClick={() => abrir(a)}>{a}</button>)}</nav>
      <div role="status">{erro && <p className="alerta">{erro}</p>}{invalido ? <p className="alerta">Corrija os campos em vermelho para salvar. Use números positivos ou zero, com até duas casas decimais.</p> : ocupado ? "Processando…" : salvando ? "Salvando…" : c?.id && !parou.current && <small>{data(c.data)} · {c.origem} · {c.fim ? "Finalizada" : "Alterações salvas"}</small>}</div>
      {["Contagem", "Lista"].includes(aba) && <>
        {aviso && <p className="alerta">{aviso}</p>}
        {excessosLista.length > 0 && <details><summary>Conferir possíveis excessos ({excessosLista.length})</summary>{excessosLista.map(x => <p className="alerta" key={x.id}>Confira {x.n} · {nf(x.tot)} contados para mínimo de {nf(x.mn)}</p>)}</details>}
        {!!faltam.length && <p className="alerta">Pedido bloqueado · {faltam.length} bebida(s) em branco. {faltam.slice(0, 3).map(x => x.n).join(", ")}{faltam.length > 3 ? " e mais " + (faltam.length - 3) : ""}</p>}
      </>}
      <fieldset disabled={ocupado || parou.current}>
        {aba === "Contagem" && (!c?.id || c.fim ? <section>
          <h2>{c?.fim ? "Contagem finalizada" : "Começar contagem"}</h2>
          {c?.fim && <button onClick={() => abrir("Lista")}>Ver lista</button>}
          <button className="principal" onClick={() => { if (!c?.fim || confirm("A versão anterior será preservada. A emissão será feita somente pela nova contagem. Continuar?")) enviar("nova") }}>Nova contagem</button>
        </section> : <section>
          <progress max={etapas.length + 1} value={passo + 1} />
          <small>Etapa {passo + 1} de {etapas.length + 1}</small>
          <h2>{etapa ? etapa.cat + " / " + ({ e: "Estoque", b: "Bar", q: "Pedido" })[etapa.k] : "Revisão da contagem"}</h2>
          {!etapa && !!faltam.length && <nav><button onClick={() => filtrar(!filtro)}>{filtro ? "Todos" : "Só em branco"}</button>
            <button disabled={trava} onClick={() => { if (confirm("Registrar zero nas " + faltam.length + " bebidas pendentes?")) enviar("zerar") }}>Marcar como 0</button></nav>}
          {itens.filter(i => etapa ? i.grp + " · " + i.category === etapa.cat : !filtro || faltam.some(x => x.id === i.id)).map(i => {
            const v = calc(i, mapa.get(i.id))
            return <article key={i.id}><div><strong>{i.name}</strong><small>{i.codigo} · {i.unit_label}{bar ? " · Mín. " + nf(v.mn) + " · " + (v.naoContado ? "Em branco" : "Total " + nf(v.tot) + " · Pedir " + nf(v.falta)) : ""}</small></div>
              {etapa ? <>{campo(i, etapa.k)}<button onClick={() => mudar(i, etapa.k, "0")}>0</button></> : bar ? <>{campo(i, "e")}{campo(i, "b")}</> : campo(i, "q")}</article>
          })}
          <nav className="rodape"><button disabled={!passo || trava} onClick={() => ir(passo - 1)}>Voltar</button>
            {etapa ? <><button disabled={trava} onClick={() => ir(etapas.length)}>Revisar</button><button disabled={trava} className="principal" onClick={() => ir(passo + 1)}>Avançar</button></> : <button disabled={trava || !!faltam.length} className="principal" onClick={() => { if (confirm("Finalizar e bloquear esta versão para edição?")) enviar("finalizar") }}>Finalizar contagem</button>}</nav>
          <details><summary>Colar contagem</summary>
            <p>Use colunas separadas por tabulação. Confira os valores antes de substituir os itens selecionados. Os mínimos serão mantidos.</p>
            <textarea value={texto} onChange={e => { digitar(e.target.value); revisar([]) }} placeholder={"Item\tEstoque\tBar"} />
            <button onClick={() => revisar(semPalpite(parsePaste(itens, texto)))}>Conferir texto</button>
            {previa.map((r, j) => <article key={j}><div>{r.raw}<small>{bar ? "Estoque " + (r.v.e ?? "—") + " · Bar " + (r.v.b ?? "—") : "Pedido " + (r.v.q ?? "—")}</small></div>
              <select aria-label={"Produto da linha " + (j + 1)} value={r.id} onChange={e => revisar(previa.map((x, k) => k === j ? { ...x, id: e.target.value } : x))}>
                <option value="">Confirmar produto</option>{itens.map(i => <option key={i.id} value={i.id}>{i.id === r.sug ? "Sugestão · " : ""}{i.name}</option>)}</select>
              <button onClick={() => revisar(previa.filter((_, k) => k !== j))}>Ignorar</button></article>)}
            {!!repetidos(previa).size && <p className="alerta">Produto repetido. Confira a seleção.</p>}
            {!!previa.length && <button disabled={trava || !!repetidos(previa).size || previa.some(r => !r.id || (bar ? r.v.e == null && r.v.b == null : r.v.q == null))} onClick={() => enviar("colar", { itens: previa.map(r => ({ item: r.id, e: r.v.e ?? null, b: r.v.b ?? null, q: r.v.q ?? null })) })}>Aplicar contagem</button>}
          </details></section>)}

        {aba === "Lista" && <section><h2>Lista de compras</h2>
          {!c?.id ? "Inicie uma contagem." : db.emitido ? "Pedido registrado. Consulte a gestão ou o histórico para conferir as quantidades finais." : <>
            {!c.fim && <p>Prévia parcial. Finalize a contagem para emitir.</p>}
            {lista.map(({ i, sugerido, q }) => <article key={i.id}><div><strong>{i.name}</strong>
              <small>Sugestão · {nf(sugerido)} {i.unit_label} {conv(sugerido, i.pack, i.unit_label)} {db.gestor && (i.price == null ? " · Sem preço" : " · " + brl(i.price) + " por " + i.unit_label)}</small></div>
              {db.gestor && c.fim ? <label>Pedir<input value={ajustes[i.id] ?? String(q).replace(".", ",")} inputMode="decimal" aria-invalid={isNaN(q)} onChange={e => ajustar({ ...ajustes, [i.id]: e.target.value })} /></label> : nf(q)}</article>)}
            {db.gestor && pedido.length > 0 && (pedido.some(x => x.i.price != null) ? <h2>{brl(pedido.reduce((a, x) => a + (x.i.price ?? 0) * x.q, 0))} estimados · {pedido.filter(x => x.i.price != null).length} de {pedido.length} com preço</h2> : <p>Sem preços para estimar o total.</p>)}
            {!lista.length && <p>Nada a pedir.</p>}
            {c.fim && !faltam.length && pedido.length > 0 && lista.every(x => !isNaN(x.q)) && <nav>
              <button onClick={() => window.print()}>Imprimir / PDF</button>
              <a target="_blank" rel="noreferrer" href={"https://wa.me/?text=" + encodeURIComponent(saida)}>WhatsApp</a>
              {db.gestor && <button className="principal" onClick={() => enviar("pedir", { quantidades: Object.fromEntries(lista.map(x => [x.i.id, x.q])) })}>Registrar pedido</button>}</nav>}
          </>}</section>}
        {["Histórico", "Recebimento"].includes(aba) && <section><h2>{aba}</h2>
          <p>Informe o total entregue após a conclusão da entrega. A conferência não movimenta o estoque nem substitui a entrada da nota.</p>
          {!db.historico?.length && <p>Nenhum pedido disponível.</p>}
          {db.historico?.map(h => <details key={h.ciclo}><summary>{data(h.criado)} · {h.itens.length} itens · {h.itens.filter(i => i.recebido == null).length} a conferir</summary>
            <small>Contagem de {data(h.data)} · {h.origem}</small>
            {db.gestor && <nav><a target='_blank' rel='noreferrer' href={'https://wa.me/?text='+encodeURIComponent(textoHistorico(h))}>WhatsApp</a><button onClick={()=>{const el=document.getElementById('pedido-impresso');if(el){el.textContent=textoHistorico(h);window.print()}}}>Imprimir / PDF</button></nav>}
            {h.itens.map(i => <article key={i.id}><div><strong>{i.nome}</strong><small>Sugerido {nf(i.sugerido)} · Pedido {nf(i.pedido)} {i.unidade}</small></div>
              {i.recebido != null ? <span className={i.recebido !== i.pedido ? "alerta" : ""}>Recebido {nf(i.recebido)} · Diferença {nf(i.recebido - i.pedido)}</span> :
                <form onSubmit={e => { e.preventDefault(); const q = numero(String(new FormData(e.currentTarget).get("q"))); if (isNaN(q)) return falha("Quantidade inválida."); if (confirm("Confirmar entrega final de " + nf(q) + " " + i.unidade + " de " + i.nome + "?")) enviar("receber", { ciclo: h.ciclo, item: i.id, quantidade: q }) }}>
                  <input aria-label={"Recebido de " + i.nome} inputMode="decimal" name="q" required /><button>Conferir</button></form>}</article>)}</details>)}</section>}
        {aba === "Cadastro" && <section><h2>Itens e mínimos</h2><p>As alterações valem a partir da próxima contagem.</p>
          <select aria-label="Insumo" value={alvo} onChange={e => escolher(e.target.value)}><option value="">Selecione o insumo</option>
            {db.catalogo?.map(i => <option key={i.id} value={i.id}>{i.codigo} · {i.nome} {i.config?.ativo ? "✓" : ""}</option>)}</select>
          {!cfg && antigo && <p>Valores iniciais do Estoque desta casa. Confira a unidade, o conteúdo e o mínimo antes de salvar.</p>}
          {selecionado && <form key={alvo} className="cadastro" onSubmit={async e => {
            e.preventDefault(); const f = new FormData(e.currentTarget)
            const d = Object.fromEntries(f); await enviar("configurar", { ...d, item: alvo, ativo: f.has("ativo") })
          }}>
            <label>Grupo<select name="grupo" defaultValue={cfg?.grupo}>{bar ? <><option value="bebidas">Bebidas</option><option value="copos">Copos</option></> : <option value="ceasa">CEASA</option>}</select></label>
            <label>Categoria<input name="categoria" defaultValue={cfg?.categoria} required /></label>
            <label>Mínimo<input type="number" min="0" step="0.01" name="minimo" defaultValue={cfg?.minimo ?? antigo?.minimo ?? 0} required /></label>
            <label>Unidade de compra<input name="unidade" defaultValue={cfg?.unidade ?? antigo?.unidade ?? "un"} required /></label>
            <label>Conteúdo em {selecionado.base} por unidade<input name="fator" type="number" min="0.0001" step="0.0001" defaultValue={cfg?.fator ?? antigo?.fator ?? (selecionado.base === "un" ? 1 : undefined)} required /></label>
            <label>Unidades por caixa<input type="number" name="caixa" min="1" defaultValue={cfg?.caixa ?? 1} required /></label>
            <label>Ativo<input type="checkbox" name="ativo" defaultChecked={cfg?.ativo ?? true} /></label><button className="principal">Salvar cadastro</button></form>}
          {db.catalogo?.filter(i => i.config).map(i => <article key={i.id}><div>{i.nome}<small>{i.config?.ativo ? i.config.categoria : "Inativo"} · Mín. {i.config?.minimo} {i.config?.unidade}</small></div><button onClick={() => escolher(i.id)}>Editar</button></article>)}</section>}
        {aba === "Acessos" && <section><h2>Quem pode contar neste setor</h2><p>Administradores e proprietários já têm acesso. Gerência e estoque também podem conferir entregas quando autorizados.</p>
          {db.equipe?.map(p => <article key={p.id}>{p.nome}<button aria-pressed={p.liberado} onClick={() => enviar("acesso", { pessoa: p.id, liberar: !p.liberado })}>{p.liberado ? "Remover acesso" : "Liberar"}</button></article>)}</section>}
        {aba === "Consolidado" && <Consolidado rede={db.rede ?? []} />}
      </fieldset></>}
    {aba === "Histórico" && <pre id="pedido-impresso" className="impressao"/>}
    {aba === "Lista" && c?.fim && !db.emitido && !faltam.length && lista.every(x => !isNaN(x.q)) && <pre className="impressao">{saida}</pre>}
  </main>
}
function Consolidado({ rede }: { rede: Rede[] }) {
  const casas = rede.filter(u => u.fim).map(u => ({ ...u, short: u.name, theme: norm(u.name).split(" ").find(x => ["alma", "recreio", "malibu", "giuli"].includes(x)) ?? "" }))
  const itens = casas.flatMap(u => u.itens ?? [])
  const { sugestoes, fora } = sugerirTransferencias(casas, itens, new Map(itens.map(i => [i.id, i])))
  const totais = new Map<string, { nome: string, q: number, detalhes: string[] }>()
  const nome = (id: string) => casas.find(x => x.id === id)?.name
  for (const i of itens) {
    if (!i.falta || !i.legacy_key) continue
    const x = totais.get(i.legacy_key) ?? { nome: i.codigo + " · " + i.name + " (" + i.unidade + ")", q: 0, detalhes: [] as string[] }
    x.q += i.falta; x.detalhes.push(nome(i.unit_id) + " " + nf(i.falta)); totais.set(i.legacy_key, x)
  }
  return <section><h2>Reposição de bebidas</h2><p>Última contagem finalizada de cada casa sob sua gestão. As sugestões não alteram o pedido.</p>
    {rede.map(u => <small key={u.id}>{u.name} · {u.fim && u.countedAt ? data(u.countedAt) + " " + avisoContagemVelha(u.countedAt) : "Fora do cálculo · sem contagem atual finalizada"}</small>)}
    {Array.from(totais, ([k, v]) => <article key={k}><div>{v.nome}<small>{v.detalhes.join(" · ")}</small></div><strong>{nf(v.q)}</strong></article>)}
    <h2>Transferências sugeridas</h2>
    {fora.map(x => <p key={x.id}>{x.short} · {x.motivo}</p>)}
    {!sugestoes.length && <p>Não há transferências possíveis entre as casas elegíveis.</p>}
    {sugestoes.map(t => <article key={t.key + t.from + t.to}><div>{t.toName}<small>{nome(t.from)} → {nome(t.to)}</small></div><strong>{nf(t.qty)} un</strong></article>)}</section>
}
