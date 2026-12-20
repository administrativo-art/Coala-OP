# Estoque: sessões de contagem e ajustes de lote

## A8.3 · Controle de acesso local

A retomada lê a unidade e a sessão na mesma transação. A criação confere novamente a unidade ao gravar. O contexto móvel consulta até 201 unidades e busca diretamente até 25 unidades adicionais de sessões abertas que ficaram fora da página. Salvar, concluir ou cancelar relê a unidade na transação, acrescentando uma leitura por tentativa. Uma unidade transferida para outro ambiente impede a alteração.

As sessões precisam de workspace explícito, unidade acessível e dono para mutações, inclusive ao seguir uma referência de substituição. O substituto deve estar aberto, indicar a sessão anterior e pertencer ao mesmo ambiente, unidade e dono. Conferir sessões antigas sem workspace antes da publicação. Lotes, insumos e unidades legados sem identificação de ambiente continuam vinculados pelo cadastro de origem. Uma indicação explícita divergente impede usar a origem na construção da contagem.

Na web, realizar ou iniciar permite iniciar e salvar rascunho. Aprovar permite concluir ou cancelar a própria sessão. A aplicação móvel conserva a permissão própria de contagem do aplicativo. Confirmar os perfis de operadores que devem concluir na web. A consulta de retomada continua limitada a 26 registros na web e 25 no aplicativo, agora com workspace. Um listener web para uma abertura diária por aba durante 30 dias lê até 780 registros iniciais por mês, além de atualizações e reconexões. Sem polling novo. O filtro do cliente não substitui as regras do Firestore.

**Mobile atual (2026-10-11):** somente [Coala Go Kotlin](../../../apps/coala-one-android/README.md), package `coalaone.go`, Android8+. Usuário confirmou ausência de usuários e autorizou retirar Expo/instalador antigo. Download preparado em `/app/CoalaGo.apk`, versão0.2.0/code4, página `/app` com botão "Baixar Coala Go". Trechos históricos que citam Expo/coala-notas descrevem a implementação retirada; IDs de negócio `coala-notas-android` permanecem por compatibilidade, sem migração de dados. Homologação física/integrada e publicação continuam separadas; ver [matriz](../coala-go-parity.md).

**Compatibilidade:** guia trazido do levantamento `3f64b3cc` e adaptado à main `70aaab65`. Resultados históricos citados não são homologação desta versão; ver [integração documental](../main-map-integration.md).

**Estado:** rastreamento estático concluído na base `3f64b3c`, atualizado em 2026-09-26. Entradas, sequência, dados, controles e efeitos estão descritos abaixo e nos subfluxos vinculados. Verificação integrada pendente; comportamento implementado não equivale a regra aprovada.

## Entrada e percurso

As [páginas de contagem](../../../src/app/dashboard/stock/count/page.tsx) e [auditoria](../../../src/app/dashboard/audit/page.tsx) levam às sessões. [`GET /api/stock/count-sessions`](../../../src/app/api/stock/count-sessions/route.ts) exige `stock.stockCount.view` ou `stock.audit.view`, valida filtros, aplica unidade permitida e pagina por cursor. A [consulta](../../../src/features/stock-count/session-list.server.ts) limita os registros lidos.

No seletor web de nova contagem, a lista continua partindo somente das unidades acessíveis calculadas por `canAccessUnit`. A Matriz aparece em destaque como centro de distribuição e os demais quiosques ficam em cartões de duas colunas, seguindo a mesma hierarquia visual do seletor de reposição. A mudança é somente de apresentação: selecionar um cartão fecha o modal e reutiliza `handleStartSession`, sem alterar permissão, lotes elegíveis, criação da sessão ou efeitos de estoque.

O cliente salva e conclui a sessão pela [rota coringa de cadastro](../../../src/app/api/registry/%5B...path%5D/route.ts) em `PATCH stock-audit/{id}`. A rota exige permissão de atualização do recurso e que a pessoa seja a dona da sessão. Para `status=completed`, [`completeStockCountSession`](../../../src/features/stock-count/lib/finalize.ts) valida o mesmo conjunto de lotes, quantidades não negativas e justificativas compatíveis com a diferença física. Numa transação, confere que cada lote ainda existe e pertence à unidade, ajusta quantidade com `FieldValue.increment`, grava movimentos de entrada/saída e marca a sessão concluída. Repetir uma sessão já concluída devolve `alreadyCompleted`. A tela entrega as quantidades digitadas como texto; [`measuredInputFromDisplay`](../../../src/features/stock-count/input-contract.ts) converte para número (aceita vírgula e descarta vazio ou inválido) e `findStockCountInputProblems` bloqueia, antes do envio, o item cuja quantidade final ficaria negativa. Quando o corpo recusado já tem o formato do contrato, `describeStockCountInputError` aponta item e campo; a mensagem de tela antiga fica restrita ao formato errado.

Após salvar ou concluir, [`syncStockCountTaskSafely`](../../../src/features/stock-count/lib/task-sync.ts) atualiza/cria tarefa associada à sessão. A [tarefa](tasks.md) de origem `stock_count_approval` não pode ser concluída manualmente na tela de tarefas; a contagem é a fonte do estado.

**Prova de entrada para auditoria de caixa (14/12/2026, local):** o início canônico da sessão web ou móvel fixa `operationalDate` em Belém ao iniciar. Na mesma transação da conclusão V2, uma entrada positiva `ENTRADA_CORRECAO` de embalagens com um único movimento físico recebe o vínculo entre ajuste, movimento e dia operacional. A prova valida unidade, produto, quantidade, medida de embalagem e base 1:1. Uma entrada distribuída em vários movimentos físicos permanece para revisão financeira. Uma sessão que atravessa a meia-noite mantém o dia inicial. O leitor financeiro aceita somente sessão concluída, movimento existente positivo e correspondência exata dos campos. Medida `base` ou `content`, legado sem prova, movimento ausente ou múltiplos candidatos ficam pendentes. Não há backfill, conversão inferida nem escrita de estoque pelo auditor. O novo índice por workspace, unidade, estado e dia limita a busca a 200 sessões e 500 movimentos; acima disso a prova fica pendente. A implantação e a ativação ainda dependem das verificações do ambiente de destino.

## Contagem pelo aplicativo (2026-10-09)

O módulo "Contagem de estoque" de `apps/coala-notas` usa rotas próprias, com contrato de segurança, e não a rota coringa de cadastro. Permissão própria da lista do aplicativo, `app.stockCount.perform`: poder contar no sistema web não libera a contagem no aplicativo, nem o contrário. `GET /api/stock/mobile-count` devolve as unidades do usuário e as contagens abertas por ele (consulta por dono + status, até 25). `POST /api/stock/mobile-count/start` monta os itens **no servidor** (lotes da unidade com saldo, até 1.500 lidos; mesmas exclusões, agrupamento e unidade de contagem do web) e cria a sessão em `stockAuditSessions` com `source: coala-notas-android`; se o operador já tem contagem aberta na unidade, devolve essa. `POST /api/stock/mobile-count/save` recebe, por lote, uma saída com **um** motivo (padrão `SAIDA_CONSUMO`; "Outros" exige descrição) e uma entrada (`ENTRADA_CORRECAO`); recusa lote fora da sessão, lote repetido e saldo final negativo; com `complete: false` grava o rascunho e, com `true`, chama `completeStockCountSession`, a mesma transação do web. A tarefa associada é sincronizada como no web. Cada item devolvido traz a foto (`imageUrl`, só `https`) e a instrução de contagem do cadastro do produto, lidas na hora, como a contagem web exibe a foto. O aplicativo guarda o que foi digitado em arquivo local a cada alteração e o reaplica ao reabrir a sessão; concluir exige conexão. Custo: uma leitura dos lotes da unidade por contagem iniciada, mais um `getAll` dos produtos distintos; não há polling. Lacunas: sem E2E, sem teste em aparelho; a sessão criada pelo aplicativo também aparece e pode ser continuada no web pelo mesmo usuário, o que não foi exercitado.

**Fotos, sair e cancelar (app 0.1.2, 2026-10-11).** Boa parte dos cadastros guarda a foto do insumo dentro do próprio documento, como data URI (em uma amostra de 40 produtos de produção: 29 embutidas, com média de ~92 mil caracteres e pico de ~340 mil; 4 em endereço `https`; 4 sem foto). A lista da contagem não carrega esse conteúdo: `mobileCountPhotoUrl` devolve o endereço público como está ou o caminho de `GET /api/stock/mobile-count/photo?productId=`, que entrega os bytes da foto embutida (tipos `png`, `jpeg`, `webp`, `gif`; mesma permissão e atestação da contagem; `Cache-Control: private, max-age=86400`). O aplicativo acrescenta o servidor e o login a esse caminho. Custo: 1 leitura de `products` por foto exibida, no máximo ~3 por etapa, e o aparelho guarda a imagem por um dia. Sair da contagem (seta de voltar) grava o rascunho no aparelho e, havendo internet e nenhum lote com erro, também no servidor (`save` com `complete: false`); o botão "Salvar e sair" deixou de existir. Não há envio em segundo plano: rascunho que ficou só no aparelho (sem internet) é enviado quando a pessoa reabre a contagem nele. Para um aparelho que ficou para trás não sobrescrever o que foi continuado em outro, o rascunho local guarda a hora da gravação e, ao reabrir, `chooseCountDrafts` (`apps/coala-notas/src/count-merge.ts`) compara com o `updatedAt` da sessão: vale o mais recente, o rascunho local vencido é descartado com aviso e, depois de qualquer envio bem-sucedido, o rascunho local é apagado. A comparação usa o relógio do aparelho contra o do servidor; relógio muito errado no celular pode inverter a escolha (lacuna aceita). "Cancelar", com confirmação, chama `POST /api/stock/mobile-count/cancel`: só quem iniciou, só enquanto `pending_review`, apaga a sessão em transação e marca a tarefa vinculada como cancelada — a mesma regra do `DELETE` do web. Nada foi aplicado ao estoque antes da conclusão, então não há o que estornar. Cancelar uma contagem que já não existe responde sucesso (`alreadyCancelled`). Observação fora deste trabalho: fotos embutidas tornam pesado qualquer carregamento de `products` (os 40 documentos da amostra somam ~2,9 MB) e aproximam documentos do limite de 1 MB do Firestore; migrar as fotos para o Storage é uma melhoria separada. Não executado em aparelho.

## Dados, permissão e impacto

| Local | Efeito observado |
| --- | --- |
| `stockAuditSessions` | Itens, responsável, unidade, status e ponteiro para tarefa. [Rota](../../../src/app/api/registry/%5B...path%5D/route.ts). |
| `lots`, `movementHistory` | Ajuste de saldo e movimentos na mesma transação de conclusão. [Finalização](../../../src/features/stock-count/lib/finalize.ts). |
| `tasks`, projeto/subprojeto de estoque | Tarefa sincronizada depois do estado da sessão. [Sincronização](../../../src/features/stock-count/lib/task-sync.ts). |

**Inferência de impacto:** a transação protege saldo, histórico e conclusão no banco principal, mas a sincronização da tarefa ocorre depois; falha nessa segunda etapa pode deixar a tarefa atrasada. Ajustar tipos de movimento ou validação de diferença exige conferir relatórios de estoque, reposição e auditoria que leem `movementHistory`.

## Verificação e limites

O [teste de fluxo de contagem](../../../tests/unit/stock-count-flow.test.ts) é referência inicial. Para mudanças, conferir dono da sessão, unidade restrita, lote movido, quantidade zero, divergências detalhadas, conclusão repetida e sincronização da tarefa. Este guia não valida criação nem cancelamento ponta a ponta.

## Criação e cancelamento rastreados

Na [API registry](../../../src/app/api/registry/[...path]/route.ts), POST `stock-audit` exige unidade, adesão `quantityContractVersion: 2` e `canAccessUnit`; deriva itens e medida no servidor, devolve a sessão efetivamente criada/retomada e sincroniza a tarefa. PATCH valida dono antes de salvar itens ou delegar conclusão à transação de finalização. DELETE chama `cancelStockCountSession`: verifica dono/workspace/unidade e status aberto na mesma transação que remove a sessão; concluídas/substituídas são preservadas. A sincronização da tarefa ocorre depois. Cancelamento nesse handler não executa movimento inverso nos lotes: não deve ser interpretado como estorno de contagem já aplicada. Criação/cancelamento e espelho da tarefa são etapas separadas; testes devem cobrir estado concluído, proprietário, falha de tarefa e repetição. A semântica de estorno desejada não é estabelecida pela existência do DELETE.

## Evidências da etapa 2

**Coala Go (2026-10-11, local).** O [cliente Kotlin](../../../apps/coala-one-android/README.md) usa os mesmos contratos móveis de contexto/início/save/cancelamento/foto, com rascunho cifrado por UID, preferência pelo rascunho mais recente e descarte de lotes desconhecidos. `save` parcial mantém o estado até confirmação do servidor; concluir/cancelar exige confirmação inline. Fotos passam pelo cliente autenticado. [Matriz mobile](../coala-go-parity.md) separa testes de regras/ViewModels/Compose e a homologação integrada/real pendente. O legado não foi alterado, e rascunhos Expo precisam ser salvos no servidor antes da instalação.

A [verificação por grupo](../flow-verification.md) aponta testes disponíveis e lacunas na main. Execuções do worktree de correções não certificam esta base; funções ou regras isoladas não certificam o percurso completo.


## Conversão de unidades — correção local de 14/12/2026

Implementada na branch `fix/contagem-conversao-unidades`, sem publicação. A
validação local abaixo não comprova disponibilidade no ambiente operacional nem
homologação em aparelho. Os trechos históricos anteriores sobre o contrato são
substituídos por esta seção para sessões novas.

`lots.quantity`, os saldos/justificativas persistidos em `StockAuditItem` v2 e
`movementHistory.quantityChange` continuam em **embalagens**. Cada item guarda
`measurement` imutável (versão, modo, unidade, fator e referências mínimas do
produto/base) calculado pelo servidor e `physicalLots` com todos os documentos e
seus saldos iniciais. `countingEvidence` preserva a medida informada. `displayUnit`
é a unidade da medição: qualquer consumidor que mostrar um saldo canônico junto
desse rótulo deve passar por `stockCountItemForDisplay`. O resumo da tarefa e os
DTOs móveis fazem essa adaptação; o painel de divergências soma embalagens.

Exibição = embalagens × fator; normalização = medida ÷ fator. Bag de 5 L/base mL:
8 bags = 40 L = 40.000 mL; saída de 5 L resulta em 1 bag e saldo de 7 bags; 2,5 L
resultam em 0,5 bag. Bag de 2 L usa fator 2. Caixa permanece agrupamento logístico.
Fator inválido, grandeza incompatível e entrada não finita falham explicitamente;
não há conversão implícita de litros para kg. Precisão canônica de nove casas,
com rejeição de quantidade positiva que seria arredondada para zero.

A web envia `quantityContractVersion: 2` na criação e no PATCH. O início recebe
somente a unidade e o reinício opcional, e usa a sessão devolvida pelo servidor.
O PATCH usa schema estrito distinto do DTO canônico: `{quantityContractVersion: 2,
measuredItems: [{lotId, counted: {finalValueInCountUnit, exits, entries}}], status?}`.
Cada justificativa medida contém `{id, reason, valueInCountUnit, notes?}`. `items`,
`finalQuantity` e demais campos canônicos do GET não são inputs válidos; copiar a
resposta de leitura ou seu array, mesmo com a versão2, é recusado sem escrita.
Editor principal e resumo do painel do colaborador constroem explicitamente esse
input na medida exibida. Fator/baseline/produto/unidade/conjunto físico permanecem
autoritativos na sessão, fora do input. O wire Kotlin já representa a **medida
exibida**, conforme DTO e cálculo anteriores; é preservado por adaptação no
servidor, sem exigir nova versão do cliente para uma conversão matemática extra.
DTO e rascunho Kotlin novos explicitam versão/editabilidade e conservam nove
casas. Rascunho sem versão pode ser reconciliado porque já usava essa medida;
versão explicitamente incompatível não substitui o servidor.

Sessão sem snapshot v2 permanece legível sem reinterpretar valores e não pode
ser editada/concluída. Reinício exige confirmação explícita, verifica dono/unidade
e cria uma sessão nova com estoque atual. A antiga mantém itens e evidência,
status `superseded` e referência bidirecional; sua tarefa é cancelada. Tela de revisão, DTO móvel e resumo de tarefa mantêm números legados com “unidade não comprovada”, sem repetir um rótulo L/Bag não demonstrado. A transação
impede dois reinícios ativos do mesmo registro. Nenhum reinício/cancelamento ou
ajuste de dados foi executado em ambiente real nesta etapa.

Escolha técnica **nova desta correção**: documentos indistinguíveis do mesmo
produto/lote/validade recebem cada ajuste proporcionalmente. A ordem dos IDs é
estável e o resíduo arredondado é distribuído nessa ordem. Acréscimo pondera o
saldo atual; redução pondera somente saldo livre e não pode consumir reservas.
Exemplo sem reservas: documentos de 3 e 5 bags, saída de 1 → 2,625 e 4,375;
entrada de 1 → 3,375 e 5,625. Custos por documento não são alterados nem
reinterpretados. Entradas justificadas precedem saídas, como no fluxo anterior;
o delta é aplicado ao saldo atual para preservar movimentos concorrentes.
Conclusão e movimentos são atômicos e idempotentes, e verificam a identidade de
cada lote. Cancelamento web e app compartilham transação que só remove sessão
aberta do dono e do seu escopo; concorre atomicamente com conclusão. Repetir
cancelamento já confirmado não gera movimento; concluídas/substituídas não são
apagadas. Custo do cancelamento: uma leitura de sessão e até uma exclusão por
tentativa, mais sincronização de tarefa após o commit. Não é uma nova política de custeio ou conciliação.

Orçamento de leitura por tentativa de início web: até 1.501 lotes filtrados por
unidade (sentinela; acima de 1.500 recusa), 1.500 produtos distintos, 1.500 bases
somente quando necessárias, 1 unidade e duas consultas do dono com limite 26:
até 4.554 documentos. App mantém sua consulta prévia de até 25 sessões e a leitura
existente de mídia dos produtos (até 1.500): teto 6.079, além dos metadados de
sincronização de tarefa. IDs de catálogo são deduplicados por chamada; não há
scan global, polling ou listener novo. Finalização lê sessão + até 1.500 IDs
físicos por tentativa e limita lote/movimento/sessão a 450 gravações atômicas;
excesso recusa sem escrita parcial. Retries transacionais repetem essas leituras.

16/12/2026, correção local do início: web e app compartilham a seleção de lotes
com saldo numérico finito positivo. Saldos históricos numéricos finitos iguais a
zero ou negativos continuam na consulta limitada por unidade, mas não pedem
cadastro de produto, não compõem itens nem o snapshot da sessão. Se não restar
lote contável, o início recusa sem criar sessão. Saldo em texto, NaN, infinito e
positivo acima do teto continuam inválidos; a contagem final continua não
negativa. Nenhum lote é alterado ao iniciar. O limite de 1.500 considera todos
os lotes consultados, inclusive os excluídos da contagem. A causa foi reproduzida
localmente com dados projetados; publicação e validação no destino permanecem
pendentes.

Testes locais dirigidos cobrem contrato e FakeFirestore transacional (saldos,
movimentos por documento, reservas, concorrência, reinício e adulteração), além
das regras/ViewModels JVM offline. Homologação web↔aparelho e publicação seguem
pendentes. Evidência privada por comando em
`.ai-work/development-technology/stock-count-unit-conversion-20261214`.

As respostas web de iniciar/cancelar usam mensagens públicas constantes por
operação e pelo código400/403/404/409 de `StockCountContractError`; preservam esses
status e orientam revisão da unidade/sessão. Erro não reconhecido recebe500 e
orientação para conferir o estado antes de repetir, sem message/cause/stack do
erro lançado. Envelope legado dessas duas respostas é preservado. O mapper não
altera autorização, quantidades, mutações ou as demais respostas legadas da API.
