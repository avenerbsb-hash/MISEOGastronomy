import { diaSP, numero } from "@/lib/formato"
import { nomeCorte, peso, type Controle } from "../porcionados/formatos"

// Contas do painel de carnes (sem acesso ao banco). null = não deu para ler ou a pessoa não vê.

export type LinhaEstoque = { corte: string; controle: Controle; gramatura_g: number | null; quantidade: number; peso_g: number | null; vencidas: number }
export type Situacao = { baixa_desde: string | null; vendas_ate: string | null; produtos_sem_ligacao: number }
export type Contagem = { id: string; numero: number; contado_em: string; vendas_chegaram: boolean; divergencias: number | null }
export type Dados = {
  estoque: LinhaEstoque[] | null
  situacao: Situacao | null
  contagem: Contagem | null | undefined  // null = nunca contou; undefined = não deu para ler
  aConferir: number
  aReceber: number
  aCorrigir: number
  aparasG: number
}
const lista = (nomes: string[]) => nomes.slice(0, 3).join(", ") + (nomes.length > 3 ? ` e mais ${nomes.length - 3}` : "")
const nomes = (l: LinhaEstoque[]) => lista(l.map((x) => nomeCorte({ nome: x.corte, gramatura_g: x.gramatura_g, controle: x.controle })))

// As vendas já descontam, mas nunca houve contagem: o saldo só tem saídas e ainda não diz quanto há na câmara
export function faltaPrimeiraContagem(estoque: LinhaEstoque[] | null, contagem: Contagem | null | undefined): boolean {
  return contagem === null && (estoque ?? []).some((l) => Number(l.quantidade) < 0)
}

export type Pendencia = { chave: string; grave: boolean; titulo: string; detalhe: string; href: string; acao: string }

const n = (q: number, um: string, varios: string) => `${numero(q)} ${q === 1 ? um : varios}`

// O que falta fazer, do mais grave para o mais simples. `pode` diz quem resolve; os outros só abrem para ver.
export function pendencias(d: Dados, pode: { nutricao: boolean; gestor: boolean }): Pendencia[] {
  const p: Pendencia[] = []
  const acao = (resolve: boolean, verbo: string) => (resolve ? verbo : "Ver")

  const vencidos = (d.estoque ?? []).filter((l) => Number(l.vencidas) > 0)
  if (vencidos.length) p.push({
    chave: "vencidos", grave: true, titulo: `${n(vencidos.length, "corte tem", "cortes têm")} porções vencidas`,
    detalhe: `${nomes(vencidos)}. Retire da câmara e registre a saída.`, href: "/porcionados", acao: "Ver quais",
  })
  const negativos = (d.estoque ?? []).filter((l) => Number(l.quantidade) < 0)
  if (faltaPrimeiraContagem(d.estoque, d.contagem)) p.push({
    chave: "primeira", grave: true, titulo: "Falta a primeira contagem da câmara",
    detalhe: "As vendas já descontam, mas o app ainda não sabe quanto havia. Até contar, o saldo aparece negativo.", href: "/porcionados/inventario", acao: "Contar",
  })
  else if (negativos.length) p.push({
    chave: "negativos", grave: true, titulo: `${n(negativos.length, "corte está", "cortes estão")} com saldo negativo`,
    detalhe: `${nomes(negativos)}. Saiu mais do que entrou: pode haver produção sem conferir ou venda ligada ao prato errado.`, href: "/porcionados", acao: "Ver quais",
  })
  const dif = Number(d.contagem?.divergencias ?? 0)
  if (d.contagem && d.contagem.vendas_chegaram && dif > 0) p.push({
    chave: "contagem", grave: true, titulo: `${n(dif, "diferença", "diferenças")} na última contagem`,
    detalhe: `Contagem nº ${d.contagem.numero}, de ${diaSP(d.contagem.contado_em)}. Cada diferença precisa de explicação.`,
    href: `/porcionados/inventario/${d.contagem.id}`, acao: acao(pode.gestor, "Explicar"),
  })
  if (d.aCorrigir) p.push({
    chave: "corrigir", grave: true, titulo: `${n(d.aCorrigir, "produção", "produções")} para corrigir`,
    detalhe: "A nutrição devolveu ao açougue.", href: "/porcionados/producao", acao: "Corrigir",
  })
  if (d.aConferir) p.push({
    chave: "conferir", grave: false, titulo: `${n(d.aConferir, "produção", "produções")} do açougue para conferir`,
    detalhe: "Só entra no estoque depois que a nutrição confere.", href: "/porcionados/conferencia", acao: acao(pode.nutricao, "Conferir"),
  })
  if (d.aReceber) p.push({
    chave: "receber", grave: false, titulo: `${n(d.aReceber, "envio", "envios")} de outra casa para receber`,
    detalhe: "Conte o que chegou e confirme.", href: "/porcionados/transferencias", acao: acao(pode.nutricao, "Receber"),
  })
  if (d.aparasG > 0) p.push({
    chave: "aparas", grave: false, titulo: `${peso(d.aparasG)} de aparas sem destino`,
    detalhe: "Hambúrguer, preparo, equipe ou descarte.", href: "/porcionados/aparas", acao: acao(pode.nutricao || pode.gestor, "Escolher"),
  })
  if (d.situacao && !d.situacao.baixa_desde) p.push({
    chave: "inicio", grave: false, titulo: "As vendas ainda não baixam o estoque",
    detalhe: "Falta dizer a partir de que dia o Gibar começa a descontar.", href: "/porcionados/vendas", acao: acao(pode.gestor, "Definir o dia"),
  })
  const semLigacao = Number(d.situacao?.produtos_sem_ligacao ?? 0)
  if (d.situacao?.baixa_desde && semLigacao > 0) p.push({
    chave: "ligacao", grave: false, titulo: `${n(semLigacao, "produto vendido", "produtos vendidos")} sem ligação a prato`,
    detalhe: "Enquanto não ligar, a venda não desconta a carne.", href: "/porcionados/vendas", acao: acao(pode.gestor, "Ligar"),
  })
  return p
}

export function totalEstoque(l: LinhaEstoque[]): { porcoes: number; pesoG: number } {
  return {
    porcoes: l.filter((x) => x.controle === "porcao").reduce((a, x) => a + Number(x.quantidade), 0),
    pesoG: l.reduce((a, x) => a + Number(x.peso_g ?? 0), 0),
  }
}
