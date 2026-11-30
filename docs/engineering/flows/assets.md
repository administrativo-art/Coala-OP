# Patrimônio: cadastro, movimentação e histórico

24/11/2026: termo de posse v2 inclui cláusula condicional para aparelho empresarial com Coala Go; a emissão não ativa gestão remota nem acompanhamento. O renderer pagina descrições e acessórios extensos, preservando a área das assinaturas.

**Base conferida:** incremento local `asset-lifecycle-2026-10-30`, sobre `413d2f49`. Rastreamento estático; sem homologação integrada nem migração em banco real.

## Nota fiscal recebida por Cobranças — 03/11/2026

Um anexo de NF patrimonial confirmado em Cobranças pode referenciar um ou mais ativos pelo ID imutável. `inboxInvoiceRefs` no ativo guarda somente IDs de mensagem/arquivo, hash, versão e hora; não duplica bytes nem substitui `documentUrl` de NF manual. A rota privada `/api/assets/[assetId]/inbox-invoices/[messageId]/[fileId]` exige `assets.view` e confere ativo, mensagem, workspace e destino recíproco antes de ler o Storage. O QR público não expõe esta referência ou o arquivo. Uma falha de projeção entre bancos pode ser reparada repetindo a mesma decisão em Cobranças; o leitor falha fechado até as duas referências existirem. Nenhuma inferência de patrimônio por nome/fornecedor/IA é aceita.

## Entrada, sequência e dados

A [página principal](../../../src/app/dashboard/assets/page.tsx) e a [entrada financeira](../../../src/app/dashboard/financial/assets/page.tsx) montam [AssetManagement](../../../src/components/asset-management.tsx). O [AssetsProvider](../../../src/components/assets-provider.tsx) consulta APIs e listeners de `assets`/`assetCategories`. A [listagem](../../../src/app/api/assets/route.ts) exige `assets.view`, filtra `workspaceId`, limita a consulta a 500 registros e projeta ativos legados no modelo normalizado.

O POST da mesma rota exige `assets.create`, nome e unidade. Cadastro manual exige placa; origem de compra admite `PEND-…`. Todo ativo novo nasce com proprietário, regime e posse da empresa e localização na unidade informada. A escrita do ativo, a conferência de duplicidade da placa e o evento de criação ficam na mesma transação. Não há chave de idempotência HTTP neste incremento.

A [rota individual](../../../src/app/api/assets/[assetId]/route.ts) mantém consulta, edição cadastral, status e etiqueta sob `secureRoute`; os ramos legados `transfer` e `retirada` foram bloqueados. Em ativo com `sourceType: purchase_receipt`, o PATCH genérico rejeita mudanças nos campos de aquisição vinculados ao recebimento. Mudança direta de responsável também é rejeitada.

Localização e posse são operações distintas. O POST da [rota de movimentações](../../../src/app/api/assets/[assetId]/movements/route.ts) registra `MOVIMENTACAO` e altera somente `currentLocation`; o POST de [transferência de posse](../../../src/app/api/assets/[assetId]/custody-transfers/route.ts) registra o processo em `assetCustodyTransfers`, o evento `TRANSFERENCIA_POSSE` e altera somente `custody`. Ambos exigem `assets.transfer`, escopo de workspace, `expectedVersion` e transação. O usuário autenticado fica em `actor`; pessoa cadastrada, colaborador destinatário e unidade são validados no servidor e têm o nome reconstruído do cadastro. Somente `third_party` preserva texto livre em `performedBy` ou posse. O histórico é limitado a 200 eventos.

Para destinatário colaborador, `generateTerm` cria o processo com estado `term_generation_pending`. O POST seguro da [rota do termo](../../../src/app/api/assets/[assetId]/custody-transfers/[transferId]/term/route.ts) exige `assets.transfer` e escopo do workspace; gera o PDF timbrado, reserva protocolo idempotente `PAT`, registra `generatedDocuments`, envia colaborador e signatário institucional à Autentique e permite reconciliação. IDs de documento, solicitação e protocolo são estáveis para a transferência. Ausência de CNPJ, e-mail ou signatário institucional e falha externa deixam `term_generation_failed`, acompanhamento pendente e tarefa idempotente; a posse já registrada não é revertida.

O renderer [`custody-term-pdf.ts`](../../../src/features/assets/custody-term-pdf.ts) recebe uma allowlist estrita. O termo identifica código, descrição comercial e etiqueta patrimonial, mas não recebe IMEI, telefone ou segredos; texto livre com esses marcadores é omitido. Desde a versão 2 (02/11/2026), o termo traz sempre a cláusula de aparelho gerenciado (`ASSET_CUSTODY_TERM_MANAGED_DEVICE_CLAUSE`): quando o bem for celular, tablet ou outro aparelho com o Coala Go, informa a gestão de dispositivos, o bloqueio/apagamento remoto, a orientação de não guardar conteúdo pessoal e remete ao Termo LGPD; a cláusula não depende da categoria, que é texto livre. O modelo `system-asset-custody-term` está em `SYSTEM_DOCUMENT_TEMPLATES` como contextual, timbrado, assinatura independente e retenção `employment_plus_5y`. Depois de `document.finished`, o webhook contratado da Autentique arquiva o PDF assinado como `ASSET_CUSTODY_TERM` em **Documentos do colaborador → Uniformes e EPIs → Entregas**, publica automaticamente ao titular e projeta `signed` em `assetCustodyTransfers`. Recusa, expiração e falha de arquivo permanecem recuperáveis. No primeiro evento escrito para um ativo legado, a projeção normalizada é materializada e um evento `MIGRACAO_BASE` explicita que datas históricas não foram inferidas.

## Auditoria, manutenção e Tarefas

O POST seguro de [auditorias](../../../src/app/api/assets/[assetId]/audits/route.ts) usa `assets.edit` e grava `assetAudits` já fechada, com auditor autenticado, data, condição, estado operacional, descrição e de 1 a 10 fotos. A foto passa por [upload dedicado](../../../src/app/api/assets/[assetId]/audits/upload/route.ts), em prefixo de workspace e patrimônio; antes da auditoria o servidor confirma existência no Storage, metadados, MIME, tamanho e SHA-256 lendo o objeto. Cada upload ganha registro `assetAuditUploads`, vence após quinze minutos e é consumido por um único `auditId`; retry idempotente da mesma auditoria é aceito, reutilização por outra é rejeitada. Se marcada corretiva, cria na mesma transação uma ocorrência determinística ligada à auditoria; tarefa e ordem são efeitos recuperáveis posteriores e não desfazem a auditoria. Responsáveis cadastrados são resolvidos no servidor; terceiro permanece texto livre e a tarefa fica explicitamente atribuída ao operador para acompanhamento do responsável externo.

Planos em `assetMaintenancePlans` são explícitos por ativo e guardam cadência (`days`, `months` ou data anual `calendar`), intervalo, `nextDueDate`, `leadDays`, a data derivada `materializeOn`, responsável e snapshots de checklist/fornecedor. A [função diária](../../../functions/src/asset-maintenance-jobs.ts), às 05:15 em `America/Belem`, chama o [job protegido](../../../src/app/api/jobs/assets/maintenance-materialize/route.ts) com `ASSET_MAINTENANCE_JOB_SECRET`. Primeiro o job reconcilia no máximo 100 ocorrências preventivas, corretivas ou manuais com `provisioningStatus` pendente/falho e `nextProvisionAttemptAt` vencido, garantindo tarefa e ordem por IDs idempotentes inclusive após crash. Falha recebe backoff exponencial de cinco minutos a 24 horas; a consulta ordenada impede uma falha persistente de monopolizar o lote e devolve cursor diagnóstico limitado. Retry de auditoria já existente também tenta provisionar novamente sua corretiva. Depois o job lê no máximo 100 planos ativos cuja antecedência venceu (`materializeOn <= hoje`) e cria `assetMaintenanceOccurrences` preventivas com ID `plan + vencimento`; na mesma transação marca a competência como materializada e remove `materializeOn` até a conclusão, impedindo que os mesmos 100 planos bloqueiem o restante da fila. Se o plano mudar durante a transação e nenhuma ocorrência existir, o item é contado como ignorado sem acesso não seguro. Retries são idempotentes. O segredo precisa existir no Secret Manager e no App Hosting antes do deploy coordenado de Functions e backend. Auditoria cria corretiva e a rota manual cria ocorrência `manual`. Estados usados: `scheduled`, `open`, `completed` e `cancelled`; versão esperada protege a conclusão. A ocorrência é a fonte da verdade; a conclusão de uma tarefa é independente. Concluir a ocorrência recalcula `nextDueDate` e `materializeOn` a partir da data do serviço. Baixar o ativo com `assets.retire` desativa até 100 planos, cancela até 200 ocorrências futuras e registra `MANUTENCAO_DESATIVADA`.

O [POST de manutenção manual](../../../src/app/api/assets/[assetId]/maintenance-occurrences/route.ts) exige `assets.edit` e workspace do ativo. **Agendar manutenção** aceita o contrato anterior, com `mode: "scheduled"` opcional, e provisiona tarefa e ordem. **Registrar manutenção realizada** envia `mode: "completed"`, `performedOn` em `YYYY-MM-DD`, descrição, responsável, chave idempotente e até 30 peças opcionais de até 200 caracteres. A data civil deve ser hoje ou anterior em `America/Belem`. O registro nasce concluído, com `completedAt` definido pelo servidor e sem vencimento, tarefa ou ordem. O responsável cadastrado é resolvido no servidor e tem identificador imutável. Ator da criação e conclusão usam `main.users`. Uma transação protege a chave de repetições concorrentes e o servidor rejeita a reutilização com dados diferentes. A primeira criação agendada provisiona os artefatos. A fila existente retoma falhas e interrupções.

O [POST de conclusão da ocorrência](../../../src/app/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/route.ts) exige a versão esperada e permite fechar apenas ocorrências abertas ou agendadas. O contrato atual recebe `performedOn`, resultado e peças opcionais. Guarda a data do serviço em `performedOn` e o instante do lançamento em `completedAt`. Chamadas antigas com `completedAt` datetime continuam aceitas com a semântica original. Registrar uma realização independente e concluir uma ocorrência específica são ações distintas, com vínculo escolhido pelo operador no segundo caso.

As ocorrências agendadas, preventivas e corretivas geram uma única tarefa determinística no projeto **Patrimônio → Manutenção** e preserva o `taskId`; falhas de provisionamento ficam disponíveis para nova tentativa pelo job. Também gera uma ordem timbrada contextual, sem Autentique, registrada em `generatedDocuments`, na ocorrência e em `assetMovements`. O renderer recebe somente código/nome/marca/modelo, descrição, checklist, fornecedor e componentes; omite marcadores de IMEI, telefone e segredos e deixa linhas para componentes acrescentados à mão. O catálogo oficial registra `system-asset-maintenance-order`, retenção `asset_lifecycle_plus_5y`, assinatura `none` e protocolo `MNT`.

Consultas operacionais são limitadas e os índices compostos estão em `firestore.indexes.json`: planos por workspace/estado ativo/`materializeOn`, ocorrências por ativo/status e reconciliação por workspace/tipo/provisionamento. Custo máximo recorrente do job inclui duas consultas diárias; sem pendências, cerca de 60 leituras mínimas/mês. No teto, pode ler até 3.000 planos e 3.000 ocorrências pendentes por mês. Cada nova ocorrência acrescenta aproximadamente 10–20 operações Firestore, um PDF no Storage e nenhuma chamada à Autentique. A estimativa não inclui aberturas humanas das telas nem retenção de arquivos. Os dois limites de 100 impõem acompanhamento operacional do backlog antes do rollout.

As listagens usam cursor composto por data e ID do documento. O histórico consolidado mantém um cursor independente por coleção e avança cada fonte pelos dados brutos consumidos, inclusive os filhos ocultos, e preserva eventos ainda pendentes. Uma página pode não trazer cartões e ainda ter cursor de continuação. A data de criação da ocorrência continua sendo a chave de ordenação, mesmo quando o serviço foi realizado antes do lançamento. O filtro **Posse e local** agrega transferências de custódia e movimentações físicas. Aquisições de `purchase_receipt` só são aceitas e exibidas quando pedido, recebimento, item e item original pertencem ao mesmo workspace e formam o encadeamento persistido.

## Interface do ciclo patrimonial

O detalhe em [`AssetManagement`](../../../src/components/asset-management.tsx) evita repetir no cabeçalho o nome, a unidade e o status já presentes na lateral e remove o fechamento por X porque o rodapé já oferece cancelamento com proteção contra descarte. No topo permanece somente a navegação horizontal conectada por círculos numerados. A etapa ativa é preenchida com o acento modal, os títulos quebram em vez de truncar e, em telas estreitas, as cinco etapas têm rolagem horizontal. **Salvar alterações** fica no rodapé ao lado de **Avançar** e, na última etapa, a ação final de avanço assume o salvamento. Conteúdo e rodapé permanecem independentes. As opções `connected`, `showTopSummary`, `showCloseButton` e `footerActions` do [`WizardModal`](../../../src/components/patterns/wizard-modal.tsx) são opt-in e não mudam os demais assistentes. A ordem é **Identificação**, **Auditoria e manutenção**, **Localização e posse**, **Aquisição** e **Histórico geral**. A etapa de identificação concentra apenas cadastro e os resumos normalizados de proprietário, regime e posse; compra e garantia ficam em Aquisição.

Na etapa **Auditoria e manutenção**, **Iniciar auditoria** abre um diálogo próprio para condição, operação, descrição e fotos, com opção de abrir corretiva. **Nova manutenção** oferece **Agendar manutenção** e **Registrar manutenção realizada**. No agendamento, **Corretiva avulsa** usa **Concluir até** como data-limite e abre a ocorrência e a tarefa ao salvar. **Plano preventivo** mantém a periodicidade em meses, primeira execução e checklist. O registro avulso pede a data civil da realização e o serviço executado. Assistência em branco atribui o serviço ao operador. Peças substituídas são opcionais, uma por linha, com quantidades e repetições preservadas.

**Registrar realização**, na lista de ocorrências abertas ou agendadas, usa o mesmo formulário com o responsável da ocorrência em leitura e preserva o vínculo. O diálogo impede novos envios durante o processamento. Cada abertura de **Nova manutenção** inicia uma intenção com chave própria, reutilizada em novas tentativas no mesmo diálogo. Após salvar uma ocorrência, a ficha atualiza as ocorrências e o histórico, além dos planos quando a realização é preventiva. Os diálogos fecham sem fechar a ficha do patrimônio. Salvar a ficha sem alteração cadastral apenas a fecha.

No **Histórico geral**, cada raiz de manutenção aparece em um cartão com situação, data do serviço ou prazo, descrição do serviço, responsável e peças informadas. **Abrir ordem** usa o download autenticado do documento vinculado. **Ver detalhes** mostra a data de registro e o autor disponível. A linha do tempo ordena pela data de registro. O botão de continuação permanece disponível quando uma página traz apenas eventos que já estão agrupados em seus cartões.

Transferência de posse e movimentação são ações visivelmente distintas: o operador autenticado é implícito, o executor físico pode ser pessoa cadastrada ou terceiro, e o termo Autentique é habilitado somente quando o destinatário é colaborador cadastrado. A mesma etapa lista a trilha paginada dos termos por transferência, com ator, origem/destino, estado de geração, assinatura e arquivamento no perfil. O download do PDF usa uma rota autenticada própria, valida `assets.viewHistory`, workspace, vínculo entre transferência, documento gerado e patrimônio e nunca expõe o caminho do Storage. Aquisição vinculada a `purchase_receipt` permanece somente leitura.

O backend expõe GETs seguros e paginados (máximo 100) para auditorias, planos, ocorrências e transferências de posse, além dos downloads privados da ordem MNT e do termo de posse. A projeção de transferências usa allowlist e não retorna identificadores do provedor nem caminhos do Storage. A UI consome essas listas em páginas de 20, trata carregamento, falha e vazio e oferece continuação por cursor. O histórico consolidado reúne movimentos, transferências de posse, auditorias, manutenções e documentos, aceita filtro de tipo e cursor e exporta CSV/PDF no servidor (máximo de 500 registros consultados por fonte e 500 linhas visíveis). Na visão geral, a ocorrência reúne o movimento `MANUTENCAO_ORDEM` com `source.type: "maintenance"` e `source.id` da ocorrência, além da ordem com `sourceMaintenanceOccurrenceId` e a referência recíproca `orderDocumentId`. A consolidação requer o mesmo ativo e workspace. A ordem fica acessível pelo download autenticado. Movimentos, auditorias e documentos independentes ou órfãos permanecem como eventos, inclusive quando têm descrição ou data iguais. Filtros que excluem ocorrências preservam os filhos como registros próprios. A exportação consolida apenas raízes no recorte consultado.

O perfil do colaborador dispõe de uma API limitada a 100 equipamentos, derivada exclusivamente da posse atual (`custody`), acessível pelo próprio titular ou por RH/Patrimônio autorizados. A seção **Equipamentos sob responsabilidade** trata carregamento, erro, vazio e truncamento e liga os itens à busca do módulo de Patrimônio. A resposta e a interface usam allowlist e não incluem número de série, IMEI ou telefone. A etapa de Aquisição exige simultaneamente `assets.view` e `stock.purchasing.view`, consulta pedido, recebimento e item canônicos em até três leituras, sempre `readOnly`, sem depender apenas do snapshot do ativo. Custos por abertura: listas de auditorias, planos, ocorrências e termos usam até 21 leituras cada na página padrão de 20; perfil até 101; aquisição até 3; histórico paginado até cinco consultas de `limit + 1`, até `2 × limit` leituras pontuais de raízes para confirmar filhos e até `limit` leituras pontuais de ordens dos cartões visíveis. As leituras por ID são deduplicadas no pedido e executadas em lotes de até 100. O pior caso é 165 leituras na página de 20 e 805 no limite 100, além da autorização do ativo. A exportação consulta até 2.500 registros e até 500 ordens pontuais. O download de termo usa até duas leituras documentais e uma leitura do objeto no Storage. Cada auditoria acrescenta uma leitura completa por foto no Storage para confirmar o hash, limitada a dez objetos de 5 MB.

## Fronteiras de acesso

A [consulta por placa](../../../src/app/patrimonio/[code]/page.tsx) busca o bem e o histórico pelo Admin SDK e renderiza dados no servidor **sem exigir login nessa página**. Isso diverge da [regra aprovada](../business-rules.md). As rotas `assets/access` e `assets/by-code` e o retorno de login específico do QR não existem nesta base.

As [regras Firestore](../../../firestore.rules) devem ser conferidas para cada coleção: esta base não contém a concessão `assetAccessGrants` descrita na correção local anterior. Não inferir que esconder um botão impeça leitura direta. A consulta de bens em todas as unidades é uma decisão aprovada; ela não elimina o isolamento de workspace desejado.

O [upload geral](../../../src/app/api/assets/upload/route.ts) exige permissão de criação/edição e compara o bem com `context.workspace_id`; auditoria não o reutiliza e usa a rota dedicada descrita acima. Storage e vínculo ainda não formam uma transação: foto enviada e nunca confirmada pela auditoria pode ficar órfã e exige política posterior de limpeza. [Categorias](../../../src/app/api/assets/categories/route.ts) e [etiquetas](../../../src/app/api/assets/barcode-labels/route.ts) têm permissões próprias. Etiquetas controlam faixa e intervalos produzidos em transações, o que não garante unicidade concorrente do cadastro.

## Dependências e verificações

[Compras](purchasing-order-receipt.md) pode criar bens, movimentos e vínculo com pedido/recebimento/item. Revisar a quantidade acumulada de entregas parciais, concorrência e descarte de arquivos antes de mudar esse contrato. Principais coleções: `assets`, `assetMovements`, `assetCustodyTransfers`, `assetCategories`, `assetSettings`, `purchase_receipts` e Storage.

Referências disponíveis: [testes do ciclo de vida](../../../tests/unit/assets/lifecycle.test.ts), [contratos das rotas](../../../tests/unit/assets/lifecycle-routes.test.ts), [catálogo, renderer e integração do termo](../../../tests/unit/assets/custody-term.test.ts), [testes de regras](../../../tests/security/firestore.rules.test.mjs) e [regras gerais](../../../tests/security/rules.test.mjs). Casos ainda necessários: emulador Firestore para conflitos concorrentes, homologação real do Autentique/Storage, falha entre criação no provedor e persistência do ID, repetição HTTP, entrega parcial, retenção de upload e paginação por cursor. Ver [limites da integração documental](../main-map-integration.md).

A revisão de 27/11/2026 acrescenta fontes pessoais exatas para criador, concluidor e responsável usuário, conforme o [mapa de pessoas](../document-person-traceability.md), sem inferir legados sem namespace. O [E2E de manutenção](../../../tests/e2e/assets/maintenance.spec.ts) usa somente o app local e emuladores demo, com registro avulso concluído, peças, conclusão de ocorrência existente, autoria preservada e consulta pessoal por ID; o comando dirigido é `npm run test:e2e -- --asset-maintenance`.

Ao atualizar o mesmo patrimônio após registrar a realização, a ficha conserva a etapa escolhida. Abrir outro patrimônio ou reabrir a ficha reinicia em Identificação.


No **Histórico geral**, os filtros **Todos** e **Manutenção** mostram as próximas
preventivas acima da linha do tempo de eventos. Os cartões usam os planos ativos
já disponíveis na lista paginada do patrimônio, com data da próxima execução e
identidade própria do plano. Datas vencidas continuam visíveis enquanto o
plano está ativo. O filtro **Posse e local** e as exportações de
histórico continuam exibindo os registros pertinentes a cada recorte.

Os cartões do Histórico geral usam o mesmo padrão para todos os eventos, com
título, data, descrição e detalhes recolhíveis. Ordens de manutenção mantêm o
download autenticado. A mudança é de apresentação e mantém os vínculos e a
paginação dos registros.

Em **Todos** e **Manutenção**, cada clique em **Atualizar** recarrega a primeira
página de planos, com até 21 leituras adicionais de planos, além da autorização
da rota. Como hipótese de frequência, 3 usuários × 6 cliques por dia × 22 dias
úteis totalizam 396 cliques por mês e até 8.316 leituras de planos, mais as
leituras de escopo e autenticação. A recarga ocorre por ação do usuário, sem
polling. A estimativa é um limite teórico, sem medição de uso.

### Movimentações de posse e local — 30/11/2026

O recorte `kind=lifecycle` (**Posse e local**, inclusive **Tudo** na etapa
Local e posse) combina somente `assetMovements` de tipo `MOVIMENTACAO` e a fonte
canônica `assetCustodyTransfers`. `kind=movement` (**Local**) usa o mesmo filtro
por tipo no Firestore; `kind=custody` (**Posse**) mantém a fonte de transferências.
O espelho `TRANSFERENCIA_POSSE` não é repetido no recorte combinado. Edições,
cadastro, manutenção e outros eventos continuam preservados em **Todos**; tipos
legados `TRANSFERENCIA`/`RETIRADA` não são reinterpretados sem comprovação de seu
contrato. Nenhum registro persistido foi alterado ou excluído.

A seleção ocorre antes do limite/cursor no servidor, no mesmo leitor usado por
JSON, CSV e PDF. Requer o índice `assetMovements(assetId, type, occurredAt desc)`
de `firestore.indexes.json` antes de publicar o leitor. As permissões e a
verificação de workspace existentes permanecem aplicáveis.

Preflight de custo: com página de 30, até 31 documentos por fonte × 2 fontes =
62 documentos por ação de consulta combinada, além de autenticação/escopo. Na
hipótese de 3 usuários × 6 consultas/hora × 8 h/dia × 22 dias = 3.168 consultas,
o teto é 196.416 documentos/mês. Exportação limita cada fonte a 500 e o resultado
a 500 eventos. Sem polling, novos listeners ou escritas; o filtro reduz os
movimentos lidos e não aumenta o limite existente.

O E2E de manutenção cobre mais de uma página de edições anteriores aos movimentos,
paginação combinada sem repetir posse, filtros Local/Posse e exportação CSV.

### Linha do tempo detalhada e retificações — 30/11/2026

Implementação local autorizada pelo programador em **pode ajustar tudo**. O
[plano](../../planos/plano-linha-tempo-patrimonio.md) registra contrato e limites.
Os cartões projetam uma allowlist de origem/destino, ator, executor, data efetiva
e data do registro. Movimentos novos guardam também `createdAt`; movimentos
anteriores sem esse campo mostram data de lançamento não informada. Timestamps
novos recebidos com offset são normalizados para ISO UTC. Sem backfill.

A ordem original permanece: `occurredAt` em Local, `createdAt` nas outras fontes.
Os grupos por dia e o período seguem essa data do histórico, em `America/Belem`;
na posse, a data efetiva pode diferir da data do grupo. A interface explica a
diferença e identifica lançamentos retroativos. Permanência só é apresentada com
datas ordenadas e referência de evento real; origem sintética `legacy:` ou
marcação `legacyImported` não comprova duração. O resumo atual usa somente o
estado persistido, com início desconhecido explicitamente identificado.

`from`/`to` são datas civis inclusivas, convertidas para limites UTC da operação
e aplicadas ao campo de ordenação de cada fonte no Firestore. `q` usa todos os
termos normalizados, sem acentos, contra rótulos originais de pessoa/local/texto.
Não pesquisa o conteúdo de retificações nem varre tudo automaticamente: cada
ação lê um lote limitado e avança também pelas linhas sem resultado. A interface
informa quando há mais registros para consultar. Cursor v2 vincula workspace,
ativo, tipo e filtros; não se reaproveita em outro recorte. Respostas antigas de
histórico não podem substituir resultados ou erros do filtro atual.

JSON, CSV e PDF usam o mesmo leitor e predicado. Exportações recusam truncamento
de fontes ou do resultado e pedem um período menor, em vez de anunciar completude
indevida. CSV protege células contra fórmulas e inclui percurso, datas e autoria;
PDF quebra textos longos e pagina. Ambos incluem as três últimas retificações
por registro, com aviso explícito quando houver anteriores, consultáveis na
interface paginada. Não são documentos persistidos nem novos modelos oficiais.

A [API de retificações](../../../src/app/api/assets/[assetId]/history/corrections/route.ts)
GET exige `assets.view` + `assets.viewHistory`; POST exige também `assets.edit`.
Revalida ativo e original por workspace e vínculo exatos. Só aceita correção
narrativa, motivo e chave idempotente; identidade e horário vêm do servidor.
Na mesma transação lê ativo, original e chave determinística e cria um documento
imutável em `assetHistoryCorrections`. Retry igual reutiliza o ID; conteúdo
diferente para a mesma chave retorna conflito. Não modifica original, estado
atual, versão de ciclo de vida, termo, assinatura ou PDF. Mudança de estado segue
as ações próprias de movimentação/transferência.

`assetHistoryCorrections.actor.userId` tem namespace `main.users` e fonte pessoal
`asset-history-correction-actors`, papel ator, retenção da origem, escopo exato e
permissões de histórico. Não copia titularidade do original. Regras negam leitura
e escrita diretas inclusive para administradores. O índice composto cobre alvo/workspace/
ativo/data; a consulta pessoal usa o índice automático de campo simples em
`actor.userId`, confirmado `READY` em produção. Não declara composto redundante
com `__name__`, rejeitado pela API do Firestore como desnecessário. O leitor dinâmico do original tem uma allowlist
fechada e hash de função revisado em `person-source-classification.json`; não é
um produtor dinâmico nem autorização para novas coleções.

Retificações são carregadas por alvo em consultas de até quatro documentos
(três exibidos e cursor); GET de anteriores limita a vinte mais um. Custo máximo
adicional por página de trinta eventos: 120 leituras de documentos, além da
cobrança mínima de uma leitura por consulta vazia e do escopo. Pior caso total
do histórico padrão: até 365 documentos por ação antes de autenticação/escopo;
3 usuários × 6 consultas/h × 8 h/dia × 22 dias = 1.156.320 documentos/mês teóricos.
Exportação: até 2.505 documentos de fontes, 500 ordens e 2.000 retificações, sob
demanda. Uma retificação faz até três leituras transacionais e uma escrita,
além da autenticação e eventuais retries do SDK. Sem polling ou novos listeners.

O modal tem uma única rolagem de conteúdo, reiniciada ao trocar de etapa; o
cabeçalho do histórico permanece visível no desktop. No celular, filtros podem
rolar para não ocupar toda a área útil. A última etapa oferece **Fechar** quando
não há alterações; alterações pendentes mantêm **Salvar alterações** e a proteção
de descarte. Não houve nova permissão nem ajuste de perfis. O rollout de código, regras e índices foi autorizado em30/11/2026; a execução,
os SHAs e a conferência operacional ficam no registro de entrega do chamado.

A conferência local de 30/11/2026 aprovou o E2E funcional, o teste dirigido de
regras e o E2E visual em três larguras. O teste visual aguarda a compilação inicial
de `next dev` pela resposta da consulta, sem aumentar a tolerância das asserções
de interface. Filtros recolhem após aplicação; apenas título/ações e seleção de
tipo ficam fixos no desktop. O resumo usa duas colunas também no celular.
Enquanto há requisições pendentes, a contagem informa carregamento. O PDF foi
renderizado e inspecionado em duas páginas com textos longos. Isso não substitui
homologação real, consulta live da fonte pessoal nem aplicação dos índices/regras.
