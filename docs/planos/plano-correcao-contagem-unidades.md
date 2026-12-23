# Correção da conversão nas contagens de estoque

> **Situação em 22/12/2026: Publicado com pendência.** Publicado (o "não publicado" abaixo está superado). Falta a regra do bag aberto.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Estado, origem e escopo

- Data: 14/12/2026. Usuário perguntou como corrigir a falha explicada na simulação de insumo Daus.
- Estado: inicialmente adiado para priorizar o agente operacional. Em decisão posterior de 14/12/2026, o usuário autorizou **implementar a correção após finalizar a configuração do C-3PO**. Proposta técnica de TARS, consolidada por Nemo; implementação local concluída nesta etapa, com verificações registradas ao final. Executar em etapa/worktree próprios, sem misturar a configuração do agente. Não confundir com o leitor de catálogo já implementado localmente. Publicação não incluída.
- Base de implementação: `c7748a472a6de817d0a9d13534d38807a45c1881`, origin/main local validado em 14/12/2026. Os arquivos pertinentes da contagem não mudaram desde o levantamento inicial em `c2e3001254107013769ea0e6210751bdc76ca996`. Diagnóstico inicialmente estático, sem prova de ocorrência em dados reais; verificação da correção restrita a ambiente local sintético.
- Origem: pedido do usuário após a configuração local do C-3PO. A entrega operacional permanece em branch/worktree próprios; esta etapa contém somente a correção da contagem e sua documentação.
- Objetivo: permitir contagem em embalagem, unidade do conteúdo ou unidade base sem confundir grandezas nem alterar o significado do estoque físico.

## Diagnóstico anterior à correção

`lots.quantity` representa embalagens do derivado. A contagem web/app escolhe o rótulo por `defaultCountingUnit`, mas inicia `systemQuantity` com a quantidade de embalagens sem converter. A finalização aplica a diferença diretamente em embalagens.

`StockAuditItem` contém `systemQuantity`, `displayUnit` e `finalQuantity`, sem modo, fator ou versão imutável da conversão. O texto do rótulo não prova a intenção do operador numa sessão antiga.

Exemplo: oito bags de 5 L correspondem a 40 L. Modo conteúdo pode exibir 8 L; lançar entrada de 32 para chegar a 40 pode adicionar 32 bags, produzindo 40 bags / 200 L. Trata-se de risco plausível no código, não de ocorrência real constatada.

## Contrato proposto

1. Preservar quantidade dos lotes e `movementHistory.quantityChange` em embalagens.
2. Na abertura, calcular no servidor e guardar na sessão: modo de contagem, unidade exibida, fator por embalagem e versão do contrato. A medida da sessão permanece fixa.
3. Compartilhar a mesma lógica entre web, aplicativo e finalização: quantidade exibida = embalagens × fator; quantidade canônica = quantidade na medida de contagem ÷ fator.
4. Converter cada entrada, saída e justificativa, além dos saldos inicial e final. Distinguir campos em unidade de contagem dos campos em embalagens para impedir conversão duplicada.
5. Preservar quantidade/unidade informada e fator como evidência de auditoria. Nomes definitivos dos campos e versionamento serão definidos na implementação, sem permitir fator arbitrário enviado pelo cliente.

Para o Daus de 5 L e base existente em mL:

| Modo | Fator por bag | Oito bags exibidos | Contagem equivalente salva |
| --- | ---: | ---: | ---: |
| Embalagem (`package`) | 1 | 8 bags | 8 bags |
| Conteúdo (`content`) | 5 | 40 L | 40 ÷ 5 = 8 bags |
| Base (`base`) | 5.000 | 40.000 mL | 40.000 ÷ 5.000 = 8 bags |

Os fatores vêm de cada produto e unidade, não de constante fixa: o Brigatta encontrado tem 2 L por bag; o Daus proposto tem 5 L. A caixa é agrupamento logístico e não substitui automaticamente a unidade do lote.

Diferença ilustrativa: sistema 40 L; saída de 5 L por consumo; contagem ajustada 35 L. Resultado canônico: saída de um bag e saldo de sete bags. Fração ilustrativa: 2,5 L = meio bag de 5 L. A regra operacional de como medir/tratar bag aberto continua pendente; capacidade matemática não é aprovação da política.

## Compatibilidade e integridade

- Alterar o cadastro durante uma contagem não muda silenciosamente a equivalência registrada na sessão. Sessões novas usam o cadastro atualizado; descoberta de erro cadastral exige revisão explícita da sessão.
- Não reinterpretar automaticamente históricos concluídos ou rascunhos legados sem fator/modo. Definir tratamento explícito para rascunhos: revisão em embalagens ou reinício, sem descarte silencioso.
- Clientes antigos não devem abrir sessão nova sem compreender o contrato. Implementar atualização coordenada ou bloqueio/fallback explícito para embalagens.
- Finalização continua transacional e idempotente, valida proprietário/unidade/escopo, quantidades, justificativas e fator derivado pelo servidor.

## Componentes e evidências

| Fonte | Trecho / impacto |
| --- | --- |
| [Tipos](../../src/types/index.ts) | `StockAuditItem`, linha 2404: falta modo/fator/versão. |
| [Contagem web](../../src/components/stock-session-management.tsx) | Linhas 596–607: rótulo e quantidade; adaptar apresentação e movimentos. |
| [Abertura móvel](../../src/features/stock-count/mobile-count.server.ts) | Linha 91 em diante: montar contrato da sessão no servidor. |
| [Contagem móvel](../../src/features/stock-count/mobile-count.ts) | Linha 92 em diante: movimentos e cálculo na medida correta. |
| [Finalização](../../src/features/stock-count/lib/finalize.ts) | Validações na linha 45, delta na 171, movimentos na 182. |
| [API de cadastros](../../src/app/api/registry/%5B...path%5D/route.ts) | Criação/salvamento web deve proteger contrato/fator no servidor. |
| [Conversão comum](../../src/lib/conversion.ts) | Conversão de L/l/mL é compatível; reutilizar lógica, não alterar unidade do base existente. |

## Ordem e critérios de verificação

1. Definir schema versionado e comportamento dos rascunhos legados/clientes antigos.
2. Implementar a abertura no servidor e funções comuns de ida/volta; adaptar web/app, salvamento e finalização.
3. Verificar Bag sem regressão; L/mL e caixa de letras; ida/volta sem ajuste; 35 L → sete bags; frações/arredondamento; entradas/saídas e justificativas; alteração de cadastro; fator adulterado; sessão legada; retomada web/app; conclusão repetida e escopo do dono/unidade.
4. Revisar código/permissões e atualizar os guias do fluxo no mesmo trabalho. Publicação e qualquer revisão de dados reais conservam suas autorizações específicas.

Não há necessidade de polling ou leitura integral. Reutilizar as consultas limitadas de lotes/produtos/bases na abertura; estimar custo por sessão como lotes + produtos distintos + bases necessárias + metadados. Não ampliar a consulta recorrente para obter fatores.

## Implementação local e verificação

Sessões novas usam contrato v2, quantidades canônicas em embalagens e snapshot derivado no servidor. Web adere explicitamente ao v2 com schema estrito `measuredItems[].counted` e nomes numéricos distintos dos `items` canônicos do GET; replay de GET ou payload antigo é recusado sem escrita. Editor principal e painel do colaborador usam a entrada medida e a sessão retornada; o DTO Android já representava medida exibida e seu wire foi preservado com adaptador no servidor. Snapshot, baseline e conjunto de lotes não são editáveis pelo cliente. A evidência original mantém medida/unidade/justificativas. O rascunho Kotlin passa a registrar versão e nove casas decimais.

Legado conserva leitura e evidência; edição/conclusão ambíguas são bloqueadas com mensagem e reinício explícito. Reinício transacional cria nova sessão e marca a anterior `superseded`, sem reaproveitar quantidades nem apagar dados. O painel conserva o histórico e exclui substituídas das métricas de execução.

A distribuição proporcional entre documentos físicos indistinguíveis é escolha técnica nova desta correção, não regra de negócio antiga: redução pondera saldo livre, entrada pondera saldo atual, ordem/resíduo determinísticos por ID. Três e cinco bags, redução de um → 2,625 e 4,375; aumento de um → 3,375 e 5,625. Custos permanecem em seus documentos; reservas são preservadas e inconsistências impedem conclusão. Delta/incremento preservam a semântica anterior de movimentos concorrentes. Até 450 gravações por conclusão atômica; excesso falha antes de escrita.

O [guia do fluxo](../engineering/flows/stock-count.md) registra orçamento de leituras, consumidores de unidades e limites. Testes dirigidos TS/FakeFirestore e JVM offline validam matemática, gravação de saldos/movimentos, retomada, proteção de metadados, concorrência e legado. Logs privados e comandos/exit codes ficam em `.ai-work/development-technology/stock-count-unit-conversion-20261214/record.md`. Typecheck e lint são verificação local, não prova de execução visual/integrada.

Usuário autorizou commits locais ao finalizar, sem publicar; Nemo fará revisão independente e commits separados. Nenhum push, PR, merge, deploy, migração ou alteração de saldo real foi executado. A disponibilidade da correção só pode ser assumida depois de confirmar validação e presença no ambiente consultado; o trabalho local não corrige produção.

Correções após revisão independente: cancelamento web/app limitado a aberta, com dono/workspace/unidade e exclusão em transação concorrente com conclusão; históricos concluídos/substituídos preservados. Leitura do legado na revisão, DTO móvel e resumo de tarefa não repete unidade não comprovada. Testes sintéticos verificam replay de GET, payload antigo, salvar/retomar,35L→7bags e corridas nos dois sentidos. Sem alteração Kotlin nesta rodada; evidência JVM anterior reaproveitada.
