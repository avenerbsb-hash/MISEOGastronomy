import type { Metadata } from "next"
import { exigirCustos } from "@/lib/sessao"
import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { EnviarLogo } from "@/components/enviar-logo"
import { FormLimites, type LimiteGrupo } from "@/components/form-limites"
import { NOMES_GRUPO, type Grupo } from "@/components/alertas-niveis"
import { createClient } from "@/lib/supabase/server"
import { enviarLogo, removerLogo, salvarCnpj, salvarLimites, salvarLojaGibar } from "./actions"
import { formatarCnpj } from "@/lib/cnpj"
import { salvarParametros } from "../casas/actions"
import { Campo, Entrada, Selecao } from "@/components/campos"
import { REGRAS } from "@/lib/regras-preco"

export const metadata: Metadata = { title: "Dados da casa" }

// Dados da casa (gestor/admin): meta de CMV, arredondamento, logo do topo e dos PDFs e limites dos alertas das fichas
export default async function DadosCasa() {
  const s = await exigirCustos()
  const supabase = await createClient()
  const [{ data: limites, error: semLimites }, { data: params }] = await Promise.all([
    supabase.rpc("limites_alerta_casa", { p_estab: s.casa.id }),
    supabase.from("estabelecimentos").select("*").eq("id", s.casa.id).maybeSingle(),
  ])
  return (
    <div className="grid max-w-3xl gap-4">
      <div>
        <h1 className="text-xl font-semibold">Dados da casa</h1>
        <p className="text-sm text-muted-foreground">{s.casa.nome}</p>
      </div>
      <section id="meta" className="grid scroll-mt-20 gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Meta de CMV e arredondamento</h2>
        <FormAcao acao={salvarParametros} limparAoSalvar={false}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Campo rotulo="Meta de CMV (%)" dica="CMV acima dela fica vermelho no painel, no Início e nos alertas.">
              <Entrada name="meta" required inputMode="decimal" defaultValue={String(params?.cmv_alvo_padrao ?? 30).replace(".", ",")} />
            </Campo>
            <Campo rotulo="Arredondamento do preço sugerido">
              <Selecao name="regra" defaultValue={params?.regra_arredondamento ?? "centavos"}>
                {REGRAS.map((r) => <option key={r.valor} value={r.valor}>{r.rotulo}</option>)}
              </Selecao>
            </Campo>
          </div>
          <div><BotaoEnviar className="h-10">Salvar</BotaoEnviar></div>
        </FormAcao>
      </section>
      <section id="cnpj" className="grid scroll-mt-20 gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">CNPJ</h2>
        <FormAcao acao={salvarCnpj} limparAoSalvar={false}>
          <Campo rotulo="CNPJ da casa" dica="Ao importar notas, o app confere se elas foram emitidas para este CNPJ.">
            <Entrada name="cnpj" autoComplete="off" maxLength={18} defaultValue={formatarCnpj(params?.cnpj)} placeholder="00.000.000/0000-00" className="sm:max-w-xs" />
          </Campo>
          <div><BotaoEnviar className="h-10">Salvar CNPJ</BotaoEnviar></div>
        </FormAcao>
      </section>
      <section id="gibar" className="grid scroll-mt-20 gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Loja no GIBAR</h2>
        <FormAcao acao={salvarLojaGibar} limparAoSalvar={false}>
          <Campo rotulo="Código da loja" dica={params?.loja_gibar
            ? `As vendas desta casa vêm da loja ${params.loja_gibar_nome ?? "com este código"}. Apague o código para o app reconhecer de novo pelo nome.`
            : "Pode deixar vazio: na próxima puxada de vendas, o app reconhece a loja pelo nome e guarda o código."}>
            <Entrada name="loja" autoComplete="off" maxLength={80} defaultValue={params?.loja_gibar ?? ""} className="sm:max-w-md" />
          </Campo>
          <div><BotaoEnviar className="h-10">Salvar loja</BotaoEnviar></div>
        </FormAcao>
      </section>
      <section className="grid gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Logo</h2>
        <p className="text-sm text-muted-foreground">Aparece no topo do sistema e nos PDFs (pedido de compra, painel de CMV e relatório de insumos) desta casa.</p>
        {s.casa.logo ? (
          <div className="flex flex-wrap items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.casa.logo} alt={`Logo de ${s.casa.nome}`} className="h-20 w-auto max-w-full rounded-md border object-contain p-1" />
            <FormAcao acao={removerLogo} className="gap-1">
              <BotaoEnviar variant="ghost" className="h-11 px-3 text-sm text-muted-foreground" enviando="Removendo…">Remover logo</BotaoEnviar>
            </FormAcao>
          </div>
        ) : <p className="text-sm text-muted-foreground">Esta casa ainda não tem logo.</p>}
        <EnviarLogo acao={enviarLogo} />
      </section>
      <section id="limites" className="grid scroll-mt-20 gap-3 rounded-xl border p-4">
        <h2 className="text-base font-semibold">Limites dos alertas de fichas</h2>
        <p className="text-sm text-muted-foreground">
          Cada ficha do cardápio é comparada com o período escolhido em Alertas (acumulado). Custo: alta em % que leva a
          atenção, alerta ou crítico. CMV: subida em pontos que já dá atenção, e quantos pontos acima da meta tornam crítico
          (passar da meta já é alerta). Drinks e pratos começam mais sensíveis.
        </p>
        {semLimites ? <p className="text-sm text-muted-foreground">Não foi possível carregar os limites. Recarregue a página.</p>
          : ((limites ?? []) as LimiteGrupo[]).map((l) => (
            <FormLimites key={l.grupo} limite={l} nome={NOMES_GRUPO[l.grupo as Grupo] ?? l.grupo} acao={salvarLimites} />
          ))}
      </section>
    </div>
  )
}
