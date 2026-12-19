# Plano: migrar Compras (jf-vinhos) para o Estoque do MISEO

Base: `compras-logica.md` (especificação) comparada com o módulo de Estoque que já existe no MISEO.
- Migrações: `0019_estoque`, `0020_melhor_fornecedor_estoque`, `0023_contagens_responsavel`, `0027_pedido_emitido`.
- Telas: `app/(app)/estoque/*`.

Nada foi aplicado ainda. Este documento espera sua aprovação.

---

## 1. O que o MISEO já tem

| Especificação | No MISEO hoje | Situação |
|---|---|---|
| Cadastro por casa, mínimo, excluir e restaurar | `estoque_itens` (casa + insumo, `estoque_minimo`, `ativo`) | **atende** |
| Mesmo produto em todas as casas | itens ligados a `insumos` (código BEB-xxx) | **atende**, e melhor que o jf |
| Contagem com versão (melhoria 12.1) | `contagens_estoque` + `contagem_itens` guardados; não se apagam | **atende**, e melhor que o jf |
| Estoque + bar, total | `deposito`, `bar`, `total` gerado | **atende** |
| pedir = max(0, mínimo − total) | `pedido_semanal()` | **atende** |
| Valor estimado | pelo custo do insumo, só para quem vê custos | **atende**, e melhor que o jf |
| Mensagem de WhatsApp, PDF | `CopiarPedido`, impressão em PDF | **parcial** (formato diferente) |
| Registro de que o pedido saiu | `pedido_emitido_em/por` (0027) | **parcial** (não guarda os itens) |
| Só a gestão muda o mínimo | `pode_ver_custos` (admin, gestor, gerente) | **atende** |
| Papel que só conta, sem ver R$ | papéis `contagem` e `estoquista` | **atende** |
| Melhor fornecedor | 0020 | extra do MISEO (fica) |

## 2. O que falta

1. **Grupos** bebidas, copos e CEASA, e o **CEASA com quantidade a pedir digitada direto**.
2. **Caixa ou pacote** (`pack`) e a conversão "x cx + y un"; o campo **uso** (drinks).
3. **Bloqueio por itens em branco** e o botão "marcar como 0".
4. Avisos de **contagem velha** (mais de 2 dias) e de **excesso** (≥ 3× o mínimo e pelo menos 4 acima).
5. Os **4 indicadores**: a pedir, zerados, valor (X de Y com preço), contados X/Y.
6. **Contagem em andamento com gravação automática**. Hoje é um formulário único, enviado de uma vez.
7. Campo inválido em vermelho, busca, filtro "Só a pedir", filtro "Ver só os em branco".
8. **Pedido gravado com os itens** (contado, mínimo, sugerido, pedido, preço) e o histórico de pedidos.
9. **Planilha CSV**.
10. **Colar contagem** e **Puxar do Notion**, com prévia.
11. **Consolidado** das casas.
12. **Transferências** entre casas.
13. **Assistente mobile** para contar.
14. **Permissão por setor**: quem conta o bar vê bebidas e copos; quem cuida do CEASA vê o CEASA.
15. **Testes** das contas. O MISEO não tem testes em TypeScript, só scripts SQL em `testes/`.

## 3. O que conflita (precisa de decisão)

| # | Conflito | jf-vinhos | MISEO hoje | Proposta |
|---|---|---|---|---|
| C1 | **Item em branco** | não contado; com mínimo, **bloqueia o pedido** | "vale a contagem anterior"; o pedido usa a última contagem **de cada item**, mesmo de dias diferentes | Adotar a regra do jf. A contagem vira uma sessão (em andamento → finalizada) e **só finaliza** quando toda bebida com mínimo tem número. O pedido usa só a **última contagem finalizada**. As contagens antigas continuam valendo como estão. |
| C2 | **Gravar a contagem** | grava sozinha, item por item | um formulário enviado de uma vez; "não se edita: corrigiu, conta de novo" | Pode editar **enquanto está em andamento**, com gravação automática. **Finalizada, fica congelada** (mantém a regra do MISEO). |
| C3 | `deposito`/`bar` | podem ficar em branco (null) | `not null default 0` | Tornar anuláveis. O `total` passa a ser null quando os dois estão em branco. As linhas antigas não mudam. |
| C4 | **Texto do pedido** | `*PEDIDO DE COMPRA — CASA*`, grupo › categoria, "• item — N un (x cx)" | "- N garrafa · item (melhor: X)" | Formato do jf, com "(melhor: X)" opcional no fim da linha. |
| C5 | "Registrar no histórico" e "Emitir PDF" | registrar é um botão à parte | emitir marca a contagem | **Emitir = registrar**: grava o pedido com os itens e marca como emitido. |
| C6 | **Copos e CEASA** | itens soltos por casa | todo item precisa ser um insumo | Criar os insumos que faltarem, sem custo, nas categorias "Copos e taças" e "CEASA". Só na fatia de dados (F9). |
| C7 | **Funções de setor** | não existem | `funcoes_usuario` aceita só acougue, nutricao, cozinha, inventario | Acrescentar as funções **bar** (bebidas e copos) e **ceasa**, impostas no banco. |

---

## 4. Fatias

Cada fatia termina com build, `npm run lint`, testes e a sua revisão. Toda migração abre no Bloco de Notas e **só é aplicada com a sua aprovação**. Nenhum mínimo existente é alterado.

### F1 — Banco: contagem em sessão, em branco ≠ zero, grupos
Migração `0045_compras_contagem.sql`:
- **`estoque_itens`**: acrescentar `grupo` (`bebidas`/`copos`/`ceasa`, padrão `bebidas`), `pack int ≥ 1` (padrão 1), `uso text`, `ordem int`.
- **`contagens_estoque`**: acrescentar `status` (`em_andamento`/`finalizada`, padrão `finalizada` para as antigas), `finalizada_em`, `finalizada_por`, `origem` (texto, ex.: "Contagem do Notion: …") e `data_real` (a data da página do Notion).
  - Índice único: no máximo uma contagem em andamento por casa.
- **`contagem_itens`**: coluna nova `pedir_direto` (CEASA), mais `atualizado_por` e `atualizado_em`.
  - *Ajuste ao escrever:* em vez de deixar `deposito` e `bar` anuláveis (C3), **item sem linha na contagem = não contado**. Com estoque ou bar preenchido, o outro vale 0, como no jf. Assim o `total` e a visão do Power BI ficam como estão.
- **Funções** (security definer, checando casa e setor):
  - `iniciar_contagem(casa)`: abre ou retoma a contagem em andamento;
  - `gravar_itens_contagem(contagem, itens jsonb)`: grava em lote, só em andamento, só itens da casa e do setor da pessoa;
  - `zerar_em_branco(contagem)`;
  - `finalizar_contagem(contagem)`: **recusa** se houver bebida ativa com mínimo > 0 em branco, devolvendo a lista;
  - `descartar_contagem(contagem)`: só em andamento.
- **`pedido_semanal(casa)`**: passa a usar só a **última contagem finalizada**. Devolve também grupo, pack, uso, crit, over, não contado e `pedir_direto`.
- `registrar_contagem()` continua funcionando: cria a contagem já finalizada, para não quebrar a tela atual.
- Teste SQL em `testes/`.

### F2 — Regras em TypeScript e testes
- `lib/compras.ts`, portado do jf com nomes do MISEO: `calc`, `conv`, `naoContados`, `excessos`, `diasDesde`, `avisoContagemVelha`, `stats`, `textoPedido`, `csvPedido`.
- Acrescentar `npm test` (`node --test`, como no jf) com os casos do jf: arredondamento, em branco, velha, excesso, caixas, texto e CSV.

### F3 — Contagem: assistente mobile
`/estoque/contagem` reescrita com o componente `assistente` (modo foco):
- passos por grupo e categoria, com estoque → bar em cada item, e "0" em um toque;
- gravação automática (700 ms), etiqueta "Salvando… / Salvo", campo inválido em vermelho e não salvo;
- busca e filtro "Só a pedir";
- último passo, **Revisão**:
  - os 4 indicadores;
  - a lista dos itens em branco com mínimo e "Estão zerados: marcar como 0" (com confirmação);
  - o botão **Finalizar**, bloqueado enquanto houver item em branco;
- o papel `contagem` não vê mínimo nem R$.

### F4 — Pedido e histórico (painel no computador)
`/estoque` (pedido):
- bloqueio (contagem em andamento ou com itens em branco), com "Completar a contagem";
- avisos de contagem velha e de excesso, que também saem no PDF e na mensagem;
- os 4 indicadores, a conversão em caixas e as linhas do CEASA;
- texto do WhatsApp no formato do jf, PDF e **CSV** (`;` e BOM).

Migração `0046_pedidos_compra.sql`:
- tabelas `pedidos_compra` (casa, contagem, total, texto, criado por e em) e `pedido_compra_itens` (insumo, grupo, categoria, contado, mínimo, sugerido, pedido, preço, `recebido` vazio por enquanto);
- **Emitir PDF** grava o pedido e marca como emitido, numa transação só.

Tela **Histórico de pedidos** (últimos 60, com o texto, os itens e o total).

### F5 — Itens e mínimos
`/estoque/itens`:
- grupo, categoria (pela árvore de categorias do insumo), pack, uso, ordem;
- **coluna de mínimo editável** (grava ao sair do campo; só a gestão; auditoria);
- excluir e restaurar (já existe).

### F6 — Colar contagem e Notion
- Portar `parsePaste` (reconhecimento por semelhança, dica de categoria, colunas pelo cabeçalho), `semPalpite` e `repetidos`, com testes.
- Prévia: "parece ser: X" para confirmar, seletor por item, repetidos bloqueiam, "limpar os que não aparecem".
- Grava na **contagem em andamento**, nunca muda o mínimo, e grava a origem e a data da página mais antiga.
- `/api/estoque/notion`: mesma leitura do jf (páginas por casa, título com data, mais recente de cada tipo).
  - **Você precisa** pôr a `NOTION_TOKEN` na Vercel do MISEO.
  - Enquanto ela não existir, o botão mostra a mensagem de configuração.

### F7 — Consolidado e transferências (gestão)
Migração `0047_consolidado_transferencias.sql`:
- `consolidado_compras()`: bebidas a pedir somadas por **insumo**, de todas as casas da pessoa, com valor por casa e total.
- `transferencias_sugeridas()` (security definer):
  - mesma regra do jf (doador nunca abaixo do mínimo, zerados primeiro, maior sobra primeiro, Mercearia fora, casa com contagem de mais de 2 dias fora);
  - reconhece o produto pelo **insumo_id**;
  - devolve a cada pessoa só as linhas que envolvem as casas dela;
  - teste SQL.

Telas: aba Consolidado (com 2 ou mais casas) e o cartão de transferências no pedido, com "Copiar para o WhatsApp".

### F8 — Funções de setor
Migração `0048_funcoes_bar_ceasa.sql`:
- `funcoes_usuario` aceita `bar` e `ceasa`;
- `pode_contar_grupo(casa, grupo)`: gestão conta tudo; `bar` conta bebidas e copos; `ceasa` conta o CEASA;
- as funções da F1 passam a checar isso;
- menu e telas mostram só o grupo da pessoa;
- tela de usuários com as funções novas.

### F9 — Dados do jf-vinhos (no fim, script revisado por você)
- Casar cada `purchase_items` com um insumo do MISEO: primeiro pelo código, depois por nome com confirmação. Criar os insumos que faltarem (copos e CEASA).
- Levar grupo, categoria, pack, uso, ordem e **o mínimo como está**.
- Levar o histórico de 41+ listas como pedidos antigos (só texto e itens).
- Primeiro um relatório do que casou e do que não casou; só aplica depois da sua aprovação.

### Depois (fora deste plano)
- Consumo por item (contagem anterior + recebido − atual), usando o recebimento das notas.
- Sugestão de mínimo pelo consumo.

---

## 5. Tabela de cobertura

| Seção da especificação | Regra | Fatia |
|---|---|---|
| 2.1 | cadastro por casa, ativo, ordem, pack, uso | F1, F5 |
| 2.2 | contagem; em branco ≠ 0; casa sempre a do item | F1 |
| 2.3 | data e origem da contagem | F1, F6 |
| 2.4 | histórico de pedidos com itens | F4 |
| 2.5 | grupos fixos; CEASA direto; ordem por categoria | F1, F3, F5 |
| 3 | `calc`: falta, crit, over, não contado; conversão em caixas | F1 (banco), F2 (TS) |
| 4.1 | 4 indicadores | F2, F3, F4 |
| 4.2 | linha do item: total, mín, pedir, selos | F3, F4 |
| 4.3 | gravação automática, inválido em vermelho, busca, "Só a pedir" | F3 |
| 4.4 | bloqueio por itens em branco, "Ver só os em branco", "marcar como 0" | F1, F3, F4 |
| 4.5 | Notion, colar, + item, mínimos, excluir/restaurar, nova contagem (= iniciar) | F6, F5, F1/F3 |
| 4.5 | colar nunca muda o mínimo | F6 |
| 5.1 | montagem das linhas do pedido | F1, F2 |
| 5.2 | bloqueio na lista; PDF e WhatsApp ocultos | F4 |
| 5.3 | contagem velha (2 dias, SP) e excesso; data do Notion | F2, F4, F6 |
| 5.4 | WhatsApp, PDF, CSV, registrar | F2, F4 |
| 5.5 | transferências na lista (recebe / manda, economia) | F7 |
| 6 | regras de transferência | F7 |
| 7.1 | leitura do Notion | F6 |
| 7.2 | reconhecimento do texto | F6 |
| 7.3 | prévia, repetidos, limpar os ausentes, data da página mais antiga | F6 |
| 8 | Consolidado | F7 |
| 9 | Histórico (60, texto, itens, autor) | F4 |
| 10 | acesso: casa, gestão, registrar como si mesmo | F1, F4, F8 |
| 11 | decimais pt-BR, R$, fuso de SP | F2 |
| 12.1–12.8 | melhorias aprovadas | F1, F4, F7, F8, F3/F4, F7, F6 |

Fica de fora, com justificativa:
- **"Nova contagem" apagando o estado atual** é substituída por iniciar uma contagem nova (melhoria 12.1).
- **Apagar pedido do histórico** não tinha tela no jf e continua sem ter.

---

## 6. Decisões que preciso de você

1. **C1, item em branco:** adotar o bloqueio do jf e acabar com o "vale a contagem anterior" do MISEO? *(recomendado: sim)*
2. **C7, setores:** criar as funções `bar` (bebidas e copos) e `ceasa`? *(recomendado: sim)*
3. **Ordem:** F1 → F2 → F3 → F4 → F5 → F6 → F7 → F8 → F9? *(F8 pode vir logo depois da F1, se quiser os setores desde o início)*
