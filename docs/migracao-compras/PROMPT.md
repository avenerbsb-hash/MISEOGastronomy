# Prompt: migrar o setor Compras do jf-vinhos para o MISEO

> Cole tudo abaixo da linha numa conversa nova do Claude Code, aberta na pasta `MISEOGastronomy`.

---

Você vai migrar para o MISEO o setor **Compras (bebidas, copos e CEASA)** do app jf-vinhos.

## Fonte da verdade

A especificação completa está em `docs/migracao-compras/compras-logica.md`. Leia o arquivo **inteiro** antes de qualquer coisa. Toda regra das seções 3 a 10 precisa existir no MISEO, com o mesmo comportamento. A seção 12 diz o que manter e o que melhorar.

O código original, só para consulta (não copie o estilo, siga o padrão do MISEO), está em `C:\Users\avene\CLAUDE\jf-vinhos`:
- `lib/compras.ts`
- `lib/transferencias.ts`
- `components/compras/*`
- `app/(app)/compras/*`
- `app/api/compras/notion/route.ts`
- `supabase/14_central_compras.sql`

## O que já existe no MISEO (aproveite, não duplique)

- Migração `0019_estoque.sql`:
  - `estoque_itens` (casa + insumo, unidade de compra, `estoque_minimo`, ativo);
  - `contagens_estoque` e `contagem_itens` (deposito, bar, total);
  - uma função que já calcula `pedir = greatest(estoque_minimo − total, 0)` e o valor estimado pelo custo do insumo.
- Telas em `app/(app)/estoque` (contagem e itens).
- Acesso:
  - `tem_acesso(casa)`, `tem_funcao(casa, funcao)` e `pode_ver_custos(casa)`;
  - a tabela `funcoes_usuario`, com funções que **não são hierárquicas**.
- Menu em `lib/menu.ts` e o padrão de assistente mobile (`body[data-foco]`).

**Decisão-chave:** o setor deve ser uma **evolução do módulo de Estoque existente**, ligado a `insumos`, e não um conjunto paralelo de tabelas `purchase_*`. Antes de escrever código, compare a especificação com o que já existe e liste:
- o que já atende;
- o que falta;
- o que conflita.

**Conflito conhecido:** em `contagem_itens`, deposito e bar são `not null default 0`. A especificação exige que **em branco seja diferente de zero** (seção 3 e 4.4). Proponha como resolver, por exemplo com colunas anuláveis ou um status de item não contado, sem quebrar as contagens já gravadas.

## Como trabalhar

1. **Primeiro, só o plano.** Entregue um plano em fatias pequenas. Para cada fatia, informe:
   - as tabelas e funções do banco;
   - as telas;
   - os testes;
   - quais regras da especificação ela cobre (cite a seção).

   Inclua uma **tabela de cobertura**: cada regra da especificação → a fatia que a implementa. Nenhuma regra pode ficar de fora sem justificativa escrita. **Espere minha aprovação.**
2. **Uma fatia por vez.** Ao fim de cada uma, rode os testes e o build e me mostre o resultado antes de seguir.
3. **Banco:**
   - Migrações novas em `supabase/migrations/`, numeradas depois da última existente.
   - Toda migração nova **abre no Bloco de Notas** quando for criada.
   - **Não aplique nada no banco sem minha aprovação explícita**, uma de cada vez.
   - Não altere estoques mínimos existentes.
4. **Regras de negócio e permissões no banco** (funções e RLS), não só na tela. Cada setor só vê o que é da sua competência:
   - quem conta o bar vê bebidas e copos;
   - quem cuida do CEASA vê o CEASA;
   - a gestão vê consolidado, histórico, mínimos e custos.
5. **Telas:**
   - Contagem: **assistente (Wizard/Stepper) no celular**, categoria por categoria, com estoque → bar, "0" fácil, e revisão obrigatória dos itens em branco antes de finalizar.
   - Lista de compras, Consolidado, Histórico e Mínimos: **painel de gestão no computador**.
6. **Testes automatizados** das contas, no mínimo:
   - `pedir = max(0, mínimo − (estoque + bar))`;
   - em branco ≠ 0, e o bloqueio por itens em branco com mínimo;
   - contagem velha (> 2 dias, fuso de São Paulo);
   - excesso (≥ 3× o mínimo e ≥ 4 acima);
   - conversão em caixas;
   - reconhecimento de texto colado (ok / para conferir / não encontrado / repetido; nunca muda o mínimo);
   - transferências (doador nunca abaixo do mínimo, zerados primeiro, Mercearia fora, casa com contagem velha fora).
7. **Não faça commit nem push sem eu pedir.** Nunca digite senhas: eu faço login.

## Melhorias que já aprovei (seção 12 da especificação)

- **Contagens com versão:** nada de "Nova contagem" que apaga o passado. O consumo vem da contagem anterior + recebido − contagem atual.
- **Pedido gravado com itens:** cada item guarda insumo, contado, mínimo, sugerido, pedido, preço e recebido, ligado à contagem.
- **Mesmo produto entre casas** pelo `insumo_id` (código BEB-xxx), não pelo nome. Vale para o Consolidado e para as transferências.
- **Transferências calculadas no banco** (security definer), devolvendo para cada pessoa só o que envolve as casas dela.
- **Importação do Notion e "colar contagem"** como ferramenta de transição, com prévia e confirmação, nunca gravando direto.

## Saídas que precisam continuar iguais

- A mensagem de WhatsApp no formato da seção 5.4.
- O PDF do pedido, a planilha CSV (`;`, com BOM) e o registro no histórico.
- Os avisos de contagem velha (na tela, no PDF e na mensagem) e de excesso.
- Os 4 indicadores da contagem (seção 4.1).

## Fora do escopo agora

- Migrar os dados atuais do jf-vinhos (itens, mínimos, histórico). Faça só no fim, como fatia separada, com um script revisado por mim.
- Desligar o jf-vinhos.

Comece lendo a especificação e o módulo de Estoque. Depois me entregue a lista "atende / falta / conflita" e o plano com a tabela de cobertura.
