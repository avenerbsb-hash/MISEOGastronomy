# Compras (bebidas, copos e CEASA): lógica completa para migrar ao MISEO

Este documento descreve como funciona hoje o setor **Compras** do jf-vinhos (Contagem, Lista de compras, Consolidado e Histórico). Ele serve de especificação para recriar o setor no MISEO.

Fontes no código: `lib/compras.ts`, `lib/transferencias.ts`, `lib/transferencias-server.ts`, `components/compras/*`, `app/(app)/compras/*`, `app/api/compras/notion/route.ts`, `lib/notion-sources.ts`, `supabase/14_central_compras.sql`.

---

## 1. Visão geral

Cada casa (Recreio, Alma, Giuli, Malibu, Mercearia) tem **seu próprio cadastro** de itens de compra e **uma contagem "atual"**. O ciclo é:

1. **Contar**: estoque e bar de cada bebida e copo. No CEASA, digita-se direto a quantidade a pedir.
2. **O app calcula o pedido**: `pedir = mínimo − (estoque + bar)`, nunca abaixo de 0.
3. **Lista de compras**: mensagem de WhatsApp, PDF e planilha. Fica bloqueada se faltar contar algum item com mínimo.
4. **Registrar no histórico**: grava uma cópia da lista enviada.
5. **Nova contagem**: apaga estoque, bar e CEASA da casa para começar de novo. Itens e mínimos ficam.

Além disso:
- **Consolidado** (só gestão): soma o que cada casa precisa pedir, para negociar volume.
- **Transferências**: sugere mandar o que sobra numa casa para outra que precisa, antes de comprar.

**Importante para a migração:** hoje a contagem **não tem versões**. Existe um único "estado atual" por casa, e "Nova contagem" apaga esse estado. O único registro do passado é a lista gravada no Histórico. Veja a recomendação na seção 12.

---

## 2. Modelo de dados

### 2.1 `purchase_items`: cadastro, um por casa

| Campo | Tipo | Regra |
|---|---|---|
| id | uuid | |
| unit_id | uuid | casa, obrigatório |
| grp | text | `bebidas` \| `copos` \| `ceasa` |
| category | text | ex.: Whisky, Gin, Taças, Frutas (texto livre) |
| name | text | |
| unit_label | text | padrão `un` (também cx, pct, kilo, saco, maço…) |
| pack | int ≥ 1 | itens por caixa ou pacote (só informativo) |
| min_qty | numeric ≥ 0 | estoque mínimo, em unidades |
| price | numeric ≥ 0 ou null | preço unitário estimado |
| uso | text | drinks em que é usado (informativo) |
| legacy_key | text | id na Central de Compras antiga; único por casa |
| sort | int | ordem de exibição |
| active | bool | `false` = "excluído" (sai da contagem e da lista, pode ser restaurado) |
| created_at, created_by | | |

Alterações nesta tabela entram na auditoria (trigger `audit_row`).

### 2.2 `purchase_stock`: contagem atual, uma linha por item

| Campo | Regra |
|---|---|
| item_id (PK) | um registro por item |
| unit_id | preenchido por trigger com a casa do item, para ninguém gravar na casa errada |
| e | estoque (≥ 0 ou null) |
| b | bar (≥ 0 ou null) |
| q | quantidade a pedir, só CEASA (≥ 0 ou null) |
| updated_at, updated_by | preenchidos por trigger |

**null ≠ 0.** Em branco quer dizer "não contado". Zero quer dizer "contado e não tem nenhum".

### 2.3 `purchase_count_meta`: data e origem da contagem, uma linha por casa

| Campo | Regra |
|---|---|
| unit_id (PK) | |
| counted_at | quando a contagem foi feita |
| note | origem; ex.: `Contagem do Notion: Destilados 05/12/2026 · Mercearia/CEASA 29/11/2026` |

### 2.4 `purchase_orders`: histórico das listas enviadas

| Campo | Regra |
|---|---|
| unit_id, created_at, created_by, created_by_name | |
| total | soma de preço × unidades (só itens com preço) |
| text | texto do WhatsApp como foi gerado |
| lines | jsonb: `[{g, cat, n, q, un, p, crit, e, b, tot, mn}]`; uma "foto" da lista, sem chave para o item |
| legacy_id | id na Central antiga |

### 2.5 Grupos fixos

| grp | Nome na tela | Como se conta |
|---|---|---|
| bebidas | Bebidas | estoque + bar vs. mínimo |
| copos | Copos e taças | estoque + bar vs. mínimo |
| ceasa | CEASA, mercearia e folhagens | **direto**: digita a quantidade a pedir |

Dentro de cada grupo, os itens são agrupados por `category` e ordenados por `sort`. Categorias iguais são reconhecidas sem diferença de acento ou maiúscula.

---

## 3. Cálculo por item (`calc`)

Para bebidas e copos:

```
mn  = min_qty
tot = (e ?? 0) + (b ?? 0)

se e == null E b == null  →  NÃO CONTADO: falta = 0 (não entra no pedido)
senão:
  falta = max(0, mn − tot)                 // quantidade a pedir, em unidades
  crit  = mn > 0 E tot == 0                 // "zerado"
  over  = mn > 0 E tot ≥ 3×mn E tot − mn ≥ 4 // "confira": possível erro de digitação
```

- Basta **um** dos dois campos ter número para o item contar como contado. O outro vale 0.
- O pedido é sempre em **unidades**. Se `pack > 1`, mostra também uma conversão informativa: `floor(falta/pack) cx + resto un`, ou "menos de 1 cx". Usa "pct" quando `unit_label = 'pct'`.
- Não há arredondamento por caixa: o app sugere unidades e quem compra decide.

Para CEASA: o pedido é o próprio `q`. O item entra na lista se `q > 0`. CEASA não tem mínimo nem preço: o cadastro grava min 0 e price null.

---

## 4. Tela Contagem

### 4.1 Indicadores (4 cartões)

| Cartão | Cálculo |
|---|---|
| **Itens a pedir** | bebidas e copos com falta > 0, mais CEASA com q > 0. A legenda mostra a origem da contagem (`note`, ou "Contagem lançada em dd/mm/aaaa hh:mm") |
| **Zerados** | itens com `crit` (estoque 0 e mínimo > 0) |
| **Valor estimado** | Σ price × falta (bebidas e copos). Legenda: "X de Y com preço" (itens a pedir que têm preço) |
| **Contados** | contados / contáveis (bebidas + copos). Legenda: "N acima de 3× o mínimo", ou "bebidas e copos" |

### 4.2 Linha de cada item

- **Bebidas e copos**: ITEM (subtítulo: "caixa com N", "R$ X/un", "Drinks: …"), ESTOQUE (campo), BAR (campo), TOTAL ("—" se não contado), MÍN., PEDIR.
- **PEDIR** mostra:
  - "em branco" em vermelho: não contado e com mínimo;
  - "não contado" em cinza: não contado e sem mínimo;
  - "—" quando não falta nada, ou o selo "confira" quando há excesso (`over`);
  - "N un" (vermelho se zerado, amarelo se não), mais a conversão em caixas.
- **CEASA**: ITEM, unidade, campo "pedido".

### 4.3 Digitação e gravação

- O campo aceita número ≥ 0, com vírgula ou ponto. Vazio grava null.
- Texto que não é número ("2x", "-1") **não é salvo**. O campo fica vermelho e um aviso no topo lista os itens com problema.
- **Gravação automática**: 700 ms depois que a pessoa para de digitar, faz upsert em lote no `purchase_stock`. Uma etiqueta mostra "Salvando… / Salvo · hh:mm / Não salvou: erro". Se der erro, os valores voltam para a fila. Ao fechar a página com algo pendente, ele tenta gravar.
- **Primeira gravação da sessão**: grava `purchase_count_meta` com counted_at = agora e note = null. A contagem passa a ser "manual".
- **Busca** por nome (sem acento) e filtro **"Só a pedir"**.
- A barra de busca fica fixa no topo do celular.

### 4.4 Bloqueio por itens em branco (regra principal de segurança)

`naoContados` = **bebidas** com `min_qty > 0` em que estoque **e** bar estão em branco. Copos e CEASA não entram.

- Na Contagem aparece o aviso "N itens com mínimo estão em branco", com dois botões:
  - **Ver só os em branco** (filtro);
  - **Estão zerados: marcar como 0**: pede confirmação listando os itens e grava e = 0 e b = 0.
- Na Lista, o pedido fica **bloqueado** (veja 5.2).

Motivo: um item zerado que ninguém preencheu sumiria do pedido sem aviso.

### 4.5 Botões

| Botão | Quem | O que faz |
|---|---|---|
| Puxar do Notion | todos | lê a contagem mais recente no Notion e abre a prévia (seção 7) |
| Colar contagem | todos | cola texto do Notion, Excel ou WhatsApp e abre a prévia (seção 7) |
| + Item | gestão | cadastra item: grupo, categoria (sugere as existentes), nome, unidade; mínimo, caixa e preço (fora do CEASA). Vai para o fim (`sort` = máximo + 1) |
| Mínimos | gestão | abre a coluna MÍN. para edição; grava ao sair do campo; só aceita número ≥ 0 |
| Excluir itens | gestão | link "excluir" em cada item (`active = false`, com confirmação) e lista de excluídos com "restaurar" |
| Nova contagem | todos | confirma, **apaga todo o `purchase_stock` da casa** e grava meta com counted_at = agora, note null. Recomenda registrar a lista antes |

Regra combinada com o usuário: **colar ou puxar do Notion nunca muda o mínimo**. O mínimo só muda pelo botão Mínimos.

---

## 5. Tela Lista de compras

### 5.1 Montagem das linhas (`pedidoLoja`)

Percorre grupos → categorias → itens ativos, nessa ordem:
- bebidas e copos com falta > 0 viram `{g, cat, n, q: "N un (x cx + y un)", un: falta, p: price, crit, e, b, tot, mn}`;
- CEASA com q > 0 vira `{g, cat, n, q: "N <unidade>", un: q, p: null}`.

Os itens aparecem por grupo e categoria, com selo "zerado" e o valor (p × un). O total estimado soma só os itens com preço.

### 5.2 Bloqueio

Com `naoContados > 0`:
- aparece o cartão vermelho "Pedido bloqueado: N itens em branco", com a lista (categoria · item · mín);
- botões **Completar a contagem** e **Estão zerados: marcar como 0**;
- as linhas ficam esmaecidas e o total aparece como "(parcial)";
- **PDF, WhatsApp, planilha e Registrar ficam ocultos** ("PDF e WhatsApp bloqueados").

### 5.3 Avisos (não bloqueiam)

- **Contagem velha**: mais de 2 dias (`CONTAGEM_VELHA_DIAS = 2`), contados em dias inteiros no fuso de São Paulo. O texto "Contagem de dd/mm, há N dias" aparece na tela, no PDF ("ATENÇÃO: …") e no WhatsApp (⚠️). Sem data, o aviso é "Data da contagem não informada".
- **Excesso**: bebidas com `over`, listadas com "contado X · mín Y". Pode ser erro de digitação (240 em vez de 24).

**Data da contagem (`dataContagem`)**: se a anotação tem datas do Notion, usa a **mais antiga** delas. Para transferências, usa a página de destilados/bebidas. Sem datas, usa `counted_at`.

### 5.4 Saídas

- **Mensagem de WhatsApp** (`listaText`):
  ```
  *PEDIDO DE COMPRA — ALMA BOUTIQUE BAR*
  19/12/2026
  _Contagem do Notion: Destilados 17/12/2026 · …_
  ⚠️ *Contagem de 15/12, há 4 dias*      (se houver)

  *BEBIDAS*
  _Whisky_
  • Whisky Old Parr 12 anos — 2 un
  ...
  ```
  Botão **Copiar**. Sem linhas, o texto é "Nada a pedir."
- **PDF**: um bloco por "Grupo · Categoria", com item (com "(zerado)"), contado (tot), quantidade e custo. O cabeçalho traz data, autor, origem da contagem, alerta e "N itens · valor estimado". Pode ser compartilhado (Web Share, para o WhatsApp) ou baixado. Arquivo: `pedido-compras-<casa>-<aaaa-mm-dd>.pdf`.
- **Planilha CSV** (separador `;`, com BOM UTF-8): Casa, Grupo, Categoria, Item, Pedido, Unidades, Preço unit., Total estimado.
- **Registrar no histórico**: insere em `purchase_orders` (total arredondado a centavos, texto e linhas). Funciona uma vez por abertura da página.

### 5.5 Transferências na Lista

Mostra só o que envolve a casa atual: **"Pode receber"** (com "R$ X a menos para comprar") e **"Pode mandar"**. Botão "Copiar para o WhatsApp". Se a casa ficou fora (contagem velha), mostra o motivo. É só sugestão: **não altera o pedido**.

---

## 6. Transferências entre casas (`sugerirTransferencias`)

- **Participam**: Recreio, Alma, Giuli e Malibu. A Mercearia fica fora (`FORA_DA_TRANSFERENCIA`).
- **Ficam fora** as casas sem data de contagem ou com contagem de mais de 2 dias.
- **Itens considerados**: bebidas ativas, contadas, com mínimo > 0.
- **Mesmo produto entre casas** (`chaveProduto`): nome sem acento e em minúsculas. Tira do começo palavras de tipo (vodka, whisky, gin, rum, licor, cachaça, cerveja, água, refrigerante, energético, espumante, aperitivo, vermute, xarope, suco…). Assim "Vodka Smirnoff" = "Smirnoff". Tamanho diferente é produto diferente.
- **Doador**: tot > mn, com sobra = tot − mn. Quem manda nunca fica abaixo do mínimo.
- **Recebedor**: falta > 0.
- **Distribuição gulosa** por produto:
  - recebedores em ordem: zerados primeiro, depois os de maior falta;
  - doadores em ordem: maior sobra primeiro;
  - cada sobra é consumida uma vez, e uma casa não manda para si mesma.
- **Saída por sugestão**: de, para, quantidade, nome em cada casa, categoria, sobra, falta, zerado e preço (para estimar a economia).
- **Texto do WhatsApp**: "*TRANSFERÊNCIAS SUGERIDAS ENTRE CASAS*", agrupado em "Casa A → Casa B".
- **Limitação**: só é calculado para quem tem acesso a 2 ou mais casas. O banco não deixa ver as outras.

---

## 7. Importação: colar contagem e puxar do Notion

### 7.1 Puxar do Notion (`/api/compras/notion?unit=`)

- Cada casa tem páginas-mãe no Notion (`NOTION_SOURCES`, pelo tema da casa). A integração precisa de acesso a elas, e o token fica em `NOTION_TOKEN`.
- **Subpáginas aceitas**: o título tem uma data, por exemplo `DESTILADOS - 05/12/2026`, `MERCEARIA - 29/11/2026` ou `CEASA 29/11` (sem ano: usa o ano atual, ou o anterior se a data cair mais de 3 dias no futuro). Páginas "MODELO…" são ignoradas.
- **Tipo pelo título**: destilad/bebida → **Destilados**; mercearia/ceasa/fruta → **Mercearia/CEASA**. Pega a **mais recente de cada tipo**; se a data empata, vale a última editada.
- **Conversão**: tabelas viram linhas separadas por TAB; parágrafos e listas viram linhas soltas (até 2 níveis).
- **Não grava nada.** Devolve `{text, pages, note}` e o app abre a prévia.
- **Erros tratados**: sem login, sem acesso à casa, token ausente ou inválido, integração sem acesso à página, nenhuma página com data.

### 7.2 Reconhecimento do texto (`parsePaste`)

Linha a linha:
- **Com TAB**: a 1ª célula é o nome e as demais são números. Uma linha de cabeçalho sem números define as colunas:
  - "ideal/mínimo" → min;
  - "contagem/atual/estoque…" → estoque;
  - "bar" → bar;
  - "pedido" → q.
- **Sem TAB**: `nome [sep] n1 [n2]`, onde o separador pode ser espaço, `:`, `;`, `=`, `|` ou traço.
- **Números**: aceita vírgula. "ok", "-" ou "—" valem 0. Negativo vira 0.
- **Linha sem número**: se bater com uma categoria da casa, vira uma "dica de categoria" para as linhas seguintes.
- **Atribuição de valores**:
  - padrão: 1º número = estoque (e também q do CEASA), 2º = bar;
  - copos com 2 números e sem TAB: 1º = mínimo, 2º = estoque (formato antigo);
  - o mínimo lido **é ignorado** ao lançar.
- **Encontrar o item**:
  1. nome exato normalizado, primeiro na categoria da dica;
  2. senão, similaridade de bigramas (Dice), +0,04 se estiver na categoria da dica; um nome contido no outro (≥ 6 letras) vale no mínimo 0,86.
- **Resultado por linha**:
  - ≥ 0,82 → **ok**;
  - 0,55–0,82 → **para conferir**: começa **sem item escolhido** e mostra "parece ser: X (toque para confirmar)";
  - < 0,55 → **não encontrado**.

### 7.3 Prévia e lançamento

- Cada linha tem um seletor de item (por grupo e categoria), com a opção "ignorar esta linha".
- Contadores: com item escolhido, para conferir, não encontrados e repetidos.
- **Itens repetidos** (o mesmo item escolhido em duas linhas) **bloqueiam** o lançamento.
- Opção **"Limpar os itens da casa que não aparecem no texto"**: já vem marcada quando vem do Notion. Deixa em branco (e, b = null; CEASA q = 0) quem não estava no texto.
- **Ao lançar**:
  - CEASA: q = número (ou 0);
  - bebidas e copos sem número: em branco;
  - bebidas e copos com algum número: e e b (o que faltar vale 0);
  - grava tudo de uma vez.
- **Se veio do Notion**: meta.note = a anotação do Notion, e counted_at = a data da **página mais antiga** (não a hora em que foi puxada).

---

## 8. Consolidado (só gestão, e só com 2 ou mais casas)

- Um cartão por casa: itens a pedir e valor estimado (`stats`).
- Tabela de **bebidas** a pedir somadas das casas: item × casa, total e R$ estimado (usa o primeiro preço encontrado). Agrupa pelo **nome exato normalizado**, então nomes escritos de outro jeito aparecem separados.
- Rodapé com o total por casa e o total geral.
- Mostra todas as transferências sugeridas, incluindo as casas que ficaram fora e por quê.
- Operacional que abrir a página é redirecionado para a Contagem.

## 9. Histórico

- As últimas 60 listas da casa, da mais nova para a mais antiga.
- Cada uma mostra data/hora, número de itens, total, autor e itens por grupo, e abre o texto da mensagem.
- O histórico da Central antiga foi importado (41 listas, `16_compras_historico.sql`).

---

## 10. Acesso (RLS)

| Ação | Quem |
|---|---|
| Ver itens, contagem, meta e histórico | quem tem acesso à casa (`can_access_unit`: admin, ou vínculo em `unit_access`) |
| Contar, colar, puxar do Notion, nova contagem, marcar 0 | quem tem acesso à casa |
| Cadastrar, editar, mínimo, excluir/restaurar item | **gestão** (`is_manager()`) com acesso à casa |
| Registrar lista no histórico | quem tem acesso; `created_by` precisa ser a própria pessoa |
| Apagar lista do histórico | gestão (sem botão na tela hoje) |
| Consolidado | gestão com 2 ou mais casas (regra de tela) |

Diferença em relação aos vinhos: lá o operacional pode mudar o mínimo; em Compras, não.

---

## 11. Números e formatos

- Quantidades: até 2 casas decimais, formato pt-BR. Contagem fracionada é aceita (ex.: 1,5 garrafa aberta).
- Valores: R$ sem centavos na tela; o histórico guarda em centavos.
- Datas e "dias desde": fuso America/Sao_Paulo.

---

## 12. Recomendações para o MISEO

Para manter:
1. **Em branco ≠ zero**, e o pedido bloqueado enquanto houver bebida com mínimo em branco, com o atalho "marcar como 0" confirmado. Esta regra resolveu o caso da água de coco que sumiu do pedido.
2. **Pedido = mínimo − (estoque + bar)**, nunca negativo, em unidades. Caixa só como informação.
3. Avisos de **contagem velha** (mais de 2 dias) e **excesso** (≥ 3× o mínimo e pelo menos 4 acima).
4. Importar texto **nunca muda o mínimo**; nome só parecido precisa de confirmação; repetidos bloqueiam.
5. Transferências **só como sugestão**, sem deixar o doador abaixo do mínimo.

Para melhorar na migração:
1. **Contagens com versão.** Criar `contagem` (casa, setor, status em_andamento/finalizada, data, autor, origem) e `contagem_itens`, como já se faz com os vinhos. Assim:
   - "Nova contagem" deixa de apagar o passado;
   - o consumo por item = contagem anterior + recebido − contagem atual;
   - dá para sugerir mínimos pelo consumo.
2. **Pedido ligado à contagem e aos itens.** Hoje o histórico guarda só uma "foto" em JSON, sem chave do item. No MISEO, `pedido_itens` deve ter item_id, contado, mínimo, sugerido, pedido, preço e recebido, para conferir a entrega.
3. **Produto único entre casas.** Ligar os itens das casas a um insumo do MISEO (código BEB-xxx), em vez de comparar nomes. Isso resolve o Consolidado e as transferências com nomes diferentes. O preço também passa a vir do custo do insumo.
4. **Mínimo por item e casa, com auditoria.** Decidir se o operacional pode mudar o mínimo (nos vinhos pode; em Compras, não).
5. **Permissões por setor**, conforme a regra do MISEO: quem conta o bar vê bebidas e copos; quem cuida do CEASA vê o CEASA; a gestão vê Consolidado e Histórico. Tudo imposto no banco.
6. **Telas**:
   - **Contagem** como Wizard mobile: categoria por categoria, estoque → bar, com "0" fácil e a revisão dos itens em branco antes de finalizar;
   - **Lista**, **Consolidado** e **Histórico** como painel de gestão no computador.
7. **Transferências para quem vê uma casa só**: calcular no banco (RPC security definer), devolvendo só as linhas que envolvem a casa da pessoa.
8. **Notion** passa a ser opcional: com a contagem feita no MISEO, a importação vira só ferramenta de transição.
