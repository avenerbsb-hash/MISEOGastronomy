# MISEO — Fichas Técnicas e Cardápios (Grupo JF+)

## App (Next.js 15)

1. Copie `.env.example` para `.env.local` e preencha `NEXT_PUBLIC_SUPABASE_URL` e
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (Project Settings → API; nunca a chave secreta).
2. `npm install` e `npm run dev` → http://localhost:3000
3. Entre com um usuário do Supabase que tenha linha em `perfis` (admin) ou em `acessos_estabelecimento`.

Fatia 1: login, seletor de casa, Insumos (custo, variação, compras, validação, histórico, fichas impactadas),
Pendências (validação e notas aguardando pesagem) e Subprodutos (rascunho com prévia de custo, aprovação,
versões e lotes). Todo custo e CMV vem das funções do banco; a equipe de produção só vê `vw_ficha_producao`.
Deploy: Vercel, com as mesmas duas variáveis de ambiente.

### Navegação
O menu é montado em `lib/menu.ts` (`montarMenu`), com as mesmas regras de acesso das telas: cada pessoa só vê o que
pode abrir. As categorias são Início, Gestão, Engenharia de cardápio, Suprimentos, Operações e Administração.
- **Computador:** menu lateral recolhível (260 px aberto, 72 px recolhido, com dicas). As categorias abrem e fecham,
  e o estado fica guardado no navegador.
- **Celular:** barra inferior com Início, Estoque, **+** (ações rápidas do perfil), Alertas e Menu (gaveta com
  tudo). Respeita a área segura do iPhone e some durante os assistentes (modo foco, `body[data-foco]`).
- **Proteínas** (`/proteinas`): central com os cards do módulo de porcionados, em duas seções: Operação e Gestão e
  inteligência. As rotinas da função da pessoa vêm primeiro.
- Barras fixas no rodapé das telas usam `bottom-[var(--nav-inferior,0px)]` para não ficar atrás da barra.

## Banco

Ordem para aplicar no Supabase (SQL Editor ou `supabase db push`):
1. `supabase/migrations/0001_fichas_tecnicas.sql` — tabelas, regras, cálculo, segurança.
2. `supabase/migrations/0002_importacao_e_referencia.sql` — itens de nota importados, preço de referência entre casas.
3. `supabase/migrations/0003_recebimento_quantidade_variavel.sql` — itens medidos no recebimento, função registrar_recebimento.
4. `supabase/migrations/0004_cmv_referencia_por_item.sql` — CMV de referência por item, sugestão mantendo CMV e mantendo margem, CMV médio da casa.
5. `supabase/migrations/0005_correcoes_revisao.sql` — unidade do lote validada, painel de CMV sem divisão por zero, bonificação (nota R$ 0) fora do custo, permissão de confirmar_conversao.
6. `supabase/migrations/0006_historico_e_permissoes.sql` — compra própria prevalece sobre referência, dimensão/densidade protegidas (quantidade convertida congelada na aprovação), status de versão e data retroativa só pelo admin.
7. `supabase/seed/01_insumos_giuli.sql` — 5 casas, 71 insumos, 362 linhas de nota do Giuli; referência para as demais casas. Rodar uma vez.
8. `supabase/seed/02_regras_de_medicao.sql` — ovos por unidade, mel em mL, caixas e peças de peso variável lançadas com a quantidade medida.
9. `supabase/seed/03_categorias.sql` — árvore padrão de categorias: insumos (hortifrúti, mercearia, padaria, congelados, bebidas, descartáveis, limpeza) e receitas (subprodutos e fichas finais). Pode rodar mais de uma vez.

Já rodou 0001, 0002 e o seed 01? Rode só 0003 a 0006 e o seed 02 (0004 a 0006 podem vir antes ou depois dos seeds).
Já rodou tudo até a 0005? Rode só a 0006.

### Power BI do grupo (migração 0032)

A `0032_power_bi.sql` cria o esquema `bi` (casas, insumos, fornecedores, fichas, compras, compras_mensais,
cardapio_cmv, precos_venda, contagens_estoque) e o usuário `powerbi_leitura`, que só lê esse esquema.
Ele nasce sem senha; para liberar, no SQL Editor: `alter role powerbi_leitura with login password '...';`
(cortar: `alter role powerbi_leitura with nologin;`). No Power BI Desktop: Obter dados → Banco de dados
PostgreSQL, servidor = host do *Session pooler* (Supabase → Connect) com `:5432`, banco `postgres`,
usuário `powerbi_leitura.<id-do-projeto>`, modo Importar.

### Proteínas porcionadas e funções por setor (migração 0037)

A `0037_porcionados.sql` cria as funções por setor (açougue, nutrição, cozinha, inventário), que o
administrador marca em Usuários e que não incluem umas às outras. Quem tem só funções numa casa entra
com o papel `setor` e não vê fichas, custos nem o estoque geral. Fluxo: o açougue registra a produção
(Produção do açougue) → a nutrição confere corte a corte (Conferência), pede reconferência ou recusa →
só o recebido entra no estoque de porções (Porções), em lotes com validade; as aparas ficam à parte.
Quem registrou a produção nunca a confere. Os cortes ficam em Cortes (administrador ou proprietário), controlados por porção (gramatura fixa),
por peso (costela desfiada, aparas do hambúrguer) ou por unidade (camarão), junto com a composição de cada
prato (ex.: Ancho 800 g = 4 × Ancho 200 g). O cadastro de cada casa sai de um script em `supabase/dados/` (fora do git, como os demais). As fotos vão para o bucket privado `porcionados`. 

Baixa pelas vendas, saídas e inventário cego (migração 0038): em **Baixa pelas vendas** o proprietário define a
partir de que dia as vendas do Gibar baixam as porções e liga cada produto vendido a um prato (os de nome igual
ligam sozinhos). A baixa é calculada na hora a partir de `vendas_produtos`, então reimportar um dia ou corrigir
uma ligação refaz tudo. Cozinha e nutrição registram **Saídas de porções** (validade, perda, equipe, cortesia),
com justificativa; nutrição ou proprietário cancelam com motivo. Quem tem a função inventário faz a contagem
cega em **Inventário de porções**, sem ver o saldo; nutrição e gerência veem contado × esperado quando as
vendas do dia considerado chegam. Auditoria em R$ e painel vêm na fatia 3.

Telas em etapas e rascunhos (migração 0039): as telas de operação (nova produção do açougue, conferência da
nutrição, contagem de inventário e registro de saída) são assistentes de uma pergunta por tela, pensados para o
celular (`components/assistente.tsx`). Cada etapa é conferida antes de avançar. Produção, conferência e
inventário guardam um rascunho a cada etapa na tabela `rascunhos` (só o próprio usuário lê; apagados após 14
dias ou quando o registro é enviado), e a pessoa retoma de onde parou. Quem entra só com funções de setor cai em
**Início** (`/porcionados/inicio`), com as tarefas de cada função que tem.

Beneficiamento peça a peça (migração 0040): em **Novo beneficiamento** o açougue registra a caixa (código, proteína,
pesagem da retirada com foto, descongelamento, plástico e líquido), quantas peças vieram e quais cortes vão sair. Depois,
para cada peça: peso, perda na limpeza, aparas, cortes que saíram dela e o rendimento. Diferença acima de 5% entre o
peso da peça e o que saiu dela (ou entre as peças e a carne retirada) só passa com explicação; cortes pesando mais de
10% acima da peça são recusados. A nutrição confere a soma das peças, como antes, e vê o relatório de rendimento na
conferência. A **Produção simples** (só quantidades) continua para o que não é beneficiado peça a peça.

Recebimento de proteínas (migração 0041): em **Recebimento** (menu de suprimentos; estoquista, gerente, gestor e
proprietário) o estoque confere a chegada em etapas: foto e número da nota, quantas caixas e, para cada caixa, produto,
lote e validade com foto da etiqueta, peso na balança, peso do papelão, conservação, temperatura e decisão (aceita, com
ressalva ou recusada). Produto vencido só pode ser recusado; temperatura acima de −12 °C (congelado) ou 7 °C
(resfriado) não pode ser aceita sem ressalva. Cada caixa ganha um código (R<nº>-<caixa>) para escrever nela; o relatório
imprime ou vira PDF. No beneficiamento, o açougue digita esse código e a proteína, o lote e o peso recebido vêm da caixa;
caixa recusada ou já beneficiada é bloqueada. A nutrição vê os recebimentos; a cozinha não. As fotos vão do aparelho
direto ao armazenamento (bucket `porcionados`).

Dados obrigatórios (migração 0042): não há leitura automática das fotos. Por isso o app só salva o recebimento com foto
da nota fiscal e, de cada caixa, foto da etiqueta e da balança; fornecedor, lote e validade da etiqueta são obrigatórios
também no banco. No beneficiamento, a foto da balança na retirada é obrigatória. Se alguma foto falhar no envio, o
relatório do recebimento aponta qual falta e permite anexá-la à caixa certa.

Só proteínas (migração 0043): as listas de produto do recebimento, do beneficiamento e da produção simples mostram só
proteínas, isto é, insumos (ativos, em peso) cuja categoria, ou a categoria acima dela, é de carne: Bovino, Suíno,
Aves/Frango, Pescados/Peixes/Frutos do mar, Cordeiro/Caprino, Carnes ou Proteínas. Laticínios e proteínas vegetais
ficam de fora. Para incluir uma proteína, coloque o insumo numa dessas categorias. O banco recusa caixa recebida de
produto que não seja proteína.

A cozinha não registra saída (migração 0044): o consumo das porções baixa sozinho pelas vendas importadas do Gibar. A
cozinha só consulta as porções disponíveis. Perda, vencimento, refeição da equipe e cortesia são registrados pela
nutrição, que também cancela; a gerência consulta.

Testes locais: `testes/rodar.sh` (Postgres 16 descartável). Saída esperada: "TODOS OS TESTES PASSARAM", "CMV DE REFERÊNCIA OK", "CORREÇÕES 0005 OK", "CORREÇÕES 0006 OK", "SEED OK", "CATEGORIAS OK" e "RECEBIMENTO OK". O GitHub Actions roda os mesmos testes a cada envio.
No Windows (com o PostgreSQL 16 instalado): `powershell -ExecutionPolicy Bypass -File testes\rodar.ps1` — termina com "TUDO OK" ou "TESTES FALHARAM".
`ferramentas/` tem o leitor do PDF do xFácil e as regras de agrupamento usadas para gerar o seed.

### Funções do banco só com login (migração 0048)
Função nova no banco nasce fechada para quem não entrou no sistema. Toda migração que cria função usada pelo app precisa do
seu `grant execute on function ... to authenticated`. Só as funções que conferem senha ou código podem ser abertas para
`anon`, e entram na lista da migração 0048 e do teste `testes/121_funcoes_so_com_login.sql`. Num teste que usa `set role`,
libere antes as funções auxiliares: `grant execute on all functions in schema pg_temp to public`.
