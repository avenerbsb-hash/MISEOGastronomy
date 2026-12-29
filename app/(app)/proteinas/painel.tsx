import Link from "next/link"
import { CheckCircle2, ChevronRight, CircleAlert, Clock } from "lucide-react"
import { dataCurta, diaSP, numero, percentual, reais } from "@/lib/formato"
import { cn } from "@/lib/utils"
import { peso } from "../porcionados/formatos"
import type { ResumoPerdas, Soma } from "../porcionados/aproveitamento/calculo"
import { faltaPrimeiraContagem, totalEstoque, type Contagem, type LinhaEstoque, type Pendencia, type Situacao } from "./resumo"

const A_VISTA = 4  // pendências abertas na tela; as outras ficam em "Ver mais"

export function Painel({ casa, falhou, lista, estoque, situacao, contagem, aConferir, acougue, perdas, produz, cadastra }: {
  casa: string
  falhou: boolean
  lista: Pendencia[]
  estoque: LinhaEstoque[] | null
  situacao: Situacao | null
  contagem: Contagem | null | undefined  // null = nunca contou; undefined = não deu para ler
  aConferir: number
  acougue: Soma | null
  perdas: ResumoPerdas | null
  produz: boolean
  cadastra: boolean
}) {
  const total = estoque ? totalEstoque(estoque) : null
  const semBase = faltaPrimeiraContagem(estoque, contagem)
  const dif = Number(contagem?.divergencias ?? 0)
  const textoContagem = contagem === undefined ? "—" : contagem === null ? "Nenhuma" : !contagem.vendas_chegaram ? "Esperando vendas" : dif ? `${numero(dif)} ${dif === 1 ? "diferença" : "diferenças"}` : "Bateu"
  const rendimento = acougue && acougue.peso > 0 ? percentual((acougue.cortes / acougue.peso) * 100) : null

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-7">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Controle de carnes</h1>
        <p className="text-sm text-muted-foreground">
          {casa}{situacao?.baixa_desde && situacao.vendas_ate ? ` · vendas descontadas até ${dataCurta(situacao.vendas_ate)}` : ""}
        </p>
      </div>

      <section className="grid gap-2" aria-label="O que falta fazer">
        <h2 className="text-base font-semibold">O que falta fazer</h2>
        {falhou ? (
          <p role="alert" className="rounded-xl border border-alta/40 bg-alta-fundo px-4 py-3 text-sm text-alta">
            Parte das informações não carregou. Recarregue a página antes de confiar nesta lista.
          </p>
        ) : null}
        {lista.length ? (
          <div className="overflow-hidden rounded-2xl border bg-card">
            <ul className="divide-y">{lista.slice(0, A_VISTA).map((p) => <LinhaPendencia key={p.chave} p={p} />)}</ul>
            {lista.length > A_VISTA ? (
              <details className="border-t">
                <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-semibold hover:bg-muted/50">Ver mais {lista.length - A_VISTA}</summary>
                <ul className="divide-y border-t">{lista.slice(A_VISTA).map((p) => <LinhaPendencia key={p.chave} p={p} />)}</ul>
              </details>
            ) : null}
          </div>
        ) : falhou ? null : (
          <p className="flex items-center gap-2.5 rounded-2xl border bg-queda-fundo px-4 py-4 text-[15px] font-semibold text-queda">
            <CheckCircle2 className="size-5" aria-hidden /> Tudo em dia. Nada esperando.
          </p>
        )}
      </section>

      <section className="grid gap-2" aria-label="Como está">
        <h2 className="text-base font-semibold">Como está</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Numero href="/porcionados" rotulo="Na câmara agora" valor={total && !semBase ? peso(total.pesoG) : "—"} detalhe={semBase ? "Falta a primeira contagem" : total ? `${numero(total.porcoes)} porções` : "Não carregou"} />
          <Numero href={contagem ? `/porcionados/inventario/${contagem.id}` : "/porcionados/inventario"} rotulo="Última contagem" valor={textoContagem}
            detalhe={contagem === undefined ? "Não carregou" : contagem ? `em ${diaSP(contagem.contado_em)}` : "Ainda não foi feita"}
            tom={contagem?.vendas_chegaram ? (dif ? "ruim" : "bom") : undefined} />
          <Numero href="/porcionados/aproveitamento" rotulo="Saiu sem virar venda" valor={!perdas ? "—" : perdas.total == null ? "Sem custo" : reais(perdas.total)}
            detalhe={!perdas ? "Não carregou" : `últimos 30 dias${perdas.semCusto && perdas.total != null ? ` · ${perdas.semCusto} sem preço` : ""}`} />
          <Numero href="/porcionados/aproveitamento" rotulo="Rendimento do açougue" valor={rendimento ?? "—"}
            detalhe={!acougue ? "Não carregou" : rendimento ? `${peso(acougue.cortes)} de cortes em ${peso(acougue.peso)}` : "Nenhuma peça em 30 dias"} />
        </div>
      </section>

      <section className="grid gap-2" aria-label="Caminho da carne">
        <h2 className="text-base font-semibold">Caminho da carne</h2>
        <ol className="grid overflow-hidden rounded-2xl border bg-card max-lg:divide-y lg:grid-cols-5 lg:divide-x">
          <Passo n={1} href="/recebimento" titulo="Chegada" descricao="Entrada, saída e saldo em kg" />
          <Passo n={2} href={produz ? "/porcionados/producao" : "/porcionados/conferencia"} titulo="Açougue" descricao="Limpeza e corte das peças" />
          <Passo n={3} href="/porcionados/conferencia" titulo="Conferência" descricao={aConferir ? `${numero(aConferir)} esperando` : "Nutrição confere e recebe"} />
          <Passo n={4} href="/porcionados" titulo="Estoque" descricao="Porções prontas na câmara" />
          <Passo n={5} href="/porcionados/inventario" titulo="Contagem" descricao="Contado contra o esperado" />
        </ol>
      </section>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Atalhos titulo="Outras saídas" itens={[
          { href: "/porcionados/saidas", rotulo: "Perdas e saídas", descricao: "Validade, perda, equipe e cortesia" },
          { href: "/porcionados/preparos", rotulo: "Massas e recheios", descricao: "Carne usada em coxinha, croqueta, pastel" },
          { href: "/porcionados/transferencias", rotulo: "Transferências", descricao: "Enviar e receber de outra casa" },
          { href: "/porcionados/aparas", rotulo: "Aparas", descricao: "Para onde foi cada sobra do corte" },
        ]} />
        <Atalhos titulo="Relatório e cadastros" itens={[
          { href: "/porcionados/aproveitamento", rotulo: "Perdas e rendimento", descricao: "Por proteína, fornecedor e açougueiro, em R$" },
          { href: "/porcionados/vendas", rotulo: "Vendas ligadas aos pratos", descricao: "O que cada venda do Gibar desconta" },
          ...(cadastra ? [{ href: "/porcionados/cortes", rotulo: "Cortes e pratos", descricao: "Gramatura e composição" }] : []),
        ]} />
      </div>
    </div>
  )
}

function LinhaPendencia({ p }: { p: Pendencia }) {
  return (
    <li>
      <Link href={p.href} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-muted/50">
        {p.grave ? <CircleAlert className="size-5 shrink-0 text-alta" aria-label="Urgente" /> : <Clock className="size-5 shrink-0 text-laranja" aria-label="Pendente" />}
        <span className="grid min-w-0 flex-1">
          <span className="text-[15px] font-semibold leading-snug">{p.titulo}</span>
          <span className="text-xs leading-snug text-muted-foreground sm:text-sm">{p.detalhe}</span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5 text-sm font-semibold">{p.acao}<ChevronRight className="size-4 opacity-60" aria-hidden /></span>
      </Link>
    </li>
  )
}

function Numero({ href, rotulo, valor, detalhe, tom }: { href: string; rotulo: string; valor: string; detalhe: string; tom?: "bom" | "ruim" }) {
  return (
    <Link href={href} className="grid content-start gap-0.5 rounded-2xl border bg-card p-4 hover:border-laranja/50">
      <span className="text-xs text-muted-foreground">{rotulo}</span>
      <span className={cn("text-xl font-semibold leading-tight tabular-nums sm:text-2xl", tom === "ruim" && "text-alta", tom === "bom" && "text-queda")}>{valor}</span>
      <span className="text-xs text-muted-foreground">{detalhe}</span>
    </Link>
  )
}

function Passo({ n, href, titulo, descricao }: { n: number; href: string; titulo: string; descricao: string }) {
  return (
    <li>
      <Link href={href} className="flex h-full min-h-16 items-center gap-3 px-4 py-3 hover:bg-muted/50 lg:flex-col lg:items-start lg:gap-2 lg:py-4">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-laranja/15 text-sm font-bold tabular-nums">{n}</span>
        <span className="grid min-w-0 flex-1">
          <span className="text-[15px] font-semibold leading-snug">{titulo}</span>
          <span className="text-xs leading-snug text-muted-foreground">{descricao}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 opacity-60 lg:hidden" aria-hidden />
      </Link>
    </li>
  )
}

function Atalhos({ titulo, itens }: { titulo: string; itens: { href: string; rotulo: string; descricao: string }[] }) {
  return (
    <section className="grid gap-2" aria-label={titulo}>
      <h2 className="text-base font-semibold">{titulo}</h2>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
        {itens.map((i) => (
          <li key={i.href}>
            <Link href={i.href} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-muted/50">
              <span className="grid min-w-0 flex-1">
                <span className="text-sm font-semibold">{i.rotulo}</span>
                <span className="text-xs text-muted-foreground">{i.descricao}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 opacity-60" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
