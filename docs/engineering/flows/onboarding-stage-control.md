# Integração RH: controle de etapas

## A8.2 · Escopo da admissão interna

Cada ação conserva a autorização de formalização e confere a unidade e o workspace do processo antes de devolver dados ou iniciar efeitos. Exigir workspace explícito do processo, inclusive para administração. Registros com valor ausente, nulo, vazio ou divergente ficam indisponíveis. Conferir os legados e planejar eventual saneamento autorizado antes da publicação. Processo sem unidade, inclusive PJ, exige acesso a todas as unidades ou administração padrão. A mesma regra vale na criação. O CNPJ empregador não substitui a unidade. Não houve migração, alteração de perfis ou mudança nas rotas públicas.

A listagem consulta unidades autorizadas em grupos de até duas nos oito estados ativos e até 20 nos demais. O servidor confere cada processo antes de serializar, combina as páginas em ordem decrescente de data ISO e ID e aceita apenas cursores visíveis na lista solicitada. Antes de publicar, confirmar os dois índices de listagem de coala-rh em estado pronto. Ambos usam workspaceId, status, createdAt e ID. O índice de perfis restritos inclui unitId após workspaceId. A criação PJ requer também um índice por workspaceId, providerCnpj e status. O emulador não comprova disponibilidade dos índices. O dimensionamento reserva cinco componentes por alternativa e no máximo 20 alternativas por consulta, conforme os [limites do Firestore](https://firebase.google.com/docs/firestore/query-data/queries#query_limitations).

Na primeira carga, cada grupo de ativos lê até 121 documentos, cada grupo de concluídos e cancelados até 41 por lista. Uma página adicional lê até 41 por grupo mais um cursor. O Firestore exclui registros de outros workspaces antes do limite de cada grupo. Por exemplo, uma aba com duas unidades, uma abertura por hora durante oito horas por dia e 30 dias, sem recargas nem descartes, pode ler 48.720 documentos por mês. Com três ou quatro unidades, o segundo grupo de ativos eleva a estimativa para 77.760. O perfil sem unidades permitidas não consulta a lista. Não há polling novo.

**Base conferida:** main `70aaab65`; leitura estática, sem executar a cadeia integrada.

## Entrada e sequência

A [interface de integração](../../../src/components/hr/recruitment/recruitment-onboarding-view.tsx), montada pelo [shell](../../../src/components/hr/recruitment/recruitment-shell.tsx), envia ações para [PATCH /api/hr/onboarding/[id]](../../../src/app/api/hr/onboarding/[id]/route.ts). O handler usa autenticação/permissões e estado de `onboardingProcesses` no banco RH; verificar `onboarding.manage` e a permissão específica de revisão documental conforme a ação.

No ramo `advance_stage`, o destino é convertido para string e tipado como `OnboardingStageId`; a guarda rejeita destino vazio, mas não valida uma lista de valores reconhecidos em runtime. Guardas de saída: revisão documental deve passar pelo contador; contador exige aprovação; preparação/assinatura exige documentos concluídos; formalização exige configurações; saída da integração exige alertas resolvidos. Não há regra geral de adjacência. A [decisão aprovada](../business-rules.md) permite saltos e retrocessos, mas exige destino reconhecido: essa última garantia permanece pendente nesta base.

## Persistência e efeitos

A rota calcula `update`, grava o processo e audita em etapas separadas. Não contém `commitOnboardingUpdate`, comparação de versão, `auditOutbox` nem ação `retry_audit` da correção local anterior. Concorrência e falha entre escrita RH e auditoria no principal precisam de reprodução; não presumir commit único entre bancos.

[Primeiro acesso](../../../src/lib/first-access-links.ts) e [ativação](onboarding-activation.md) também produzem efeitos em Auth, banco principal, RH e e-mail. A opção `persistOnboarding: false` não pertence a esta base. A criação de link pode ocorrer antes de outras validações/efeitos do handler; conferir a ordem do ramo afetado antes de retentar.

## Dependências e verificação

Consultar [contador](onboarding-accountant.md), [assinaturas](onboarding-signatures.md), [ASO](onboarding-aso.md), [PJ](onboarding-pj-workflow.md) e [ativação](onboarding-activation.md). Testes disponíveis em [hr-onboarding](../../../tests/unit/hr-onboarding). Os testes de 162 combinações e auditoria recuperável do worktree anterior não estão incorporados. Para uma mudança, conferir destino inválido, guardas de saída, duas atualizações simultâneas e falha de auditoria, sem tratar teste unitário como execução de provedores reais.
