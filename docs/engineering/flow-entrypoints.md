# Entradas de interface e chamadas candidatas por fluxo

Índice gerado de `flow-matrix.csv` e das importações locais alcançáveis a partir das páginas ativas. Ajuda a escolher onde investigar; uma string `/api/` encontrada no código **não prova** que a chamada ocorre nem que seja a única entrada do fluxo. Chamadas montadas dinamicamente, jobs, webhooks e importações além de cinco níveis podem não aparecer. Coleções e permissões abaixo são apenas literais encontrados nos arquivos percorridos; podem pertencer a outro ramo, faltar chamadas indiretas e não comprovam autorização efetiva. Confirme cada candidato na interface, na rota, no serviço e nos testes antes de marcar um grupo como traçado.

Grupos com página ativa: **60**. Atualize com `python3 scripts/generate-flow-entrypoints.py` e confira com `--check`.

## `assets`

Páginas: [`src/app/dashboard/assets/page.tsx`](../../src/app/dashboard/assets/page.tsx).

Arquivos locais percorridos: 38.

Chamadas candidatas encontradas:

- `/api/assets` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/route.ts`](../../src/app/api/assets/route.ts)
- `/api/assets/` — interface [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx); rota candidata [`src/app/api/assets/[assetId]/route.ts`](../../src/app/api/assets/%5BassetId%5D/route.ts)
- `/api/assets/categories` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/categories/route.ts`](../../src/app/api/assets/categories/route.ts)
- `/api/assets/upload` — interface [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx); rota candidata [`src/app/api/assets/upload/route.ts`](../../src/app/api/assets/upload/route.ts)
- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `assetCategories` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `assets` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `assets.create` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.edit` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.printLabels` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.transfer` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.view` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.viewHistory` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)

## `card-statements`

Páginas: [`src/app/dashboard/financial/reconciliation/card-statements/page.tsx`](../../src/app/dashboard/financial/reconciliation/card-statements/page.tsx).

Arquivos locais percorridos: 27.

Chamadas candidatas encontradas:

- `/api/financial/card-statements/` — interface [`src/features/financial/pages/card-statements-page.tsx`](../../src/features/financial/pages/card-statements-page.tsx)
- `/api/financial/card-statements/import` — interface [`src/features/financial/pages/card-statements-page.tsx`](../../src/features/financial/pages/card-statements-page.tsx); rota candidata [`src/app/api/financial/card-statements/import/route.ts`](../../src/app/api/financial/card-statements/import/route.ts)
- `/api/financial/card-statements/import-preview` — interface [`src/features/financial/pages/card-statements-page.tsx`](../../src/features/financial/pages/card-statements-page.tsx); rota candidata [`src/app/api/financial/card-statements/import-preview/route.ts`](../../src/app/api/financial/card-statements/import-preview/route.ts)
- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.audits.view` — [`src/features/financial/pages/card-statements-page.tsx`](../../src/features/financial/pages/card-statements-page.tsx)
- `financial.cardStatements` — [`src/features/financial/pages/card-statements-page.tsx`](../../src/features/financial/pages/card-statements-page.tsx)
- `financial.settings.view` — [`src/features/financial/pages/card-statements-page.tsx`](../../src/features/financial/pages/card-statements-page.tsx)

## `cash-closures`

Páginas: [`src/app/dashboard/financial/cash-closures/[kioskId]/[year]/[month]/[day]/page.tsx`](../../src/app/dashboard/financial/cash-closures/%5BkioskId%5D/%5Byear%5D/%5Bmonth%5D/%5Bday%5D/page.tsx), [`src/app/dashboard/financial/cash-closures/[kioskId]/[year]/[month]/page.tsx`](../../src/app/dashboard/financial/cash-closures/%5BkioskId%5D/%5Byear%5D/%5Bmonth%5D/page.tsx), [`src/app/dashboard/financial/cash-closures/[kioskId]/page.tsx`](../../src/app/dashboard/financial/cash-closures/%5BkioskId%5D/page.tsx), [`src/app/dashboard/financial/cash-closures/fortnightly/page.tsx`](../../src/app/dashboard/financial/cash-closures/fortnightly/page.tsx), [`src/app/dashboard/financial/cash-closures/page.tsx`](../../src/app/dashboard/financial/cash-closures/page.tsx).

Arquivos locais percorridos: 135.

Chamadas candidatas encontradas:

- `/api/financial/cash-audit/catalog` — interface [`src/features/financial/cash-audit/cash-audit-page.tsx`](../../src/features/financial/cash-audit/cash-audit-page.tsx); rota candidata [`src/app/api/financial/cash-audit/catalog/route.ts`](../../src/app/api/financial/cash-audit/catalog/route.ts)
- `/api/financial/cash-audit/config` — interface [`src/features/financial/cash-audit/cash-audit-page.tsx`](../../src/features/financial/cash-audit/cash-audit-page.tsx); rota candidata [`src/app/api/financial/cash-audit/config/route.ts`](../../src/app/api/financial/cash-audit/config/route.ts)
- `/api/financial/cash-audit/sagas/` — interface [`src/features/financial/cash-audit/cash-audit-page.tsx`](../../src/features/financial/cash-audit/cash-audit-page.tsx); rota candidata [`src/app/api/financial/cash-audit/sagas/[sourceId]/route.ts`](../../src/app/api/financial/cash-audit/sagas/%5BsourceId%5D/route.ts)
- `/api/financial/cash-audit/windows` — interface [`src/features/financial/cash-audit/cash-audit-page.tsx`](../../src/features/financial/cash-audit/cash-audit-page.tsx); rota candidata [`src/app/api/financial/cash-audit/windows/route.ts`](../../src/app/api/financial/cash-audit/windows/route.ts)
- `/api/financial/cash-audit/windows/` — interface [`src/features/financial/cash-audit/cash-audit-page.tsx`](../../src/features/financial/cash-audit/cash-audit-page.tsx); rota candidata [`src/app/api/financial/cash-audit/windows/[runId]/route.ts`](../../src/app/api/financial/cash-audit/windows/%5BrunId%5D/route.ts)
- `/api/financial/cash-closures` — interface [`src/features/financial/cash-closures/components/cash-closure-calendar-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-calendar-page.tsx); rota candidata [`src/app/api/financial/cash-closures/route.ts`](../../src/app/api/financial/cash-closures/route.ts)
- `/api/financial/cash-closures/` — interface [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx); rota candidata [`src/app/api/financial/cash-closures/[closureId]/route.ts`](../../src/app/api/financial/cash-closures/%5BclosureId%5D/route.ts)
- `/api/financial/cash-closures/months` — interface [`src/features/financial/cash-closures/components/cash-closure-months-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-months-page.tsx); rota candidata [`src/app/api/financial/cash-closures/months/route.ts`](../../src/app/api/financial/cash-closures/months/route.ts)
- `/api/financial/cash-closures/overview` — interface [`src/features/financial/cash-audit/cash-audit-page.tsx`](../../src/features/financial/cash-audit/cash-audit-page.tsx); rota candidata [`src/app/api/financial/cash-closures/overview/route.ts`](../../src/app/api/financial/cash-closures/overview/route.ts)
- `/api/financial/cash-closures/sync` — interface [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx); rota candidata [`src/app/api/financial/cash-closures/sync/route.ts`](../../src/app/api/financial/cash-closures/sync/route.ts)
- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)
- `/api/stock/mobile-count/photo` — interface [`src/features/stock-count/mobile-count.ts`](../../src/features/stock-count/mobile-count.ts); rota candidata [`src/app/api/stock/mobile-count/photo/route.ts`](../../src/app/api/stock/mobile-count/photo/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `dp_units` — [`src/features/financial/cash-audit/occurrence.server.ts`](../../src/features/financial/cash-audit/occurrence.server.ts)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `movementHistory` — [`src/features/stock-count/count-entry-proof.server.ts`](../../src/features/stock-count/count-entry-proof.server.ts)
- `products` — [`src/features/financial/cash-audit/catalog.server.ts`](../../src/features/financial/cash-audit/catalog.server.ts)
- `stockAuditSessions` — [`src/features/stock-count/count-entry-proof.server.ts`](../../src/features/stock-count/count-entry-proof.server.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.cashClosures` — [`src/features/financial/cash-closures/access.server.ts`](../../src/features/financial/cash-closures/access.server.ts)
- `financial.cashClosures.adjustExpected` — [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx)
- `financial.cashClosures.approve` — [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx)
- `financial.cashClosures.edit` — [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx)
- `financial.cashClosures.reopen` — [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx)
- `financial.cashClosures.resync` — [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx)
- `financial.cashClosures.view` — [`src/features/financial/cash-audit/cash-audit-page.tsx`](../../src/features/financial/cash-audit/cash-audit-page.tsx)
- `financial.cashDeposits` — [`src/features/financial/cash-closures/access.server.ts`](../../src/features/financial/cash-closures/access.server.ts)
- `financial.cashDeposits.adjust` — [`src/features/financial/cash-closures/components/cash-closure-day-page.tsx`](../../src/features/financial/cash-closures/components/cash-closure-day-page.tsx)
- `financial.expenses` — [`src/features/financial/cash-closures/components/cash-withdrawals-panel.tsx`](../../src/features/financial/cash-closures/components/cash-withdrawals-panel.tsx)
- `financial.view` — [`src/features/financial/cash-closures/access.server.ts`](../../src/features/financial/cash-closures/access.server.ts)

## `cash-deposits`

Páginas: [`src/app/dashboard/financial/cash-counting-sessions/page.tsx`](../../src/app/dashboard/financial/cash-counting-sessions/page.tsx).

Arquivos locais percorridos: 36.

Chamadas candidatas encontradas:

- `/api/financial/cash-counting-sessions` — interface [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx); rota candidata [`src/app/api/financial/cash-counting-sessions/route.ts`](../../src/app/api/financial/cash-counting-sessions/route.ts)
- `/api/financial/cash-counting-sessions/` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-counting-sessions/[sessionId]/route.ts`](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/route.ts)
- `/api/financial/cash-deposits` — interface [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx); rota candidata [`src/app/api/financial/cash-deposits/route.ts`](../../src/app/api/financial/cash-deposits/route.ts)
- `/api/financial/cash-deposits/` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/[batchId]/route.ts`](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/route.ts)
- `/api/financial/cash-deposits/adjustments/allocate` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/adjustments/allocate/route.ts`](../../src/app/api/financial/cash-deposits/adjustments/allocate/route.ts)
- `/api/financial/cash-deposits/coins/exchange` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/coins/exchange/route.ts`](../../src/app/api/financial/cash-deposits/coins/exchange/route.ts)
- `/api/financial/cash-deposits/reports` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/reports/route.ts`](../../src/app/api/financial/cash-deposits/reports/route.ts)
- `/api/financial/cash-deposits/reports/export` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/reports/export/route.ts`](../../src/app/api/financial/cash-deposits/reports/export/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.cashClosures.approve` — [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx)
- `financial.cashClosures.view` — [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx)
- `financial.cashDeposits.adjust` — [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx)
- `financial.cashDeposits.cancel` — [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx)
- `financial.cashDeposits.issue` — [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx)
- `financial.cashDeposits.view` — [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx)

## `cash-flow`

Páginas: [`src/app/dashboard/financial/budget-comparison/page.tsx`](../../src/app/dashboard/financial/budget-comparison/page.tsx), [`src/app/dashboard/financial/cash-flow/page.tsx`](../../src/app/dashboard/financial/cash-flow/page.tsx).

Arquivos locais percorridos: 72.

Chamadas candidatas encontradas:

- `/api/financial/budgets` — interface [`src/features/financial/pages/budget-comparison-page.tsx`](../../src/features/financial/pages/budget-comparison-page.tsx); rota candidata [`src/app/api/financial/budgets/route.ts`](../../src/app/api/financial/budgets/route.ts)
- `/api/financial/budgets/` — interface [`src/features/financial/components/settings/budget-coverage-editor.tsx`](../../src/features/financial/components/settings/budget-coverage-editor.tsx); rota candidata [`src/app/api/financial/budgets/[id]/route.ts`](../../src/app/api/financial/budgets/%5Bid%5D/route.ts)
- `/api/financial/budgets/centers` — interface [`src/features/financial/pages/budget-comparison-page.tsx`](../../src/features/financial/pages/budget-comparison-page.tsx); rota candidata [`src/app/api/financial/budgets/centers/route.ts`](../../src/app/api/financial/budgets/centers/route.ts)
- `/api/financial/budgets/person-references` — interface [`src/features/financial/components/settings/budget-api.ts`](../../src/features/financial/components/settings/budget-api.ts); rota candidata [`src/app/api/financial/budgets/person-references/route.ts`](../../src/app/api/financial/budgets/person-references/route.ts)
- `/api/financial/cash-flow-study` — interface [`src/features/financial/cash-flow-study/cash-flow-study-view.tsx`](../../src/features/financial/cash-flow-study/cash-flow-study-view.tsx); rota candidata [`src/app/api/financial/cash-flow-study/route.ts`](../../src/app/api/financial/cash-flow-study/route.ts)
- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.cashFlow.create` — [`src/features/financial/pages/cash-flow-page.tsx`](../../src/features/financial/pages/cash-flow-page.tsx)
- `financial.cashFlow.view` — [`src/features/financial/budgets/comparison.ts`](../../src/features/financial/budgets/comparison.ts)
- `financial.expenses.view` — [`src/features/financial/pages/budget-comparison-page.tsx`](../../src/features/financial/pages/budget-comparison-page.tsx)
- `financial.financialFlow` — [`src/features/financial/pages/cash-flow-page.tsx`](../../src/features/financial/pages/cash-flow-page.tsx)
- `financial.personnelCosts.view` — [`src/features/financial/pages/budget-comparison-page.tsx`](../../src/features/financial/pages/budget-comparison-page.tsx)
- `financial.settings.view` — [`src/features/financial/budgets/comparison.ts`](../../src/features/financial/budgets/comparison.ts)
- `financial.view` — [`src/features/financial/budgets/comparison.ts`](../../src/features/financial/budgets/comparison.ts)

## `catalog`

Páginas: [`src/app/dashboard/commercial/page.tsx`](../../src/app/dashboard/commercial/page.tsx).

Arquivos locais percorridos: 7.

Chamadas candidatas encontradas:

- `/api/catalogo` — interface [`src/components/catalogo/catalogo-view.tsx`](../../src/components/catalogo/catalogo-view.tsx); rota candidata [`src/app/api/catalogo/route.ts`](../../src/app/api/catalogo/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/app/dashboard/commercial/page.tsx`](../../src/app/dashboard/commercial/page.tsx)
- `dashboard.view` — [`src/app/dashboard/commercial/page.tsx`](../../src/app/dashboard/commercial/page.tsx)

## `collaborator-dashboard`

Páginas: [`src/app/dashboard/collaborator/page.tsx`](../../src/app/dashboard/collaborator/page.tsx), [`src/app/dashboard/collaborator/payroll/page.tsx`](../../src/app/dashboard/collaborator/payroll/page.tsx).

Arquivos locais percorridos: 84.

Chamadas candidatas encontradas:

- `/api/collaborator/dashboard` — interface [`src/components/collaborator-dashboard-panel.tsx`](../../src/components/collaborator-dashboard-panel.tsx); rota candidata [`src/app/api/collaborator/dashboard/route.ts`](../../src/app/api/collaborator/dashboard/route.ts)
- `/api/collaborator/payroll/conversations` — interface [`src/features/dp/payroll-cycle/own-payroll-chat.tsx`](../../src/features/dp/payroll-cycle/own-payroll-chat.tsx); rota candidata [`src/app/api/collaborator/payroll/conversations/route.ts`](../../src/app/api/collaborator/payroll/conversations/route.ts)
- `/api/collaborator/payroll/previews` — interface [`src/features/dp/payroll-cycle/own-payroll-page.tsx`](../../src/features/dp/payroll-cycle/own-payroll-page.tsx); rota candidata [`src/app/api/collaborator/payroll/previews/route.ts`](../../src/app/api/collaborator/payroll/previews/route.ts)
- `/api/collaborator/payroll/signature` — interface [`src/features/dp/payroll-cycle/own-payroll-page.tsx`](../../src/features/dp/payroll-cycle/own-payroll-page.tsx); rota candidata [`src/app/api/collaborator/payroll/signature/route.ts`](../../src/app/api/collaborator/payroll/signature/route.ts)
- `/api/dp/time-recording/markings` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/markings/route.ts`](../../src/app/api/dp/time-recording/markings/route.ts)
- `/api/dp/time-recording/month` — interface [`src/features/dp/rep-p/use-today-journey.ts`](../../src/features/dp/rep-p/use-today-journey.ts); rota candidata [`src/app/api/dp/time-recording/month/route.ts`](../../src/app/api/dp/time-recording/month/route.ts)
- `/api/dp/time-recording/options` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/options/route.ts`](../../src/app/api/dp/time-recording/options/route.ts)
- `/api/dp/time-recording/pending-days` — interface [`src/features/dp/time-review/use-pending-days.ts`](../../src/features/dp/time-review/use-pending-days.ts); rota candidata [`src/app/api/dp/time-recording/pending-days/route.ts`](../../src/app/api/dp/time-recording/pending-days/route.ts)
- `/api/dp/time-recording/receipts/` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/receipts/[receiptId]/route.ts`](../../src/app/api/dp/time-recording/receipts/%5BreceiptId%5D/route.ts)
- `/api/forms/analytics/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts)
- `/api/forms/analytics/admin/aggregates/recompute` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/aggregates/recompute/route.ts`](../../src/app/api/forms/analytics/admin/aggregates/recompute/route.ts)
- `/api/forms/analytics/admin/privacy/anonymize-due` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts`](../../src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts)
- `/api/forms/analytics/admin/privacy/backfill` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/privacy/backfill/route.ts`](../../src/app/api/forms/analytics/admin/privacy/backfill/route.ts)
- `/api/forms/analytics/admin/reprocess/execute` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/reprocess/execute/route.ts`](../../src/app/api/forms/analytics/admin/reprocess/execute/route.ts)
- `/api/forms/analytics/admin/reprocess/simulate` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/reprocess/simulate/route.ts`](../../src/app/api/forms/analytics/admin/reprocess/simulate/route.ts)
- `/api/forms/analytics/occurrences` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/occurrences/route.ts`](../../src/app/api/forms/analytics/occurrences/route.ts)
- `/api/forms/analytics/occurrences/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/occurrences/[occurrenceId]/route.ts`](../../src/app/api/forms/analytics/occurrences/%5BoccurrenceId%5D/route.ts)
- `/api/forms/analytics/retention-policies` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/retention-policies/route.ts`](../../src/app/api/forms/analytics/retention-policies/route.ts)
- `/api/forms/analytics/retention-policies/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/retention-policies/[policyId]/route.ts`](../../src/app/api/forms/analytics/retention-policies/%5BpolicyId%5D/route.ts)
- `/api/forms/analytics/seed` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/seed/route.ts`](../../src/app/api/forms/analytics/seed/route.ts)
- `/api/forms/analytics/summary` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/summary/route.ts`](../../src/app/api/forms/analytics/summary/route.ts)
- `/api/forms/bootstrap` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/bootstrap/route.ts`](../../src/app/api/forms/bootstrap/route.ts)
- `/api/forms/executions` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/executions/route.ts`](../../src/app/api/forms/executions/route.ts)
- `/api/forms/executions/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/executions/[executionId]/route.ts`](../../src/app/api/forms/executions/%5BexecutionId%5D/route.ts)
- `/api/forms/models` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/models/route.ts`](../../src/app/api/forms/models/route.ts)
- `/api/forms/models/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/models/[modelId]/route.ts`](../../src/app/api/forms/models/%5BmodelId%5D/route.ts)
- `/api/forms/projects` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/projects/route.ts`](../../src/app/api/forms/projects/route.ts)
- `/api/forms/projects/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/projects/[projectId]/route.ts`](../../src/app/api/forms/projects/%5BprojectId%5D/route.ts)
- `/api/forms/scheduler` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/scheduler/route.ts`](../../src/app/api/forms/scheduler/route.ts)
- `/api/forms/subtypes` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/subtypes/route.ts`](../../src/app/api/forms/subtypes/route.ts)
- `/api/forms/subtypes/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/subtypes/[subtypeId]/route.ts`](../../src/app/api/forms/subtypes/%5BsubtypeId%5D/route.ts)
- `/api/forms/templates` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/templates/route.ts`](../../src/app/api/forms/templates/route.ts)
- `/api/forms/templates/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/templates/[templateId]/route.ts`](../../src/app/api/forms/templates/%5BtemplateId%5D/route.ts)
- `/api/forms/types` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/types/route.ts`](../../src/app/api/forms/types/route.ts)
- `/api/forms/types/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/types/[typeId]/route.ts`](../../src/app/api/forms/types/%5BtypeId%5D/route.ts)
- `/api/forms/upload` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/upload/route.ts`](../../src/app/api/forms/upload/route.ts)
- `/api/registry/stock-audit` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/registry/stock-audit/` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/stock/reposition-activities` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/route.ts`](../../src/app/api/stock/reposition-activities/route.ts)
- `/api/stock/reposition-activities/` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/[activityId]/route.ts`](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts)
- `/api/stock/return-requests` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/route.ts`](../../src/app/api/stock/return-requests/route.ts)
- `/api/stock/return-requests/` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/[requestId]/route.ts`](../../src/app/api/stock/return-requests/%5BrequestId%5D/route.ts)
- `/api/tasks` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/route.ts`](../../src/app/api/tasks/route.ts)
- `/api/tasks/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/[taskId]/route.ts`](../../src/app/api/tasks/%5BtaskId%5D/route.ts)
- `/api/tasks/projects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/route.ts`](../../src/app/api/tasks/projects/route.ts)
- `/api/tasks/projects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/[projectId]/route.ts`](../../src/app/api/tasks/projects/%5BprojectId%5D/route.ts)
- `/api/tasks/purchase-receipt-sync` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/purchase-receipt-sync/route.ts`](../../src/app/api/tasks/purchase-receipt-sync/route.ts)
- `/api/tasks/statuses` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/route.ts`](../../src/app/api/tasks/statuses/route.ts)
- `/api/tasks/statuses/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/[statusId]/route.ts`](../../src/app/api/tasks/statuses/%5BstatusId%5D/route.ts)
- `/api/tasks/subprojects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/route.ts`](../../src/app/api/tasks/subprojects/route.ts)
- `/api/tasks/subprojects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/[subprojectId]/route.ts`](../../src/app/api/tasks/subprojects/%5BsubprojectId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `returnRequests` — [`src/components/return-request-provider.tsx`](../../src/components/return-request-provider.tsx)
- `stockAuditSessions` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/app/dashboard/collaborator/page.tsx`](../../src/app/dashboard/collaborator/page.tsx)
- `dashboard.view` — [`src/app/dashboard/collaborator/page.tsx`](../../src/app/dashboard/collaborator/page.tsx)
- `dp.collaborators.view` — [`src/components/collaborator-dashboard-panel.tsx`](../../src/components/collaborator-dashboard-panel.tsx)
- `reposition.prepareDispatch` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.receive` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.view` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.audit.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `stock.returns.updateStatus` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.approve` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.perform` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

## `collaborator-requests`

Páginas: [`src/app/dashboard/collaborator/requests/page.tsx`](../../src/app/dashboard/collaborator/requests/page.tsx), [`src/app/dashboard/dp/requests/page.tsx`](../../src/app/dashboard/dp/requests/page.tsx).

Arquivos locais percorridos: 92.

Chamadas candidatas encontradas:

- `/api/collaborator/absence-requests` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/route.ts`](../../src/app/api/collaborator/absence-requests/route.ts)
- `/api/collaborator/absence-requests/` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/[requestId]/route.ts`](../../src/app/api/collaborator/absence-requests/%5BrequestId%5D/route.ts)
- `/api/collaborator/absence-requests/options` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/options/route.ts`](../../src/app/api/collaborator/absence-requests/options/route.ts)
- `/api/collaborator/absence-requests/preparations` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/preparations/route.ts`](../../src/app/api/collaborator/absence-requests/preparations/route.ts)
- `/api/collaborator/absence-requests/preview` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/preview/route.ts`](../../src/app/api/collaborator/absence-requests/preview/route.ts)
- `/api/collaborator/requests` — interface [`src/features/hr/requests/client.ts`](../../src/features/hr/requests/client.ts); rota candidata [`src/app/api/collaborator/requests/route.ts`](../../src/app/api/collaborator/requests/route.ts)
- `/api/collaborator/requests/` — interface [`src/features/hr/requests/client.ts`](../../src/features/hr/requests/client.ts); rota candidata [`src/app/api/collaborator/requests/[requestId]/route.ts`](../../src/app/api/collaborator/requests/%5BrequestId%5D/route.ts)
- `/api/collaborator/requests/shift-swaps` — interface [`src/features/dp/shift-swaps/client.ts`](../../src/features/dp/shift-swaps/client.ts); rota candidata [`src/app/api/collaborator/requests/shift-swaps/route.ts`](../../src/app/api/collaborator/requests/shift-swaps/route.ts)
- `/api/dev/transport-voucher-templates/` — interface [`src/features/hr/requests/collaborator-requests-page.tsx`](../../src/features/hr/requests/collaborator-requests-page.tsx); rota candidata [`src/app/api/dev/transport-voucher-templates/[kind]/route.ts`](../../src/app/api/dev/transport-voucher-templates/%5Bkind%5D/route.ts)
- `/api/dp/absence-coverage/` — interface [`src/features/dp/absences/coverage/client.ts`](../../src/features/dp/absences/coverage/client.ts); rota candidata [`src/app/api/dp/absence-coverage/[requestId]/route.ts`](../../src/app/api/dp/absence-coverage/%5BrequestId%5D/route.ts)
- `/api/dp/absence-operational/` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts)
- `/api/dp/absence-retention` — interface [`src/features/dp/absences/requests/retention-client.ts`](../../src/features/dp/absences/requests/retention-client.ts); rota candidata [`src/app/api/dp/absence-retention/route.ts`](../../src/app/api/dp/absence-retention/route.ts)
- `/api/dp/absence-retention/` — interface [`src/features/dp/absences/requests/retention-client.ts`](../../src/features/dp/absences/requests/retention-client.ts); rota candidata [`src/app/api/dp/absence-retention/route.ts`](../../src/app/api/dp/absence-retention/route.ts)
- `/api/dp/payroll-cycles/conversations` — interface [`src/features/dp/payroll-cycle/payroll-conversation-queue.tsx`](../../src/features/dp/payroll-cycle/payroll-conversation-queue.tsx); rota candidata [`src/app/api/dp/payroll-cycles/conversations/route.ts`](../../src/app/api/dp/payroll-cycles/conversations/route.ts)
- `/api/dp/responsibility-coverages` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-coverages/route.ts`](../../src/app/api/dp/responsibility-coverages/route.ts)
- `/api/dp/responsibility-coverages/candidates` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-coverages/candidates/route.ts`](../../src/app/api/dp/responsibility-coverages/candidates/route.ts)
- `/api/dp/responsibility-tasks` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-tasks/route.ts`](../../src/app/api/dp/responsibility-tasks/route.ts)
- `/api/dp/responsibility-tasks/` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-tasks/[taskId]/route.ts`](../../src/app/api/dp/responsibility-tasks/%5BtaskId%5D/route.ts)
- `/api/dp/shift-swaps` — interface [`src/features/dp/shift-swaps/client.ts`](../../src/features/dp/shift-swaps/client.ts); rota candidata [`src/app/api/dp/shift-swaps/route.ts`](../../src/app/api/dp/shift-swaps/route.ts)
- `/api/dp/time-recording/adjustments` — interface [`src/features/dp/time-adjustments/adjustment-panel.tsx`](../../src/features/dp/time-adjustments/adjustment-panel.tsx); rota candidata [`src/app/api/dp/time-recording/adjustments/route.ts`](../../src/app/api/dp/time-recording/adjustments/route.ts)
- `/api/dp/time-recording/adjustments/` — interface [`src/features/dp/time-adjustments/review-section.tsx`](../../src/features/dp/time-adjustments/review-section.tsx); rota candidata [`src/app/api/dp/time-recording/adjustments/[adjustmentId]/route.ts`](../../src/app/api/dp/time-recording/adjustments/%5BadjustmentId%5D/route.ts)
- `/api/dp/time-recording/adjustments/review` — interface [`src/features/dp/time-adjustments/review-section.tsx`](../../src/features/dp/time-adjustments/review-section.tsx); rota candidata [`src/app/api/dp/time-recording/adjustments/review/route.ts`](../../src/app/api/dp/time-recording/adjustments/review/route.ts)
- `/api/dp/time-recording/markings` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/markings/route.ts`](../../src/app/api/dp/time-recording/markings/route.ts)
- `/api/dp/time-recording/options` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/options/route.ts`](../../src/app/api/dp/time-recording/options/route.ts)
- `/api/dp/time-recording/receipts/` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/receipts/[receiptId]/route.ts`](../../src/app/api/dp/time-recording/receipts/%5BreceiptId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `dp_unitGroups` — [`src/features/dp/absences/requests/target.server.ts`](../../src/features/dp/absences/requests/target.server.ts)
- `dp_units` — [`src/features/dp/absences/requests/target.server.ts`](../../src/features/dp/absences/requests/target.server.ts)
- `users` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/app/dashboard/collaborator/requests/page.tsx`](../../src/app/dashboard/collaborator/requests/page.tsx)
- `dashboard.view` — [`src/app/dashboard/collaborator/requests/page.tsx`](../../src/app/dashboard/collaborator/requests/page.tsx)
- `dp.collaborators.edit` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.collaborators.ownProfileOnly` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.payslips.respond` — [`src/app/dashboard/dp/requests/page.tsx`](../../src/app/dashboard/dp/requests/page.tsx)
- `dp.requests.review` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.requests.view` — [`src/app/dashboard/dp/requests/page.tsx`](../../src/app/dashboard/dp/requests/page.tsx)
- `dp.responsibilities.manage` — [`src/features/hr/requests/hr-requests-page.tsx`](../../src/features/hr/requests/hr-requests-page.tsx)
- `dp.responsibilities.receiveUnassignedAlerts` — [`src/features/hr/requests/hr-requests-page.tsx`](../../src/features/hr/requests/hr-requests-page.tsx)
- `dp.schedules.edit` — [`src/features/hr/requests/hr-requests-page.tsx`](../../src/features/hr/requests/hr-requests-page.tsx)
- `dp.view` — [`src/app/dashboard/dp/requests/page.tsx`](../../src/app/dashboard/dp/requests/page.tsx)

## `collaborator-schedule`

Páginas: [`src/app/dashboard/collaborator/schedule/page.tsx`](../../src/app/dashboard/collaborator/schedule/page.tsx).

Arquivos locais percorridos: 5.

Chamadas candidatas encontradas:

- `/api/collaborator/schedule` — interface [`src/components/collaborator-schedule-page.tsx`](../../src/components/collaborator-schedule-page.tsx); rota candidata [`src/app/api/collaborator/schedule/route.ts`](../../src/app/api/collaborator/schedule/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/components/collaborator-schedule-page.tsx`](../../src/components/collaborator-schedule-page.tsx)
- `dashboard.view` — [`src/components/collaborator-schedule-page.tsx`](../../src/components/collaborator-schedule-page.tsx)

## `consents`

Páginas: [`src/app/dashboard/documents/consents/[employeeId]/page.tsx`](../../src/app/dashboard/documents/consents/%5BemployeeId%5D/page.tsx).

Arquivos locais percorridos: 4.

Chamadas candidatas encontradas:

- `/api/hr/consents/image-voice/` — interface [`src/app/dashboard/documents/consents/[employeeId]/page.tsx`](../../src/app/dashboard/documents/consents/%5BemployeeId%5D/page.tsx); rota candidata [`src/app/api/hr/consents/image-voice/[employeeId]/route.ts`](../../src/app/api/hr/consents/image-voice/%5BemployeeId%5D/route.ts)

## `count-for-deposit`

Páginas: [`src/app/dashboard/financial/cash-counting-sessions/[sessionId]/page.tsx`](../../src/app/dashboard/financial/cash-counting-sessions/%5BsessionId%5D/page.tsx), [`src/app/dashboard/financial/cash-counting-sessions/new/page.tsx`](../../src/app/dashboard/financial/cash-counting-sessions/new/page.tsx), [`src/app/dashboard/financial/cash-counting-sessions/page.tsx`](../../src/app/dashboard/financial/cash-counting-sessions/page.tsx).

Arquivos locais percorridos: 68.

Chamadas candidatas encontradas:

- `/api/financial/cash-closures/overview` — interface [`src/features/financial/cash-counting-sessions/components/cash-counting-session-new-page.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-session-new-page.tsx); rota candidata [`src/app/api/financial/cash-closures/overview/route.ts`](../../src/app/api/financial/cash-closures/overview/route.ts)
- `/api/financial/cash-counting-sessions` — interface [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx); rota candidata [`src/app/api/financial/cash-counting-sessions/route.ts`](../../src/app/api/financial/cash-counting-sessions/route.ts)
- `/api/financial/cash-counting-sessions/` — interface [`src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx); rota candidata [`src/app/api/financial/cash-counting-sessions/[sessionId]/route.ts`](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/route.ts)
- `/api/financial/cash-deposits` — interface [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx); rota candidata [`src/app/api/financial/cash-deposits/route.ts`](../../src/app/api/financial/cash-deposits/route.ts)
- `/api/financial/cash-deposits/` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/[batchId]/route.ts`](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/route.ts)
- `/api/financial/cash-deposits/adjustments/allocate` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/adjustments/allocate/route.ts`](../../src/app/api/financial/cash-deposits/adjustments/allocate/route.ts)
- `/api/financial/cash-deposits/coins/exchange` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/coins/exchange/route.ts`](../../src/app/api/financial/cash-deposits/coins/exchange/route.ts)
- `/api/financial/cash-deposits/reports` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/reports/route.ts`](../../src/app/api/financial/cash-deposits/reports/route.ts)
- `/api/financial/cash-deposits/reports/export` — interface [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx); rota candidata [`src/app/api/financial/cash-deposits/reports/export/route.ts`](../../src/app/api/financial/cash-deposits/reports/export/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.cashClosures` — [`src/features/financial/cash-closures/access.server.ts`](../../src/features/financial/cash-closures/access.server.ts)
- `financial.cashClosures.approve` — [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx)
- `financial.cashClosures.reopen` — [`src/features/financial/cash-counting-sessions/access.server.ts`](../../src/features/financial/cash-counting-sessions/access.server.ts)
- `financial.cashClosures.view` — [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx)
- `financial.cashDeposits` — [`src/features/financial/cash-closures/access.server.ts`](../../src/features/financial/cash-closures/access.server.ts)
- `financial.cashDeposits.adjust` — [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx)
- `financial.cashDeposits.cancel` — [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx)
- `financial.cashDeposits.issue` — [`src/features/financial/cash-deposits/cash-deposits-page.tsx`](../../src/features/financial/cash-deposits/cash-deposits-page.tsx)
- `financial.cashDeposits.view` — [`src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx`](../../src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx)
- `financial.view` — [`src/features/financial/cash-closures/access.server.ts`](../../src/features/financial/cash-closures/access.server.ts)

## `design-guide`

Páginas: [`src/app/dashboard/design/page.tsx`](../../src/app/dashboard/design/page.tsx).

Arquivos locais percorridos: 14.

Nenhuma string de API encontrada no percurso estático; investigar chamadas indiretas, ações de servidor e SDKs.

## `document-central`

Páginas: [`src/app/dashboard/documents/archive/page.tsx`](../../src/app/dashboard/documents/archive/page.tsx), [`src/app/dashboard/documents/collaborators/page.tsx`](../../src/app/dashboard/documents/collaborators/page.tsx), [`src/app/dashboard/documents/financial/page.tsx`](../../src/app/dashboard/documents/financial/page.tsx), [`src/app/dashboard/documents/generated/page.tsx`](../../src/app/dashboard/documents/generated/page.tsx), [`src/app/dashboard/documents/history/page.tsx`](../../src/app/dashboard/documents/history/page.tsx), [`src/app/dashboard/documents/models/page.tsx`](../../src/app/dashboard/documents/models/page.tsx).

Arquivos locais percorridos: 49.

Chamadas candidatas encontradas:

- `/api/collaborator/documents` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/collaborator/documents/route.ts`](../../src/app/api/collaborator/documents/route.ts)
- `/api/collaborator/documents/access` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/collaborator/documents/access/route.ts`](../../src/app/api/collaborator/documents/access/route.ts)
- `/api/documents/` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx)
- `/api/documents/archive/generated` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx); rota candidata [`src/app/api/documents/archive/generated/route.ts`](../../src/app/api/documents/archive/generated/route.ts)
- `/api/documents/archive/sources/` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx); rota candidata [`src/app/api/documents/archive/sources/[source]/route.ts`](../../src/app/api/documents/archive/sources/%5Bsource%5D/route.ts)
- `/api/documents/editor` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx); rota candidata [`src/app/api/documents/editor/route.ts`](../../src/app/api/documents/editor/route.ts)
- `/api/documents/generated` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/documents/generated/route.ts`](../../src/app/api/documents/generated/route.ts)
- `/api/documents/generated/` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/documents/generated/[id]/route.ts`](../../src/app/api/documents/generated/%5Bid%5D/route.ts)
- `/api/documents/history` — interface [`src/features/documents/central/history-workspace.tsx`](../../src/features/documents/central/history-workspace.tsx); rota candidata [`src/app/api/documents/history/route.ts`](../../src/app/api/documents/history/route.ts)
- `/api/documents/templates` — interface [`src/features/documents/central/archive-models.tsx`](../../src/features/documents/central/archive-models.tsx); rota candidata [`src/app/api/documents/templates/route.ts`](../../src/app/api/documents/templates/route.ts)
- `/api/documents/templates/` — interface [`src/features/documents/central/archive-models.tsx`](../../src/features/documents/central/archive-models.tsx); rota candidata [`src/app/api/documents/templates/[id]/route.ts`](../../src/app/api/documents/templates/%5Bid%5D/route.ts)
- `/api/documents/work-items` — interface [`src/features/documents/central/central-workspace.tsx`](../../src/features/documents/central/central-workspace.tsx); rota candidata [`src/app/api/documents/work-items/route.ts`](../../src/app/api/documents/work-items/route.ts)
- `/api/hr/employee-document-folder-profile` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-document-folder-profile/route.ts`](../../src/app/api/hr/employee-document-folder-profile/route.ts)
- `/api/hr/employee-documents` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/route.ts`](../../src/app/api/hr/employee-documents/route.ts)
- `/api/hr/employee-documents/access` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/access/route.ts`](../../src/app/api/hr/employee-documents/access/route.ts)
- `/api/hr/employee-documents/analyze-upload` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/analyze-upload/route.ts`](../../src/app/api/hr/employee-documents/analyze-upload/route.ts)
- `/api/hr/employee-documents/batches` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/batches/route.ts`](../../src/app/api/hr/employee-documents/batches/route.ts)
- `/api/hr/employee-documents/classification` — interface [`src/features/hr/documents/legacy-document-classification.tsx`](../../src/features/hr/documents/legacy-document-classification.tsx); rota candidata [`src/app/api/hr/employee-documents/classification/route.ts`](../../src/app/api/hr/employee-documents/classification/route.ts)
- `/api/hr/employee-documents/confirm` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/confirm/route.ts`](../../src/app/api/hr/employee-documents/confirm/route.ts)
- `/api/hr/employee-documents/item` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/item/route.ts`](../../src/app/api/hr/employee-documents/item/route.ts)
- `/api/hr/employee-documents/organization` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/organization/route.ts`](../../src/app/api/hr/employee-documents/organization/route.ts)
- `/api/hr/employee-documents/publication` — interface [`src/features/hr/documents/publication-control.tsx`](../../src/features/hr/documents/publication-control.tsx); rota candidata [`src/app/api/hr/employee-documents/publication/route.ts`](../../src/app/api/hr/employee-documents/publication/route.ts)
- `/api/hr/employee-documents/publication-policy` — interface [`src/features/hr/documents/publication-policy-control.tsx`](../../src/features/hr/documents/publication-policy-control.tsx); rota candidata [`src/app/api/hr/employee-documents/publication-policy/route.ts`](../../src/app/api/hr/employee-documents/publication-policy/route.ts)
- `/api/hr/employee-documents/reanalyze` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/reanalyze/route.ts`](../../src/app/api/hr/employee-documents/reanalyze/route.ts)
- `/api/hr/employee-documents/status` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/status/route.ts`](../../src/app/api/hr/employee-documents/status/route.ts)
- `/api/hr/employee-documents/summary` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/summary/route.ts`](../../src/app/api/hr/employee-documents/summary/route.ts)
- `/api/hr/employee-documents/visibility` — interface [`src/features/hr/documents/employee-document-visibility-dialog.tsx`](../../src/features/hr/documents/employee-document-visibility-dialog.tsx); rota candidata [`src/app/api/hr/employee-documents/visibility/route.ts`](../../src/app/api/hr/employee-documents/visibility/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.edit` — [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx)
- `dp.collaborators.ownProfileOnly` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.collaborators.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.payroll.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.settings.manageTime` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.inbox.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `financial.paymentRequests.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.paymentRequests.viewProof` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `settings.manageUsers` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `stock.uniforms.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)

## `document-generation`

Páginas: [`src/app/dashboard/documents/archive/page.tsx`](../../src/app/dashboard/documents/archive/page.tsx), [`src/app/dashboard/documents/editor/[id]/page.tsx`](../../src/app/dashboard/documents/editor/%5Bid%5D/page.tsx), [`src/app/dashboard/documents/editor/documents/page.tsx`](../../src/app/dashboard/documents/editor/documents/page.tsx), [`src/app/dashboard/documents/editor/page.tsx`](../../src/app/dashboard/documents/editor/page.tsx), [`src/app/dashboard/documents/editor/templates/[tid]/page.tsx`](../../src/app/dashboard/documents/editor/templates/%5Btid%5D/page.tsx), [`src/app/dashboard/documents/editor/templates/page.tsx`](../../src/app/dashboard/documents/editor/templates/page.tsx), [`src/app/dashboard/documents/generated/manage/page.tsx`](../../src/app/dashboard/documents/generated/manage/page.tsx), [`src/app/dashboard/documents/generator/page.tsx`](../../src/app/dashboard/documents/generator/page.tsx).

Arquivos locais percorridos: 62.

Chamadas candidatas encontradas:

- `/api/documents/` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx)
- `/api/documents/archive/generated` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx); rota candidata [`src/app/api/documents/archive/generated/route.ts`](../../src/app/api/documents/archive/generated/route.ts)
- `/api/documents/archive/sources/` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx); rota candidata [`src/app/api/documents/archive/sources/[source]/route.ts`](../../src/app/api/documents/archive/sources/%5Bsource%5D/route.ts)
- `/api/documents/editor` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx); rota candidata [`src/app/api/documents/editor/route.ts`](../../src/app/api/documents/editor/route.ts)
- `/api/documents/generate` — interface [`src/components/documents/document-generator-workspace.tsx`](../../src/components/documents/document-generator-workspace.tsx); rota candidata [`src/app/api/documents/generate/route.ts`](../../src/app/api/documents/generate/route.ts)
- `/api/documents/generated` — interface [`src/app/dashboard/documents/generated/workspace.tsx`](../../src/app/dashboard/documents/generated/workspace.tsx); rota candidata [`src/app/api/documents/generated/route.ts`](../../src/app/api/documents/generated/route.ts)
- `/api/documents/generated/` — interface [`src/app/dashboard/documents/generated/workspace.tsx`](../../src/app/dashboard/documents/generated/workspace.tsx); rota candidata [`src/app/api/documents/generated/[id]/route.ts`](../../src/app/api/documents/generated/%5Bid%5D/route.ts)
- `/api/documents/generator/parties` — interface [`src/components/documents/document-generator-workspace.tsx`](../../src/components/documents/document-generator-workspace.tsx); rota candidata [`src/app/api/documents/generator/parties/route.ts`](../../src/app/api/documents/generator/parties/route.ts)
- `/api/documents/generator/templates` — interface [`src/components/documents/document-generator-workspace.tsx`](../../src/components/documents/document-generator-workspace.tsx); rota candidata [`src/app/api/documents/generator/templates/route.ts`](../../src/app/api/documents/generator/templates/route.ts)
- `/api/documents/work-items` — interface [`src/features/documents/central/source-archive.tsx`](../../src/features/documents/central/source-archive.tsx); rota candidata [`src/app/api/documents/work-items/route.ts`](../../src/app/api/documents/work-items/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.ownProfileOnly` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.collaborators.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.payroll.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.settings.manageTime` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.inbox.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `financial.paymentRequests.authorize` — [`src/app/dashboard/documents/generated/workspace.tsx`](../../src/app/dashboard/documents/generated/workspace.tsx)
- `financial.paymentRequests.create` — [`src/app/dashboard/documents/generated/workspace.tsx`](../../src/app/dashboard/documents/generated/workspace.tsx)
- `financial.paymentRequests.submit` — [`src/app/dashboard/documents/generated/workspace.tsx`](../../src/app/dashboard/documents/generated/workspace.tsx)
- `financial.paymentRequests.view` — [`src/app/dashboard/documents/generated/workspace.tsx`](../../src/app/dashboard/documents/generated/workspace.tsx)
- `financial.paymentRequests.viewProof` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.view` — [`src/app/dashboard/documents/generated/workspace.tsx`](../../src/app/dashboard/documents/generated/workspace.tsx)
- `settings.manageUsers` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `stock.uniforms.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)

## `document-templates`

Páginas: [`src/app/dashboard/documents/generator/models/[id]/page.tsx`](../../src/app/dashboard/documents/generator/models/%5Bid%5D/page.tsx), [`src/app/dashboard/documents/generator/models/page.tsx`](../../src/app/dashboard/documents/generator/models/page.tsx), [`src/app/dashboard/documents/models/page.tsx`](../../src/app/dashboard/documents/models/page.tsx).

Arquivos locais percorridos: 37.

Chamadas candidatas encontradas:

- `/api/documents/collective-agreements` — interface [`src/components/hr/documents/collective-agreements-panel.tsx`](../../src/components/hr/documents/collective-agreements-panel.tsx); rota candidata [`src/app/api/documents/collective-agreements/route.ts`](../../src/app/api/documents/collective-agreements/route.ts)
- `/api/documents/collective-agreements/` — interface [`src/components/hr/documents/collective-agreements-panel.tsx`](../../src/components/hr/documents/collective-agreements-panel.tsx); rota candidata [`src/app/api/documents/collective-agreements/[id]/route.ts`](../../src/app/api/documents/collective-agreements/%5Bid%5D/route.ts)
- `/api/documents/generate` — interface [`src/features/hr/documents/template-editor-workspace.tsx`](../../src/features/hr/documents/template-editor-workspace.tsx); rota candidata [`src/app/api/documents/generate/route.ts`](../../src/app/api/documents/generate/route.ts)
- `/api/documents/generated` — interface [`src/features/hr/documents/template-editor-workspace.tsx`](../../src/features/hr/documents/template-editor-workspace.tsx); rota candidata [`src/app/api/documents/generated/route.ts`](../../src/app/api/documents/generated/route.ts)
- `/api/documents/generated/` — interface [`src/features/hr/documents/template-editor-workspace.tsx`](../../src/features/hr/documents/template-editor-workspace.tsx); rota candidata [`src/app/api/documents/generated/[id]/route.ts`](../../src/app/api/documents/generated/%5Bid%5D/route.ts)
- `/api/documents/templates` — interface [`src/features/documents/central/archive-models.tsx`](../../src/features/documents/central/archive-models.tsx); rota candidata [`src/app/api/documents/templates/route.ts`](../../src/app/api/documents/templates/route.ts)
- `/api/documents/templates/` — interface [`src/components/hr/documents/template-variable-wizard.tsx`](../../src/components/hr/documents/template-variable-wizard.tsx); rota candidata [`src/app/api/documents/templates/[id]/route.ts`](../../src/app/api/documents/templates/%5Bid%5D/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.ownProfileOnly` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.collaborators.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.payroll.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.settings.manageTime` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.inbox.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `financial.paymentRequests.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.paymentRequests.viewProof` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `settings.manageUsers` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `stock.uniforms.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)

## `dp-overview`

Páginas: [`src/app/dashboard/dp/page.tsx`](../../src/app/dashboard/dp/page.tsx).

Arquivos locais percorridos: 17.

Chamadas candidatas encontradas:

- `/api/dp/schedules/` — interface [`src/features/dp/schedules/client.ts`](../../src/features/dp/schedules/client.ts); rota candidata [`src/app/api/dp/schedules/[scheduleId]/route.ts`](../../src/app/api/dp/schedules/%5BscheduleId%5D/route.ts)
- `/api/dp/schedules/manual-journey` — interface [`src/features/dp/schedules/client.ts`](../../src/features/dp/schedules/client.ts); rota candidata [`src/app/api/dp/schedules/manual-journey/route.ts`](../../src/app/api/dp/schedules/manual-journey/route.ts)
- `/api/hr/terminations` — interface [`src/features/hr/termination/active-terminations-card.tsx`](../../src/features/hr/termination/active-terminations-card.tsx); rota candidata [`src/app/api/hr/terminations/route.ts`](../../src/app/api/hr/terminations/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.view` — [`src/app/dashboard/dp/page.tsx`](../../src/app/dashboard/dp/page.tsx)

## `dp-schedules`

Páginas: [`src/app/dashboard/dp/diarists/page.tsx`](../../src/app/dashboard/dp/diarists/page.tsx), [`src/app/dashboard/dp/schedules/[id]/page.tsx`](../../src/app/dashboard/dp/schedules/%5Bid%5D/page.tsx), [`src/app/dashboard/dp/schedules/month/[period]/page.tsx`](../../src/app/dashboard/dp/schedules/month/%5Bperiod%5D/page.tsx), [`src/app/dashboard/dp/schedules/page.tsx`](../../src/app/dashboard/dp/schedules/page.tsx).

Arquivos locais percorridos: 79.

Chamadas candidatas encontradas:

- `/api/audit/log` — interface [`src/features/audit/client.ts`](../../src/features/audit/client.ts); rota candidata [`src/app/api/audit/log/route.ts`](../../src/app/api/audit/log/route.ts)
- `/api/audit/logs` — interface [`src/features/audit/client.ts`](../../src/features/audit/client.ts); rota candidata [`src/app/api/audit/logs/route.ts`](../../src/app/api/audit/logs/route.ts)
- `/api/collaborator/absence-requests` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/route.ts`](../../src/app/api/collaborator/absence-requests/route.ts)
- `/api/collaborator/absence-requests/` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/[requestId]/route.ts`](../../src/app/api/collaborator/absence-requests/%5BrequestId%5D/route.ts)
- `/api/collaborator/absence-requests/options` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/options/route.ts`](../../src/app/api/collaborator/absence-requests/options/route.ts)
- `/api/collaborator/absence-requests/preparations` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/preparations/route.ts`](../../src/app/api/collaborator/absence-requests/preparations/route.ts)
- `/api/collaborator/absence-requests/preview` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/preview/route.ts`](../../src/app/api/collaborator/absence-requests/preview/route.ts)
- `/api/dp/absence-operational/` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts)
- `/api/dp/diarists` — interface [`src/features/dp/diarists/client.ts`](../../src/features/dp/diarists/client.ts); rota candidata [`src/app/api/dp/diarists/route.ts`](../../src/app/api/dp/diarists/route.ts)
- `/api/dp/schedules/` — interface [`src/components/dp/dp-schedule-editor.tsx`](../../src/components/dp/dp-schedule-editor.tsx); rota candidata [`src/app/api/dp/schedules/[scheduleId]/route.ts`](../../src/app/api/dp/schedules/%5BscheduleId%5D/route.ts)
- `/api/dp/schedules/manual-journey` — interface [`src/features/dp/schedules/client.ts`](../../src/features/dp/schedules/client.ts); rota candidata [`src/app/api/dp/schedules/manual-journey/route.ts`](../../src/app/api/dp/schedules/manual-journey/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `dp_calendars` — [`src/hooks/use-dp-holidays.ts`](../../src/hooks/use-dp-holidays.ts)
- `dp_schedules` — [`src/hooks/use-dp-shifts.ts`](../../src/hooks/use-dp-shifts.ts)
- `dp_unitGroups` — [`src/features/dp/absences/requests/target.server.ts`](../../src/features/dp/absences/requests/target.server.ts)
- `dp_units` — [`src/features/dp/absences/requests/target.server.ts`](../../src/features/dp/absences/requests/target.server.ts)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `users` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dashboard.view` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.collaborators.edit` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.collaborators.ownProfileOnly` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.diarists.manage` — [`src/features/dp/diarists/client.ts`](../../src/features/dp/diarists/client.ts)
- `dp.requests.review` — [`src/components/dp/dp-schedule-editor.tsx`](../../src/components/dp/dp-schedule-editor.tsx)
- `dp.schedules.assignExternal` — [`src/components/dp/dp-schedule-editor.tsx`](../../src/components/dp/dp-schedule-editor.tsx)
- `dp.schedules.create` — [`src/components/dp/dp-schedule-month-view.tsx`](../../src/components/dp/dp-schedule-month-view.tsx)
- `dp.schedules.delete` — [`src/components/dp/dp-schedule-month-view.tsx`](../../src/components/dp/dp-schedule-month-view.tsx)
- `dp.schedules.edit` — [`src/app/dashboard/dp/diarists/page.tsx`](../../src/app/dashboard/dp/diarists/page.tsx)
- `dp.schedules.publish` — [`src/app/dashboard/dp/diarists/page.tsx`](../../src/app/dashboard/dp/diarists/page.tsx)
- `dp.schedules.publishBizneo` — [`src/components/dp/dp-schedule-editor.tsx`](../../src/components/dp/dp-schedule-editor.tsx)
- `dp.schedules.view` — [`src/app/dashboard/dp/diarists/page.tsx`](../../src/app/dashboard/dp/diarists/page.tsx)
- `dp.view` — [`src/features/dp/diarists/client.ts`](../../src/features/dp/diarists/client.ts)

## `dp-settings`

Páginas: [`src/app/dashboard/dp/settings/calendars/[id]/page.tsx`](../../src/app/dashboard/dp/settings/calendars/%5Bid%5D/page.tsx), [`src/app/dashboard/dp/settings/collaborators/page.tsx`](../../src/app/dashboard/dp/settings/collaborators/page.tsx).

Arquivos locais percorridos: 33.

Chamadas candidatas encontradas:

- `/api/hr/bootstrap` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/bootstrap/route.ts`](../../src/app/api/hr/bootstrap/route.ts)
- `/api/hr/departments` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/route.ts`](../../src/app/api/hr/departments/route.ts)
- `/api/hr/departments/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/[departmentId]/route.ts`](../../src/app/api/hr/departments/%5BdepartmentId%5D/route.ts)
- `/api/hr/functions` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/route.ts`](../../src/app/api/hr/functions/route.ts)
- `/api/hr/functions/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/[functionId]/route.ts`](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts)
- `/api/hr/login-access` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/route.ts`](../../src/app/api/hr/login-access/route.ts)
- `/api/hr/login-access/audit` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/audit/route.ts`](../../src/app/api/hr/login-access/audit/route.ts)
- `/api/hr/roles` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/route.ts`](../../src/app/api/hr/roles/route.ts)
- `/api/hr/roles/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/[roleId]/route.ts`](../../src/app/api/hr/roles/%5BroleId%5D/route.ts)
- `/api/hr/terminations` — interface [`src/features/hr/termination/client.ts`](../../src/features/hr/termination/client.ts); rota candidata [`src/app/api/hr/terminations/route.ts`](../../src/app/api/hr/terminations/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `dp_calendars` — [`src/hooks/use-dp-holidays.ts`](../../src/hooks/use-dp-holidays.ts)
- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.edit` — [`src/app/dashboard/dp/settings/collaborators/page.tsx`](../../src/app/dashboard/dp/settings/collaborators/page.tsx)
- `dp.collaborators.terminate` — [`src/app/dashboard/dp/settings/collaborators/page.tsx`](../../src/app/dashboard/dp/settings/collaborators/page.tsx)
- `dp.settings.manageCalendars` — [`src/app/dashboard/dp/settings/calendars/[id]/page.tsx`](../../src/app/dashboard/dp/settings/calendars/%5Bid%5D/page.tsx)
- `dp.view` — [`src/hooks/use-hr-bootstrap.ts`](../../src/hooks/use-hr-bootstrap.ts)
- `settings.manageUsers` — [`src/hooks/use-hr-bootstrap.ts`](../../src/hooks/use-hr-bootstrap.ts)

## `dp-time-recording`

Páginas: [`src/app/dashboard/collaborator/time-recording/page.tsx`](../../src/app/dashboard/collaborator/time-recording/page.tsx), [`src/app/dashboard/dp/collaborators/[userId]/time-recording/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/time-recording/page.tsx), [`src/app/dashboard/dp/fechamento/page.tsx`](../../src/app/dashboard/dp/fechamento/page.tsx).

Arquivos locais percorridos: 239.

Chamadas candidatas encontradas:

- `/api/collaborator/absence-requests` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/route.ts`](../../src/app/api/collaborator/absence-requests/route.ts)
- `/api/collaborator/absence-requests/` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/[requestId]/route.ts`](../../src/app/api/collaborator/absence-requests/%5BrequestId%5D/route.ts)
- `/api/collaborator/absence-requests/options` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/options/route.ts`](../../src/app/api/collaborator/absence-requests/options/route.ts)
- `/api/collaborator/absence-requests/preparations` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/preparations/route.ts`](../../src/app/api/collaborator/absence-requests/preparations/route.ts)
- `/api/collaborator/absence-requests/preview` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts); rota candidata [`src/app/api/collaborator/absence-requests/preview/route.ts`](../../src/app/api/collaborator/absence-requests/preview/route.ts)
- `/api/dp/absence-operational/` — interface [`src/features/dp/absences/requests/client.ts`](../../src/features/dp/absences/requests/client.ts)
- `/api/dp/payroll-contacts` — interface [`src/features/dp/payroll-cycle/payroll-accountant-card.tsx`](../../src/features/dp/payroll-cycle/payroll-accountant-card.tsx); rota candidata [`src/app/api/dp/payroll-contacts/route.ts`](../../src/app/api/dp/payroll-contacts/route.ts)
- `/api/dp/payroll-contacts/options` — interface [`src/features/dp/payroll-cycle/regional-payroll-section.tsx`](../../src/features/dp/payroll-cycle/regional-payroll-section.tsx); rota candidata [`src/app/api/dp/payroll-contacts/options/route.ts`](../../src/app/api/dp/payroll-contacts/options/route.ts)
- `/api/dp/payroll-cycles` — interface [`src/features/dp/payroll-cycle/regional-payroll-section.tsx`](../../src/features/dp/payroll-cycle/regional-payroll-section.tsx); rota candidata [`src/app/api/dp/payroll-cycles/route.ts`](../../src/app/api/dp/payroll-cycles/route.ts)
- `/api/dp/payroll-cycles/context` — interface [`src/features/dp/payroll-cycle/regional-payroll-section.tsx`](../../src/features/dp/payroll-cycle/regional-payroll-section.tsx); rota candidata [`src/app/api/dp/payroll-cycles/context/route.ts`](../../src/app/api/dp/payroll-cycles/context/route.ts)
- `/api/dp/payroll-cycles/conversations` — interface [`src/features/dp/payroll-cycle/payroll-conversation-queue.tsx`](../../src/features/dp/payroll-cycle/payroll-conversation-queue.tsx); rota candidata [`src/app/api/dp/payroll-cycles/conversations/route.ts`](../../src/app/api/dp/payroll-cycles/conversations/route.ts)
- `/api/dp/payroll-cycles/corrections` — interface [`src/features/dp/payroll-cycle/regional-payroll-section.tsx`](../../src/features/dp/payroll-cycle/regional-payroll-section.tsx); rota candidata [`src/app/api/dp/payroll-cycles/corrections/route.ts`](../../src/app/api/dp/payroll-cycles/corrections/route.ts)
- `/api/dp/payroll-cycles/finance` — interface [`src/features/dp/payroll-cycle/payroll-receipts-finance.tsx`](../../src/features/dp/payroll-cycle/payroll-receipts-finance.tsx); rota candidata [`src/app/api/dp/payroll-cycles/finance/route.ts`](../../src/app/api/dp/payroll-cycles/finance/route.ts)
- `/api/dp/payroll-cycles/finance/release` — interface [`src/features/dp/payroll-cycle/payroll-receipts-finance.tsx`](../../src/features/dp/payroll-cycle/payroll-receipts-finance.tsx); rota candidata [`src/app/api/dp/payroll-cycles/finance/release/route.ts`](../../src/app/api/dp/payroll-cycles/finance/release/route.ts)
- `/api/dp/payroll-cycles/portal` — interface [`src/features/service-portal/payroll-portal-client.ts`](../../src/features/service-portal/payroll-portal-client.ts); rota candidata [`src/app/api/dp/payroll-cycles/portal/route.ts`](../../src/app/api/dp/payroll-cycles/portal/route.ts)
- `/api/dp/payroll-cycles/previews` — interface [`src/features/dp/payroll-cycle/payroll-release-panel.tsx`](../../src/features/dp/payroll-cycle/payroll-release-panel.tsx); rota candidata [`src/app/api/dp/payroll-cycles/previews/route.ts`](../../src/app/api/dp/payroll-cycles/previews/route.ts)
- `/api/dp/payroll-cycles/receipt-request` — interface [`src/features/dp/payroll-cycle/payroll-receipt-request.tsx`](../../src/features/dp/payroll-cycle/payroll-receipt-request.tsx); rota candidata [`src/app/api/dp/payroll-cycles/receipt-request/route.ts`](../../src/app/api/dp/payroll-cycles/receipt-request/route.ts)
- `/api/dp/payroll-cycles/receipts` — interface [`src/features/dp/payroll-cycle/payroll-receipts-finance.tsx`](../../src/features/dp/payroll-cycle/payroll-receipts-finance.tsx); rota candidata [`src/app/api/dp/payroll-cycles/receipts/route.ts`](../../src/app/api/dp/payroll-cycles/receipts/route.ts)
- `/api/dp/payroll-cycles/receipts/corrections` — interface [`src/features/dp/payroll-cycle/payroll-receipts-finance.tsx`](../../src/features/dp/payroll-cycle/payroll-receipts-finance.tsx); rota candidata [`src/app/api/dp/payroll-cycles/receipts/corrections/route.ts`](../../src/app/api/dp/payroll-cycles/receipts/corrections/route.ts)
- `/api/dp/payroll-cycles/rubrics` — interface [`src/features/dp/payroll-cycle/payroll-rubric-panel.tsx`](../../src/features/dp/payroll-cycle/payroll-rubric-panel.tsx); rota candidata [`src/app/api/dp/payroll-cycles/rubrics/route.ts`](../../src/app/api/dp/payroll-cycles/rubrics/route.ts)
- `/api/dp/payroll-cycles/send` — interface [`src/features/dp/payroll-cycle/payroll-accountant-card.tsx`](../../src/features/dp/payroll-cycle/payroll-accountant-card.tsx); rota candidata [`src/app/api/dp/payroll-cycles/send/route.ts`](../../src/app/api/dp/payroll-cycles/send/route.ts)
- `/api/dp/payroll-cycles/statement` — interface [`src/features/dp/payroll-cycle/regional-payroll-section.tsx`](../../src/features/dp/payroll-cycle/regional-payroll-section.tsx); rota candidata [`src/app/api/dp/payroll-cycles/statement/route.ts`](../../src/app/api/dp/payroll-cycles/statement/route.ts)
- `/api/dp/payroll-cycles/statement/analysis` — interface [`src/features/dp/payroll-cycle/regional-payroll-section.tsx`](../../src/features/dp/payroll-cycle/regional-payroll-section.tsx); rota candidata [`src/app/api/dp/payroll-cycles/statement/analysis/route.ts`](../../src/app/api/dp/payroll-cycles/statement/analysis/route.ts)
- `/api/dp/payroll-cycles/statement/candidates` — interface [`src/features/dp/payroll-cycle/payroll-delivery-review.tsx`](../../src/features/dp/payroll-cycle/payroll-delivery-review.tsx); rota candidata [`src/app/api/dp/payroll-cycles/statement/candidates/route.ts`](../../src/app/api/dp/payroll-cycles/statement/candidates/route.ts)
- `/api/dp/payroll-cycles/statement/sources` — interface [`src/features/dp/payroll-cycle/payroll-statement-sources.tsx`](../../src/features/dp/payroll-cycle/payroll-statement-sources.tsx); rota candidata [`src/app/api/dp/payroll-cycles/statement/sources/route.ts`](../../src/app/api/dp/payroll-cycles/statement/sources/route.ts)
- `/api/dp/time-recording/adjustments` — interface [`src/features/dp/time-adjustments/adjustment-panel.tsx`](../../src/features/dp/time-adjustments/adjustment-panel.tsx); rota candidata [`src/app/api/dp/time-recording/adjustments/route.ts`](../../src/app/api/dp/time-recording/adjustments/route.ts)
- `/api/dp/time-recording/adjustments/` — interface [`src/features/dp/time-adjustments/closure-focus-mode.tsx`](../../src/features/dp/time-adjustments/closure-focus-mode.tsx); rota candidata [`src/app/api/dp/time-recording/adjustments/[adjustmentId]/route.ts`](../../src/app/api/dp/time-recording/adjustments/%5BadjustmentId%5D/route.ts)
- `/api/dp/time-recording/closing-packages` — interface [`src/features/dp/time-adjustments/closing-package-card.tsx`](../../src/features/dp/time-adjustments/closing-package-card.tsx); rota candidata [`src/app/api/dp/time-recording/closing-packages/route.ts`](../../src/app/api/dp/time-recording/closing-packages/route.ts)
- `/api/dp/time-recording/closing-packages/accountant` — interface [`src/features/dp/time-adjustments/closure-section.tsx`](../../src/features/dp/time-adjustments/closure-section.tsx); rota candidata [`src/app/api/dp/time-recording/closing-packages/accountant/route.ts`](../../src/app/api/dp/time-recording/closing-packages/accountant/route.ts)
- `/api/dp/time-recording/closing-packages/files` — interface [`src/features/dp/time-adjustments/closing-package-files.tsx`](../../src/features/dp/time-adjustments/closing-package-files.tsx); rota candidata [`src/app/api/dp/time-recording/closing-packages/files/route.ts`](../../src/app/api/dp/time-recording/closing-packages/files/route.ts)
- `/api/dp/time-recording/closing-progress` — interface [`src/features/dp/time-adjustments/closure-section.tsx`](../../src/features/dp/time-adjustments/closure-section.tsx); rota candidata [`src/app/api/dp/time-recording/closing-progress/route.ts`](../../src/app/api/dp/time-recording/closing-progress/route.ts)
- `/api/dp/time-recording/closures` — interface [`src/features/dp/time-adjustments/bank-review-step.tsx`](../../src/features/dp/time-adjustments/bank-review-step.tsx); rota candidata [`src/app/api/dp/time-recording/closures/route.ts`](../../src/app/api/dp/time-recording/closures/route.ts)
- `/api/dp/time-recording/closures/` — interface [`src/features/dp/time-adjustments/closure-section.tsx`](../../src/features/dp/time-adjustments/closure-section.tsx); rota candidata [`src/app/api/dp/time-recording/closures/[competence]/route.ts`](../../src/app/api/dp/time-recording/closures/%5Bcompetence%5D/route.ts)
- `/api/dp/time-recording/day-corrections` — interface [`src/features/dp/time-adjustments/closure-organization-check.tsx`](../../src/features/dp/time-adjustments/closure-organization-check.tsx); rota candidata [`src/app/api/dp/time-recording/day-corrections/route.ts`](../../src/app/api/dp/time-recording/day-corrections/route.ts)
- `/api/dp/time-recording/employees/` — interface [`src/features/dp/rep-p/my-time-recording-page.tsx`](../../src/features/dp/rep-p/my-time-recording-page.tsx); rota candidata [`src/app/api/dp/time-recording/employees/[employeeUid]/route.ts`](../../src/app/api/dp/time-recording/employees/%5BemployeeUid%5D/route.ts)
- `/api/dp/time-recording/location-access` — interface [`src/features/dp/rep-p/day-detail.tsx`](../../src/features/dp/rep-p/day-detail.tsx); rota candidata [`src/app/api/dp/time-recording/location-access/route.ts`](../../src/app/api/dp/time-recording/location-access/route.ts)
- `/api/dp/time-recording/markings` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/markings/route.ts`](../../src/app/api/dp/time-recording/markings/route.ts)
- `/api/dp/time-recording/markings/` — interface [`src/features/dp/rep-p/my-time-recording-page.tsx`](../../src/features/dp/rep-p/my-time-recording-page.tsx); rota candidata [`src/app/api/dp/time-recording/markings/route.ts`](../../src/app/api/dp/time-recording/markings/route.ts)
- `/api/dp/time-recording/mirrors` — interface [`src/features/dp/rep-p/time-recording-views.tsx`](../../src/features/dp/rep-p/time-recording-views.tsx); rota candidata [`src/app/api/dp/time-recording/mirrors/route.ts`](../../src/app/api/dp/time-recording/mirrors/route.ts)
- `/api/dp/time-recording/mirrors/pdf` — interface [`src/features/dp/time-adjustments/mirror-card.tsx`](../../src/features/dp/time-adjustments/mirror-card.tsx); rota candidata [`src/app/api/dp/time-recording/mirrors/pdf/route.ts`](../../src/app/api/dp/time-recording/mirrors/pdf/route.ts)
- `/api/dp/time-recording/month-view` — interface [`src/features/dp/rep-p/my-time-recording-page.tsx`](../../src/features/dp/rep-p/my-time-recording-page.tsx); rota candidata [`src/app/api/dp/time-recording/month-view/route.ts`](../../src/app/api/dp/time-recording/month-view/route.ts)
- `/api/dp/time-recording/options` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/options/route.ts`](../../src/app/api/dp/time-recording/options/route.ts)
- `/api/dp/time-recording/payroll-finance` — interface [`src/features/dp/time-adjustments/payroll-finance-panel.tsx`](../../src/features/dp/time-adjustments/payroll-finance-panel.tsx); rota candidata [`src/app/api/dp/time-recording/payroll-finance/route.ts`](../../src/app/api/dp/time-recording/payroll-finance/route.ts)
- `/api/dp/time-recording/payslip-reconciliation` — interface [`src/features/dp/time-adjustments/payroll-finance-panel.tsx`](../../src/features/dp/time-adjustments/payroll-finance-panel.tsx); rota candidata [`src/app/api/dp/time-recording/payslip-reconciliation/route.ts`](../../src/app/api/dp/time-recording/payslip-reconciliation/route.ts)
- `/api/dp/time-recording/pending-days` — interface [`src/features/dp/time-review/use-pending-days.ts`](../../src/features/dp/time-review/use-pending-days.ts); rota candidata [`src/app/api/dp/time-recording/pending-days/route.ts`](../../src/app/api/dp/time-recording/pending-days/route.ts)
- `/api/dp/time-recording/receipts/` — interface [`src/features/dp/rep-p/my-time-recording-page.tsx`](../../src/features/dp/rep-p/my-time-recording-page.tsx); rota candidata [`src/app/api/dp/time-recording/receipts/[receiptId]/route.ts`](../../src/app/api/dp/time-recording/receipts/%5BreceiptId%5D/route.ts)
- `/api/dp/time-recording/review-requests/` — interface [`src/features/dp/rep-p/my-time-recording-page.tsx`](../../src/features/dp/rep-p/my-time-recording-page.tsx); rota candidata [`src/app/api/dp/time-recording/review-requests/[requestId]/route.ts`](../../src/app/api/dp/time-recording/review-requests/%5BrequestId%5D/route.ts)
- `/api/dp/time-recording/time-bank` — interface [`src/features/dp/rep-p/my-time-recording-page.tsx`](../../src/features/dp/rep-p/my-time-recording-page.tsx); rota candidata [`src/app/api/dp/time-recording/time-bank/route.ts`](../../src/app/api/dp/time-recording/time-bank/route.ts)
- `/api/financial/inbox/` — interface [`src/features/dp/time-adjustments/payroll-finance-panel.tsx`](../../src/features/dp/time-adjustments/payroll-finance-panel.tsx); rota candidata [`src/app/api/financial/inbox/[id]/route.ts`](../../src/app/api/financial/inbox/%5Bid%5D/route.ts)
- `/api/service-portal/payroll` — interface [`src/features/service-portal/payroll-portal-client.ts`](../../src/features/service-portal/payroll-portal-client.ts); rota candidata [`src/app/api/service-portal/payroll/route.ts`](../../src/app/api/service-portal/payroll/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `actionLogs` — [`src/features/dp/shift-swaps/contract.server.ts`](../../src/features/dp/shift-swaps/contract.server.ts)
- `dp_journeys` — [`src/features/dp/shift-swaps/contract.server.ts`](../../src/features/dp/shift-swaps/contract.server.ts)
- `dp_responsibilityCoverageAudit` — [`src/features/dp/responsibility-coverage/service.server.ts`](../../src/features/dp/responsibility-coverage/service.server.ts)
- `dp_responsibilityCoverages` — [`src/features/dp/responsibility-coverage/service.server.ts`](../../src/features/dp/responsibility-coverage/service.server.ts)
- `dp_responsibilityTasks` — [`src/features/dp/responsibility-coverage/service.server.ts`](../../src/features/dp/responsibility-coverage/service.server.ts)
- `dp_schedules` — [`src/features/dp/shift-swaps/contract.server.ts`](../../src/features/dp/shift-swaps/contract.server.ts)
- `dp_shiftDefinitions` — [`src/features/dp/shift-swaps/contract.server.ts`](../../src/features/dp/shift-swaps/contract.server.ts)
- `dp_shiftReferenceHistory` — [`src/features/dp/shift-swaps/contract.server.ts`](../../src/features/dp/shift-swaps/contract.server.ts)
- `dp_shiftSwapRequests` — [`src/features/dp/shift-swaps/contract.server.ts`](../../src/features/dp/shift-swaps/contract.server.ts)
- `dp_unitGroups` — [`src/features/dp/absences/requests/target.server.ts`](../../src/features/dp/absences/requests/target.server.ts)
- `dp_units` — [`src/features/dp/absences/requests/target.server.ts`](../../src/features/dp/absences/requests/target.server.ts)
- `profiles` — [`src/features/dp/responsibility-coverage/service.server.ts`](../../src/features/dp/responsibility-coverage/service.server.ts)
- `userNotifications` — [`src/features/dp/responsibility-coverage/service.server.ts`](../../src/features/dp/responsibility-coverage/service.server.ts)
- `users` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `app.timeRecording.mark` — [`src/features/dp/rep-p/service.server.ts`](../../src/features/dp/rep-p/service.server.ts)
- `dashboard.collaborator` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dashboard.view` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.collaborators.edit` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.collaborators.ownProfileOnly` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.collaborators.view` — [`src/features/dp/employment-reference/service.server.ts`](../../src/features/dp/employment-reference/service.server.ts)
- `dp.payroll` — [`src/app/dashboard/dp/fechamento/page.tsx`](../../src/app/dashboard/dp/fechamento/page.tsx)
- `dp.payroll.sendToAccountant` — [`src/features/dp/time-bank/service.server.ts`](../../src/features/dp/time-bank/service.server.ts)
- `dp.payroll.view` — [`src/app/dashboard/dp/fechamento/page.tsx`](../../src/app/dashboard/dp/fechamento/page.tsx)
- `dp.payslips.respond` — [`src/features/dp/payroll-cycle/payroll-conversation-queue.tsx`](../../src/features/dp/payroll-cycle/payroll-conversation-queue.tsx)
- `dp.requests.review` — [`src/features/dp/absences/requests/beneficiary.server.ts`](../../src/features/dp/absences/requests/beneficiary.server.ts)
- `dp.responsibilities.manage` — [`src/features/dp/responsibility-coverage/service.server.ts`](../../src/features/dp/responsibility-coverage/service.server.ts)
- `dp.responsibilities.receiveUnassignedAlerts` — [`src/features/dp/responsibility-coverage/service.server.ts`](../../src/features/dp/responsibility-coverage/service.server.ts)
- `dp.rh_role` — [`src/features/hr/lib/employee-document-access-server.ts`](../../src/features/hr/lib/employee-document-access-server.ts)
- `dp.settings.manageTime` — [`src/features/dp/rep-p/location-policy.server.ts`](../../src/features/dp/rep-p/location-policy.server.ts)
- `dp.timeClosure` — [`src/features/dp/rep-p/employee-time-access.server.ts`](../../src/features/dp/rep-p/employee-time-access.server.ts)
- `dp.timeClosure.close` — [`src/app/dashboard/dp/fechamento/page.tsx`](../../src/app/dashboard/dp/fechamento/page.tsx)
- `dp.timeClosure.reopen` — [`src/app/dashboard/dp/fechamento/page.tsx`](../../src/app/dashboard/dp/fechamento/page.tsx)
- `dp.timeRecording.view` — [`src/features/dp/rep-p/employee-time-access.server.ts`](../../src/features/dp/rep-p/employee-time-access.server.ts)
- `dp.view` — [`src/app/dashboard/dp/fechamento/page.tsx`](../../src/app/dashboard/dp/fechamento/page.tsx)
- `financial.expenses.edit` — [`src/features/dp/time-adjustments/payroll-finance.server.ts`](../../src/features/dp/time-adjustments/payroll-finance.server.ts)
- `financial.inbox.view` — [`src/features/dp/time-adjustments/payroll-finance.server.ts`](../../src/features/dp/time-adjustments/payroll-finance.server.ts)
- `settings.manageUsers` — [`src/features/dp/employment-reference/service.server.ts`](../../src/features/dp/employment-reference/service.server.ts)
- `settings.view` — [`src/features/system-notices/core.ts`](../../src/features/system-notices/core.ts)
- `settings.viewSystemNotices` — [`src/features/system-notices/core.ts`](../../src/features/system-notices/core.ts)

## `dre`

Páginas: [`src/app/dashboard/financial/dre/page.tsx`](../../src/app/dashboard/financial/dre/page.tsx).

Arquivos locais percorridos: 62.

Chamadas candidatas encontradas:

- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)
- `/api/financial/dre/cmv-closure` — interface [`src/features/financial/components/dre/cmv-closing-panel.tsx`](../../src/features/financial/components/dre/cmv-closing-panel.tsx); rota candidata [`src/app/api/financial/dre/cmv-closure/route.ts`](../../src/app/api/financial/dre/cmv-closure/route.ts)
- `/api/financial/dre/export` — interface [`src/features/financial/components/dre/dre-export-menu.tsx`](../../src/features/financial/components/dre/dre-export-menu.tsx); rota candidata [`src/app/api/financial/dre/export/route.ts`](../../src/app/api/financial/dre/export/route.ts)
- `/api/financial/dre/source-data` — interface [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx); rota candidata [`src/app/api/financial/dre/source-data/route.ts`](../../src/app/api/financial/dre/source-data/route.ts)
- `/api/financial/dre/stock-cmv` — interface [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx); rota candidata [`src/app/api/financial/dre/stock-cmv/route.ts`](../../src/app/api/financial/dre/stock-cmv/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.dre` — [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx)
- `financial.expenses.create` — [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx)
- `financial.expenses.edit` — [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx)
- `financial.expenses.view` — [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx)
- `financial.personnelCosts.export` — [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx)
- `financial.personnelCosts.view` — [`src/features/financial/pages/dre-page.tsx`](../../src/features/financial/pages/dre-page.tsx)

## `employee-documents`

Páginas: [`src/app/dashboard/collaborator/documents/page.tsx`](../../src/app/dashboard/collaborator/documents/page.tsx), [`src/app/dashboard/documents/collaborators/page.tsx`](../../src/app/dashboard/documents/collaborators/page.tsx).

Arquivos locais percorridos: 50.

Chamadas candidatas encontradas:

- `/api/collaborator/documents` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/collaborator/documents/route.ts`](../../src/app/api/collaborator/documents/route.ts)
- `/api/collaborator/documents/access` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/collaborator/documents/access/route.ts`](../../src/app/api/collaborator/documents/access/route.ts)
- `/api/documents/generated` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/documents/generated/route.ts`](../../src/app/api/documents/generated/route.ts)
- `/api/documents/generated/` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/documents/generated/[id]/route.ts`](../../src/app/api/documents/generated/%5Bid%5D/route.ts)
- `/api/dp/time-recording/markings` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/markings/route.ts`](../../src/app/api/dp/time-recording/markings/route.ts)
- `/api/dp/time-recording/options` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/options/route.ts`](../../src/app/api/dp/time-recording/options/route.ts)
- `/api/dp/time-recording/receipts/` — interface [`src/features/dp/rep-p/use-rep-p-marking.ts`](../../src/features/dp/rep-p/use-rep-p-marking.ts); rota candidata [`src/app/api/dp/time-recording/receipts/[receiptId]/route.ts`](../../src/app/api/dp/time-recording/receipts/%5BreceiptId%5D/route.ts)
- `/api/hr/employee-document-folder-profile` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-document-folder-profile/route.ts`](../../src/app/api/hr/employee-document-folder-profile/route.ts)
- `/api/hr/employee-documents` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/route.ts`](../../src/app/api/hr/employee-documents/route.ts)
- `/api/hr/employee-documents/access` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/access/route.ts`](../../src/app/api/hr/employee-documents/access/route.ts)
- `/api/hr/employee-documents/analyze-upload` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/analyze-upload/route.ts`](../../src/app/api/hr/employee-documents/analyze-upload/route.ts)
- `/api/hr/employee-documents/batches` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/batches/route.ts`](../../src/app/api/hr/employee-documents/batches/route.ts)
- `/api/hr/employee-documents/classification` — interface [`src/features/hr/documents/legacy-document-classification.tsx`](../../src/features/hr/documents/legacy-document-classification.tsx); rota candidata [`src/app/api/hr/employee-documents/classification/route.ts`](../../src/app/api/hr/employee-documents/classification/route.ts)
- `/api/hr/employee-documents/confirm` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/confirm/route.ts`](../../src/app/api/hr/employee-documents/confirm/route.ts)
- `/api/hr/employee-documents/item` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/item/route.ts`](../../src/app/api/hr/employee-documents/item/route.ts)
- `/api/hr/employee-documents/organization` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/organization/route.ts`](../../src/app/api/hr/employee-documents/organization/route.ts)
- `/api/hr/employee-documents/publication` — interface [`src/features/hr/documents/publication-control.tsx`](../../src/features/hr/documents/publication-control.tsx); rota candidata [`src/app/api/hr/employee-documents/publication/route.ts`](../../src/app/api/hr/employee-documents/publication/route.ts)
- `/api/hr/employee-documents/publication-policy` — interface [`src/features/hr/documents/publication-policy-control.tsx`](../../src/features/hr/documents/publication-policy-control.tsx); rota candidata [`src/app/api/hr/employee-documents/publication-policy/route.ts`](../../src/app/api/hr/employee-documents/publication-policy/route.ts)
- `/api/hr/employee-documents/reanalyze` — interface [`src/features/hr/documents/employee-document-intake.tsx`](../../src/features/hr/documents/employee-document-intake.tsx); rota candidata [`src/app/api/hr/employee-documents/reanalyze/route.ts`](../../src/app/api/hr/employee-documents/reanalyze/route.ts)
- `/api/hr/employee-documents/status` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/status/route.ts`](../../src/app/api/hr/employee-documents/status/route.ts)
- `/api/hr/employee-documents/summary` — interface [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx); rota candidata [`src/app/api/hr/employee-documents/summary/route.ts`](../../src/app/api/hr/employee-documents/summary/route.ts)
- `/api/hr/employee-documents/visibility` — interface [`src/features/hr/documents/employee-document-visibility-dialog.tsx`](../../src/features/hr/documents/employee-document-visibility-dialog.tsx); rota candidata [`src/app/api/hr/employee-documents/visibility/route.ts`](../../src/app/api/hr/employee-documents/visibility/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/app/dashboard/collaborator/documents/page.tsx`](../../src/app/dashboard/collaborator/documents/page.tsx)
- `dashboard.view` — [`src/app/dashboard/collaborator/documents/page.tsx`](../../src/app/dashboard/collaborator/documents/page.tsx)
- `dp.collaborators.edit` — [`src/features/documents/central/collaborator-archive.tsx`](../../src/features/documents/central/collaborator-archive.tsx)
- `dp.collaborators.ownProfileOnly` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.collaborators.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `dp.payroll.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.settings.manageTime` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `dp.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.inbox.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `financial.paymentRequests.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.paymentRequests.viewProof` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)
- `financial.view` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `settings.manageUsers` — [`src/features/documents/central/archive-explorer.tsx`](../../src/features/documents/central/archive-explorer.tsx)
- `stock.uniforms.view` — [`src/features/documents/central/context-archive-access.ts`](../../src/features/documents/central/context-archive-access.ts)

## `expenses`

Páginas: [`src/app/dashboard/financial/expenses/new/page.tsx`](../../src/app/dashboard/financial/expenses/new/page.tsx), [`src/app/dashboard/financial/expenses/page.tsx`](../../src/app/dashboard/financial/expenses/page.tsx), [`src/app/dashboard/financial/reconciliation/bank-statements/page.tsx`](../../src/app/dashboard/financial/reconciliation/bank-statements/page.tsx).

Arquivos locais percorridos: 129.

Chamadas candidatas encontradas:

- `/api/financial/data` — interface [`src/features/financial/components/expenses/expense-form.tsx`](../../src/features/financial/components/expenses/expense-form.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)
- `/api/financial/expenses/` — interface [`src/features/financial/components/expenses/expense-boleto-panel.tsx`](../../src/features/financial/components/expenses/expense-boleto-panel.tsx)
- `/api/financial/import-sessions/` — interface [`src/features/financial/pages/import-page.tsx`](../../src/features/financial/pages/import-page.tsx); rota candidata [`src/app/api/financial/import-sessions/[sessionId]/route.ts`](../../src/app/api/financial/import-sessions/%5BsessionId%5D/route.ts)
- `/api/financial/inbox/` — interface [`src/features/financial/components/expenses/expense-form.tsx`](../../src/features/financial/components/expenses/expense-form.tsx); rota candidata [`src/app/api/financial/inbox/[id]/route.ts`](../../src/app/api/financial/inbox/%5Bid%5D/route.ts)
- `/api/financial/payment-requests` — interface [`src/features/financial/components/pay-expense-dialog.tsx`](../../src/features/financial/components/pay-expense-dialog.tsx); rota candidata [`src/app/api/financial/payment-requests/route.ts`](../../src/app/api/financial/payment-requests/route.ts)
- `/api/purchasing/orders` — interface [`src/components/purchase-order-provider.tsx`](../../src/components/purchase-order-provider.tsx)
- `/api/purchasing/orders/` — interface [`src/components/purchase-order-provider.tsx`](../../src/components/purchase-order-provider.tsx)
- `/api/registry/entities` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/entities/` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/tasks` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/route.ts`](../../src/app/api/tasks/route.ts)
- `/api/tasks/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/[taskId]/route.ts`](../../src/app/api/tasks/%5BtaskId%5D/route.ts)
- `/api/tasks/projects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/route.ts`](../../src/app/api/tasks/projects/route.ts)
- `/api/tasks/projects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/[projectId]/route.ts`](../../src/app/api/tasks/projects/%5BprojectId%5D/route.ts)
- `/api/tasks/purchase-receipt-sync` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/purchase-receipt-sync/route.ts`](../../src/app/api/tasks/purchase-receipt-sync/route.ts)
- `/api/tasks/statuses` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/route.ts`](../../src/app/api/tasks/statuses/route.ts)
- `/api/tasks/statuses/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/[statusId]/route.ts`](../../src/app/api/tasks/statuses/%5BstatusId%5D/route.ts)
- `/api/tasks/subprojects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/route.ts`](../../src/app/api/tasks/subprojects/route.ts)
- `/api/tasks/subprojects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/[subprojectId]/route.ts`](../../src/app/api/tasks/subprojects/%5BsubprojectId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `entities` — [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `purchase_financials` — [`src/features/financial/pages/import-page.tsx`](../../src/features/financial/pages/import-page.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.audits` — [`src/features/financial/pages/import-page.tsx`](../../src/features/financial/pages/import-page.tsx)
- `financial.audits.import` — [`src/features/financial/pages/bank-statements-page.tsx`](../../src/features/financial/pages/bank-statements-page.tsx)
- `financial.audits.view` — [`src/features/financial/pages/bank-statements-page.tsx`](../../src/features/financial/pages/bank-statements-page.tsx)
- `financial.cardStatements.view` — [`src/features/financial/pages/expenses-page.tsx`](../../src/features/financial/pages/expenses-page.tsx)
- `financial.cashFlow.view` — [`src/features/financial/budgets/comparison.ts`](../../src/features/financial/budgets/comparison.ts)
- `financial.expenses.create` — [`src/features/financial/components/expenses/expense-form.tsx`](../../src/features/financial/components/expenses/expense-form.tsx)
- `financial.expenses.delete` — [`src/features/financial/pages/expenses-page.tsx`](../../src/features/financial/pages/expenses-page.tsx)
- `financial.expenses.edit` — [`src/features/financial/components/expenses/expense-form.tsx`](../../src/features/financial/components/expenses/expense-form.tsx)
- `financial.expenses.pay` — [`src/features/financial/components/pay-expense-dialog.tsx`](../../src/features/financial/components/pay-expense-dialog.tsx)
- `financial.expenses.view` — [`src/features/financial/components/expenses/expense-invoice-files.tsx`](../../src/features/financial/components/expenses/expense-invoice-files.tsx)
- `financial.inbox.view` — [`src/features/financial/components/expenses/expense-invoice-files.tsx`](../../src/features/financial/components/expenses/expense-invoice-files.tsx)
- `financial.paymentRequests.create` — [`src/features/financial/components/pay-expense-dialog.tsx`](../../src/features/financial/components/pay-expense-dialog.tsx)
- `financial.paymentRequests.view` — [`src/features/financial/components/pay-expense-dialog.tsx`](../../src/features/financial/components/pay-expense-dialog.tsx)
- `financial.personnelCosts.edit` — [`src/features/financial/components/expenses/expense-form.tsx`](../../src/features/financial/components/expenses/expense-form.tsx)
- `financial.personnelCosts.view` — [`src/features/financial/components/expenses/expense-form.tsx`](../../src/features/financial/components/expenses/expense-form.tsx)
- `financial.reconciliation.classifyAdjustments` — [`src/features/financial/components/expenses/expense-financial-summary.tsx`](../../src/features/financial/components/expenses/expense-financial-summary.tsx)
- `financial.settings.manageExpenseDescriptions` — [`src/features/financial/components/expenses/expense-form.tsx`](../../src/features/financial/components/expenses/expense-form.tsx)
- `financial.settings.view` — [`src/features/financial/budgets/comparison.ts`](../../src/features/financial/budgets/comparison.ts)
- `financial.view` — [`src/features/financial/budgets/comparison.ts`](../../src/features/financial/budgets/comparison.ts)
- `registration.entities.edit` — [`src/features/financial/components/pay-expense-dialog.tsx`](../../src/features/financial/components/pay-expense-dialog.tsx)
- `registration.view` — [`src/features/financial/components/pay-expense-dialog.tsx`](../../src/features/financial/components/pay-expense-dialog.tsx)

## `financial-assets`

Páginas: [`src/app/dashboard/financial/assets/page.tsx`](../../src/app/dashboard/financial/assets/page.tsx).

Arquivos locais percorridos: 39.

Chamadas candidatas encontradas:

- `/api/assets` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/route.ts`](../../src/app/api/assets/route.ts)
- `/api/assets/` — interface [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx); rota candidata [`src/app/api/assets/[assetId]/route.ts`](../../src/app/api/assets/%5BassetId%5D/route.ts)
- `/api/assets/categories` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/categories/route.ts`](../../src/app/api/assets/categories/route.ts)
- `/api/assets/upload` — interface [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx); rota candidata [`src/app/api/assets/upload/route.ts`](../../src/app/api/assets/upload/route.ts)
- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `assetCategories` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `assets` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `assets.create` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.edit` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.printLabels` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.transfer` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.view` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)
- `assets.viewHistory` — [`src/components/asset-management.tsx`](../../src/components/asset-management.tsx)

## `financial-inbox`

Páginas: [`src/app/dashboard/documents/financial/page.tsx`](../../src/app/dashboard/documents/financial/page.tsx), [`src/app/dashboard/financial/expenses/inbox/page.tsx`](../../src/app/dashboard/financial/expenses/inbox/page.tsx).

Arquivos locais percorridos: 49.

Chamadas candidatas encontradas:

- `/api/assets/lookup` — interface [`src/features/financial/inbox/invoice-destination-editor.tsx`](../../src/features/financial/inbox/invoice-destination-editor.tsx); rota candidata [`src/app/api/assets/lookup/route.ts`](../../src/app/api/assets/lookup/route.ts)
- `/api/financial/document-counterparties` — interface [`src/features/financial/inbox/document-naming-editor.tsx`](../../src/features/financial/inbox/document-naming-editor.tsx); rota candidata [`src/app/api/financial/document-counterparties/route.ts`](../../src/app/api/financial/document-counterparties/route.ts)
- `/api/financial/inbox` — interface [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx); rota candidata [`src/app/api/financial/inbox/route.ts`](../../src/app/api/financial/inbox/route.ts)
- `/api/financial/inbox/` — interface [`src/features/financial/inbox/document-naming-editor.tsx`](../../src/features/financial/inbox/document-naming-editor.tsx); rota candidata [`src/app/api/financial/inbox/[id]/route.ts`](../../src/app/api/financial/inbox/%5Bid%5D/route.ts)
- `/api/financial/inbox/bulk-review` — interface [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx); rota candidata [`src/app/api/financial/inbox/bulk-review/route.ts`](../../src/app/api/financial/inbox/bulk-review/route.ts)
- `/api/financial/inbox/settings` — interface [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx); rota candidata [`src/app/api/financial/inbox/settings/route.ts`](../../src/app/api/financial/inbox/settings/route.ts)
- `/api/financial/payment-requests/` — interface [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx); rota candidata [`src/app/api/financial/payment-requests/route.ts`](../../src/app/api/financial/payment-requests/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `assets.edit` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `assets.view` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.expenses.create` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.expenses.edit` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.inbox.analyze` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.inbox.deleteFiles` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.inbox.discard` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.inbox.link` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.inbox.view` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.paymentRequests.create` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)
- `financial.paymentRequests.view` — [`src/features/financial/inbox/financial-inbox-page.tsx`](../../src/features/financial/inbox/financial-inbox-page.tsx)

## `financial-overview`

Páginas: [`src/app/dashboard/financial/page.tsx`](../../src/app/dashboard/financial/page.tsx).

Arquivos locais percorridos: 36.

Chamadas candidatas encontradas:

- `/api/dashboard/layouts` — interface [`src/features/management-dashboard/use-layouts.ts`](../../src/features/management-dashboard/use-layouts.ts); rota candidata [`src/app/api/dashboard/layouts/route.ts`](../../src/app/api/dashboard/layouts/route.ts)
- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.dashboard` — [`src/features/financial/pages/financial-dashboard-page.tsx`](../../src/features/financial/pages/financial-dashboard-page.tsx)

## `forms`

Páginas: [`src/app/dashboard/forms/[id]/page.tsx`](../../src/app/dashboard/forms/%5Bid%5D/page.tsx), [`src/app/dashboard/forms/[id]/view/page.tsx`](../../src/app/dashboard/forms/%5Bid%5D/view/page.tsx), [`src/app/dashboard/forms/mine/page.tsx`](../../src/app/dashboard/forms/mine/page.tsx), [`src/app/dashboard/forms/models/[modelId]/page.tsx`](../../src/app/dashboard/forms/models/%5BmodelId%5D/page.tsx), [`src/app/dashboard/forms/models/new/page.tsx`](../../src/app/dashboard/forms/models/new/page.tsx), [`src/app/dashboard/forms/page.tsx`](../../src/app/dashboard/forms/page.tsx).

Arquivos locais percorridos: 42.

Chamadas candidatas encontradas:

- `/api/forms/analytics/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts)
- `/api/forms/analytics/admin/aggregates/recompute` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/aggregates/recompute/route.ts`](../../src/app/api/forms/analytics/admin/aggregates/recompute/route.ts)
- `/api/forms/analytics/admin/privacy/anonymize-due` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts`](../../src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts)
- `/api/forms/analytics/admin/privacy/backfill` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/privacy/backfill/route.ts`](../../src/app/api/forms/analytics/admin/privacy/backfill/route.ts)
- `/api/forms/analytics/admin/reprocess/execute` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/reprocess/execute/route.ts`](../../src/app/api/forms/analytics/admin/reprocess/execute/route.ts)
- `/api/forms/analytics/admin/reprocess/simulate` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/admin/reprocess/simulate/route.ts`](../../src/app/api/forms/analytics/admin/reprocess/simulate/route.ts)
- `/api/forms/analytics/jobs/anonymize-due` — interface [`src/components/forms/forms-dashboard-shell.tsx`](../../src/components/forms/forms-dashboard-shell.tsx); rota candidata [`src/app/api/forms/analytics/jobs/anonymize-due/route.ts`](../../src/app/api/forms/analytics/jobs/anonymize-due/route.ts)
- `/api/forms/analytics/jobs/recompute-daily` — interface [`src/components/forms/forms-dashboard-shell.tsx`](../../src/components/forms/forms-dashboard-shell.tsx); rota candidata [`src/app/api/forms/analytics/jobs/recompute-daily/route.ts`](../../src/app/api/forms/analytics/jobs/recompute-daily/route.ts)
- `/api/forms/analytics/occurrences` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/occurrences/route.ts`](../../src/app/api/forms/analytics/occurrences/route.ts)
- `/api/forms/analytics/occurrences/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/occurrences/[occurrenceId]/route.ts`](../../src/app/api/forms/analytics/occurrences/%5BoccurrenceId%5D/route.ts)
- `/api/forms/analytics/retention-policies` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/retention-policies/route.ts`](../../src/app/api/forms/analytics/retention-policies/route.ts)
- `/api/forms/analytics/retention-policies/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/retention-policies/[policyId]/route.ts`](../../src/app/api/forms/analytics/retention-policies/%5BpolicyId%5D/route.ts)
- `/api/forms/analytics/seed` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/seed/route.ts`](../../src/app/api/forms/analytics/seed/route.ts)
- `/api/forms/analytics/summary` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/analytics/summary/route.ts`](../../src/app/api/forms/analytics/summary/route.ts)
- `/api/forms/bootstrap` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/bootstrap/route.ts`](../../src/app/api/forms/bootstrap/route.ts)
- `/api/forms/executions` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/executions/route.ts`](../../src/app/api/forms/executions/route.ts)
- `/api/forms/executions/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/executions/[executionId]/route.ts`](../../src/app/api/forms/executions/%5BexecutionId%5D/route.ts)
- `/api/forms/models` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/models/route.ts`](../../src/app/api/forms/models/route.ts)
- `/api/forms/models/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/models/[modelId]/route.ts`](../../src/app/api/forms/models/%5BmodelId%5D/route.ts)
- `/api/forms/projects` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/projects/route.ts`](../../src/app/api/forms/projects/route.ts)
- `/api/forms/projects/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/projects/[projectId]/route.ts`](../../src/app/api/forms/projects/%5BprojectId%5D/route.ts)
- `/api/forms/scheduler` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/scheduler/route.ts`](../../src/app/api/forms/scheduler/route.ts)
- `/api/forms/subtypes` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/subtypes/route.ts`](../../src/app/api/forms/subtypes/route.ts)
- `/api/forms/subtypes/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/subtypes/[subtypeId]/route.ts`](../../src/app/api/forms/subtypes/%5BsubtypeId%5D/route.ts)
- `/api/forms/templates` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/templates/route.ts`](../../src/app/api/forms/templates/route.ts)
- `/api/forms/templates/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/templates/[templateId]/route.ts`](../../src/app/api/forms/templates/%5BtemplateId%5D/route.ts)
- `/api/forms/types` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/types/route.ts`](../../src/app/api/forms/types/route.ts)
- `/api/forms/types/` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/types/[typeId]/route.ts`](../../src/app/api/forms/types/%5BtypeId%5D/route.ts)
- `/api/forms/upload` — interface [`src/features/forms/lib/client.ts`](../../src/features/forms/lib/client.ts); rota candidata [`src/app/api/forms/upload/route.ts`](../../src/app/api/forms/upload/route.ts)

## `goals`

Páginas: [`src/app/dashboard/goals/analysis/page.tsx`](../../src/app/dashboard/goals/analysis/page.tsx), [`src/app/dashboard/goals/guide/page.tsx`](../../src/app/dashboard/goals/guide/page.tsx), [`src/app/dashboard/goals/registration/page.tsx`](../../src/app/dashboard/goals/registration/page.tsx), [`src/app/dashboard/goals/tracking/page.tsx`](../../src/app/dashboard/goals/tracking/page.tsx).

Arquivos locais percorridos: 66.

Chamadas candidatas encontradas:

- `/api/ai/analyze-goals` — interface [`src/components/goals-tracking-dashboard.tsx`](../../src/components/goals-tracking-dashboard.tsx); rota candidata [`src/app/api/ai/analyze-goals/route.ts`](../../src/app/api/ai/analyze-goals/route.ts)
- `/api/catalogo` — interface [`src/components/product-simulation-category-provider.tsx`](../../src/components/product-simulation-category-provider.tsx); rota candidata [`src/app/api/catalogo/route.ts`](../../src/app/api/catalogo/route.ts)
- `/api/dp/schedules/` — interface [`src/features/dp/schedules/client.ts`](../../src/features/dp/schedules/client.ts); rota candidata [`src/app/api/dp/schedules/[scheduleId]/route.ts`](../../src/app/api/dp/schedules/%5BscheduleId%5D/route.ts)
- `/api/dp/schedules/manual-journey` — interface [`src/features/dp/schedules/client.ts`](../../src/features/dp/schedules/client.ts); rota candidata [`src/app/api/dp/schedules/manual-journey/route.ts`](../../src/app/api/dp/schedules/manual-journey/route.ts)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `channels` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `dp_schedules` — [`src/hooks/use-dp-shifts.ts`](../../src/hooks/use-dp-shifts.ts)
- `goalMethodConfigs` — [`src/hooks/use-goal-method-configs.ts`](../../src/hooks/use-goal-method-configs.ts)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `priceOverrides` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `productSimulationCategories` — [`src/components/product-simulation-category-provider.tsx`](../../src/components/product-simulation-category-provider.tsx)
- `productSimulationItems` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)
- `productSimulations` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `settings` — [`src/components/company-settings-provider.tsx`](../../src/components/company-settings-provider.tsx)
- `simulationPriceHistory` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)
- `users` — [`src/components/goals-tracking-dashboard.tsx`](../../src/components/goals-tracking-dashboard.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/app/dashboard/goals/guide/page.tsx`](../../src/app/dashboard/goals/guide/page.tsx)
- `dashboard.view` — [`src/app/dashboard/goals/guide/page.tsx`](../../src/app/dashboard/goals/guide/page.tsx)
- `goals.manage` — [`src/app/dashboard/goals/registration/page.tsx`](../../src/app/dashboard/goals/registration/page.tsx)
- `goals.view` — [`src/app/dashboard/goals/analysis/page.tsx`](../../src/app/dashboard/goals/analysis/page.tsx)
- `settings.manageUsers` — [`src/components/goals-history-view.tsx`](../../src/components/goals-history-view.tsx)

## `help`

Páginas: [`src/app/dashboard/help/page.tsx`](../../src/app/dashboard/help/page.tsx).

Arquivos locais percorridos: 4.

Nenhuma string de API encontrada no percurso estático; investigar chamadas indiretas, ações de servidor e SDKs.

## `hr-integration`

Páginas: [`src/app/dashboard/hr/recruitment/integration/page.tsx`](../../src/app/dashboard/hr/recruitment/integration/page.tsx).

Arquivos locais percorridos: 52.

Chamadas candidatas encontradas:

- `/api/documents/generate` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/documents/generate/route.ts`](../../src/app/api/documents/generate/route.ts)
- `/api/hr/applications/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `/api/hr/aso-clinics` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/aso-clinics/route.ts`](../../src/app/api/hr/aso-clinics/route.ts)
- `/api/hr/bootstrap` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/bootstrap/route.ts`](../../src/app/api/hr/bootstrap/route.ts)
- `/api/hr/candidates` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/candidates/route.ts`](../../src/app/api/hr/candidates/route.ts)
- `/api/hr/candidates/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/candidates/[id]/route.ts`](../../src/app/api/hr/candidates/%5Bid%5D/route.ts)
- `/api/hr/departments` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/route.ts`](../../src/app/api/hr/departments/route.ts)
- `/api/hr/departments/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/[departmentId]/route.ts`](../../src/app/api/hr/departments/%5BdepartmentId%5D/route.ts)
- `/api/hr/functions` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/route.ts`](../../src/app/api/hr/functions/route.ts)
- `/api/hr/functions/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/functions/[functionId]/route.ts`](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts)
- `/api/hr/integration-templates` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/integration-templates/route.ts`](../../src/app/api/hr/integration-templates/route.ts)
- `/api/hr/integration-templates/` — interface [`src/features/hr/integration/client.ts`](../../src/features/hr/integration/client.ts); rota candidata [`src/app/api/hr/integration-templates/[templateId]/route.ts`](../../src/app/api/hr/integration-templates/%5BtemplateId%5D/route.ts)
- `/api/hr/integrations/pdvlegal/catalog` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/integrations/pdvlegal/catalog/route.ts`](../../src/app/api/hr/integrations/pdvlegal/catalog/route.ts)
- `/api/hr/login-access` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/route.ts`](../../src/app/api/hr/login-access/route.ts)
- `/api/hr/login-access/audit` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/audit/route.ts`](../../src/app/api/hr/login-access/audit/route.ts)
- `/api/hr/onboarding` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/onboarding/route.ts`](../../src/app/api/hr/onboarding/route.ts)
- `/api/hr/onboarding/` — interface [`src/components/hr/recruitment/onboarding-form-preview.tsx`](../../src/components/hr/recruitment/onboarding-form-preview.tsx); rota candidata [`src/app/api/hr/onboarding/[id]/route.ts`](../../src/app/api/hr/onboarding/%5Bid%5D/route.ts)
- `/api/hr/onboarding/access-catalog` — interface [`src/features/hr/onboarding-pj/detail-panel.tsx`](../../src/features/hr/onboarding-pj/detail-panel.tsx); rota candidata [`src/app/api/hr/onboarding/access-catalog/route.ts`](../../src/app/api/hr/onboarding/access-catalog/route.ts)
- `/api/hr/openings` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/openings/route.ts`](../../src/app/api/hr/openings/route.ts)
- `/api/hr/openings/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/openings/[id]/route.ts`](../../src/app/api/hr/openings/%5Bid%5D/route.ts)
- `/api/hr/recruitment/bank-decision` — interface [`src/components/hr/recruitment/role-bank.tsx`](../../src/components/hr/recruitment/role-bank.tsx); rota candidata [`src/app/api/hr/recruitment/bank-decision/route.ts`](../../src/app/api/hr/recruitment/bank-decision/route.ts)
- `/api/hr/recruitment/forms/talent-pool` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/recruitment/forms/talent-pool/route.ts`](../../src/app/api/hr/recruitment/forms/talent-pool/route.ts)
- `/api/hr/roles` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/route.ts`](../../src/app/api/hr/roles/route.ts)
- `/api/hr/roles/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/roles/[roleId]/route.ts`](../../src/app/api/hr/roles/%5BroleId%5D/route.ts)
- `/api/hr/upload` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/upload/route.ts`](../../src/app/api/hr/upload/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.edit` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `dp.collaborators.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `dp.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.manage` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.pipeline.manage` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.pipeline.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `settings.manageUsers` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)

## `inventory-conversion`

Páginas: [`src/app/dashboard/inventory/page.tsx`](../../src/app/dashboard/inventory/page.tsx).

Arquivos locais percorridos: 11.

Chamadas candidatas encontradas:

- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)

## `measure-conversion`

Páginas: [`src/app/dashboard/conversions/page.tsx`](../../src/app/dashboard/conversions/page.tsx).

Arquivos locais percorridos: 7.

Nenhuma string de API encontrada no percurso estático; investigar chamadas indiretas, ações de servidor e SDKs.

## `month-closing`

Páginas: [`src/app/dashboard/financial/month-closing/expenses/page.tsx`](../../src/app/dashboard/financial/month-closing/expenses/page.tsx), [`src/app/dashboard/financial/month-closing/page.tsx`](../../src/app/dashboard/financial/month-closing/page.tsx).

Arquivos locais percorridos: 22.

Chamadas candidatas encontradas:

- `/api/financial/month-closing` — interface [`src/features/financial/month-closing/use-month-closing.ts`](../../src/features/financial/month-closing/use-month-closing.ts); rota candidata [`src/app/api/financial/month-closing/route.ts`](../../src/app/api/financial/month-closing/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.monthClosings.view` — [`src/features/financial/month-closing/use-month-closing.ts`](../../src/features/financial/month-closing/use-month-closing.ts)
- `financial.view` — [`src/features/financial/month-closing/use-month-closing.ts`](../../src/features/financial/month-closing/use-month-closing.ts)

## `operations`

Páginas: [`src/app/dashboard/operations/page.tsx`](../../src/app/dashboard/operations/page.tsx).

Arquivos locais percorridos: 72.

Chamadas candidatas encontradas:

- `/api/dashboard/layouts` — interface [`src/features/management-dashboard/use-layouts.ts`](../../src/features/management-dashboard/use-layouts.ts); rota candidata [`src/app/api/dashboard/layouts/route.ts`](../../src/app/api/dashboard/layouts/route.ts)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/stock-audit` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/registry/stock-audit/` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/stock/count-sessions` — interface [`src/components/audit-dashboard.tsx`](../../src/components/audit-dashboard.tsx); rota candidata [`src/app/api/stock/count-sessions/route.ts`](../../src/app/api/stock/count-sessions/route.ts)
- `/api/stock/replenishment-policy` — interface [`src/hooks/use-replenishment-policy.ts`](../../src/hooks/use-replenishment-policy.ts); rota candidata [`src/app/api/stock/replenishment-policy/route.ts`](../../src/app/api/stock/replenishment-policy/route.ts)
- `/api/stock/reposition-activities` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/route.ts`](../../src/app/api/stock/reposition-activities/route.ts)
- `/api/stock/reposition-activities/` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/[activityId]/route.ts`](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts)
- `/api/stock/return-requests` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/route.ts`](../../src/app/api/stock/return-requests/route.ts)
- `/api/stock/return-requests/` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/[requestId]/route.ts`](../../src/app/api/stock/return-requests/%5BrequestId%5D/route.ts)
- `/api/tasks` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/route.ts`](../../src/app/api/tasks/route.ts)
- `/api/tasks/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/[taskId]/route.ts`](../../src/app/api/tasks/%5BtaskId%5D/route.ts)
- `/api/tasks/projects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/route.ts`](../../src/app/api/tasks/projects/route.ts)
- `/api/tasks/projects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/[projectId]/route.ts`](../../src/app/api/tasks/projects/%5BprojectId%5D/route.ts)
- `/api/tasks/purchase-receipt-sync` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/purchase-receipt-sync/route.ts`](../../src/app/api/tasks/purchase-receipt-sync/route.ts)
- `/api/tasks/statuses` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/route.ts`](../../src/app/api/tasks/statuses/route.ts)
- `/api/tasks/statuses/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/[statusId]/route.ts`](../../src/app/api/tasks/statuses/%5BstatusId%5D/route.ts)
- `/api/tasks/subprojects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/route.ts`](../../src/app/api/tasks/subprojects/route.ts)
- `/api/tasks/subprojects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/[subprojectId]/route.ts`](../../src/app/api/tasks/subprojects/%5BsubprojectId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `consumptionReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)
- `returnRequests` — [`src/components/return-request-provider.tsx`](../../src/components/return-request-provider.tsx)
- `salesReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `stockAuditSessions` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.view` — [`src/app/dashboard/operations/page.tsx`](../../src/app/dashboard/operations/page.tsx)
- `reposition.prepareDispatch` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.receive` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.view` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.analysis.consumption` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `stock.audit.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `stock.returns.updateStatus` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.approve` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.perform` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

## `organization`

Páginas: [`src/app/dashboard/hr/org-chart/page.tsx`](../../src/app/dashboard/hr/org-chart/page.tsx).

Arquivos locais percorridos: 8.

Chamadas candidatas encontradas:

- `/api/hr/bootstrap` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/bootstrap/route.ts`](../../src/app/api/hr/bootstrap/route.ts)
- `/api/hr/departments` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/route.ts`](../../src/app/api/hr/departments/route.ts)
- `/api/hr/departments/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/[departmentId]/route.ts`](../../src/app/api/hr/departments/%5BdepartmentId%5D/route.ts)
- `/api/hr/functions` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/route.ts`](../../src/app/api/hr/functions/route.ts)
- `/api/hr/functions/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/[functionId]/route.ts`](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts)
- `/api/hr/login-access` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/route.ts`](../../src/app/api/hr/login-access/route.ts)
- `/api/hr/login-access/audit` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/audit/route.ts`](../../src/app/api/hr/login-access/audit/route.ts)
- `/api/hr/roles` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/route.ts`](../../src/app/api/hr/roles/route.ts)
- `/api/hr/roles/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/[roleId]/route.ts`](../../src/app/api/hr/roles/%5BroleId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.edit` — [`src/hooks/use-hr-bootstrap.ts`](../../src/hooks/use-hr-bootstrap.ts)
- `dp.collaborators.terminate` — [`src/hooks/use-hr-bootstrap.ts`](../../src/hooks/use-hr-bootstrap.ts)
- `dp.view` — [`src/hooks/use-hr-bootstrap.ts`](../../src/hooks/use-hr-bootstrap.ts)
- `settings.manageUsers` — [`src/hooks/use-hr-bootstrap.ts`](../../src/hooks/use-hr-bootstrap.ts)

## `payment-requests`

Páginas: [`src/app/dashboard/financial/expenses/authorizations/page.tsx`](../../src/app/dashboard/financial/expenses/authorizations/page.tsx).

Arquivos locais percorridos: 42.

Chamadas candidatas encontradas:

- `/api/financial/inbox/` — interface [`src/features/financial/payment-requests/payment-requests-page.tsx`](../../src/features/financial/payment-requests/payment-requests-page.tsx); rota candidata [`src/app/api/financial/inbox/[id]/route.ts`](../../src/app/api/financial/inbox/%5Bid%5D/route.ts)
- `/api/financial/payment-requests/` — interface [`src/features/financial/payment-requests/payment-requests-page.tsx`](../../src/features/financial/payment-requests/payment-requests-page.tsx); rota candidata [`src/app/api/financial/payment-requests/route.ts`](../../src/app/api/financial/payment-requests/route.ts)
- `/api/financial/payment-requests/history` — interface [`src/features/financial/payment-requests/payment-requests-page.tsx`](../../src/features/financial/payment-requests/payment-requests-page.tsx); rota candidata [`src/app/api/financial/payment-requests/history/route.ts`](../../src/app/api/financial/payment-requests/history/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `entities` — [`src/features/financial/payment-requests/purchase-supplier-pix.server.ts`](../../src/features/financial/payment-requests/purchase-supplier-pix.server.ts)
- `purchase_orders` — [`src/features/financial/payment-requests/purchase-supplier-pix.server.ts`](../../src/features/financial/payment-requests/purchase-supplier-pix.server.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `financial.inbox.analyze` — [`src/features/financial/payment-requests/payment-requests-page.tsx`](../../src/features/financial/payment-requests/payment-requests-page.tsx)
- `financial.inbox.link` — [`src/features/financial/payment-requests/payment-requests-page.tsx`](../../src/features/financial/payment-requests/payment-requests-page.tsx)
- `financial.inbox.view` — [`src/features/financial/payment-requests/payment-requests-page.tsx`](../../src/features/financial/payment-requests/payment-requests-page.tsx)
- `financial.paymentRequests` — [`src/features/financial/payment-requests/payment-requests-page.tsx`](../../src/features/financial/payment-requests/payment-requests-page.tsx)

## `pdv-sync`

Páginas: [`src/app/dashboard/settings/pdv-sync/page.tsx`](../../src/app/dashboard/settings/pdv-sync/page.tsx).

Arquivos locais percorridos: 15.

Nenhuma string de API encontrada no percurso estático; investigar chamadas indiretas, ações de servidor e SDKs.

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `settings.view` — [`src/app/dashboard/settings/pdv-sync/page.tsx`](../../src/app/dashboard/settings/pdv-sync/page.tsx)

## `people-access`

Páginas: [`src/app/dashboard/dp/collaborators/[userId]/edit/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/edit/page.tsx), [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx), [`src/app/dashboard/dp/collaborators/page.tsx`](../../src/app/dashboard/dp/collaborators/page.tsx), [`src/app/dashboard/dp/prestadores/page.tsx`](../../src/app/dashboard/dp/prestadores/page.tsx), [`src/app/dashboard/users/inactive/page.tsx`](../../src/app/dashboard/users/inactive/page.tsx).

Arquivos locais percorridos: 131.

Chamadas candidatas encontradas:

- `/api/audit/log` — interface [`src/features/audit/client.ts`](../../src/features/audit/client.ts); rota candidata [`src/app/api/audit/log/route.ts`](../../src/app/api/audit/log/route.ts)
- `/api/audit/logs` — interface [`src/features/audit/client.ts`](../../src/features/audit/client.ts); rota candidata [`src/app/api/audit/logs/route.ts`](../../src/app/api/audit/logs/route.ts)
- `/api/dp/service-providers` — interface [`src/features/service-portal/admin-panel.tsx`](../../src/features/service-portal/admin-panel.tsx); rota candidata [`src/app/api/dp/service-providers/route.ts`](../../src/app/api/dp/service-providers/route.ts)
- `/api/dp/service-providers/closures` — interface [`src/features/service-portal/closure-release-panel.tsx`](../../src/features/service-portal/closure-release-panel.tsx); rota candidata [`src/app/api/dp/service-providers/closures/route.ts`](../../src/app/api/dp/service-providers/closures/route.ts)
- `/api/hr/bootstrap` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/bootstrap/route.ts`](../../src/app/api/hr/bootstrap/route.ts)
- `/api/hr/collaborators/` — interface [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `/api/hr/departments` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/route.ts`](../../src/app/api/hr/departments/route.ts)
- `/api/hr/departments/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/[departmentId]/route.ts`](../../src/app/api/hr/departments/%5BdepartmentId%5D/route.ts)
- `/api/hr/functions` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/route.ts`](../../src/app/api/hr/functions/route.ts)
- `/api/hr/functions/` — interface [`src/features/hr/compensation/salary-history-view.tsx`](../../src/features/hr/compensation/salary-history-view.tsx); rota candidata [`src/app/api/hr/functions/[functionId]/route.ts`](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts)
- `/api/hr/integrations/pdvlegal/catalog` — interface [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx); rota candidata [`src/app/api/hr/integrations/pdvlegal/catalog/route.ts`](../../src/app/api/hr/integrations/pdvlegal/catalog/route.ts)
- `/api/hr/login-access` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/route.ts`](../../src/app/api/hr/login-access/route.ts)
- `/api/hr/login-access/audit` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/audit/route.ts`](../../src/app/api/hr/login-access/audit/route.ts)
- `/api/hr/roles` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/route.ts`](../../src/app/api/hr/roles/route.ts)
- `/api/hr/roles/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/[roleId]/route.ts`](../../src/app/api/hr/roles/%5BroleId%5D/route.ts)
- `/api/hr/terminations` — interface [`src/features/hr/termination/client.ts`](../../src/features/hr/termination/client.ts); rota candidata [`src/app/api/hr/terminations/route.ts`](../../src/app/api/hr/terminations/route.ts)
- `/api/rh/employee-profile/` — interface [`src/features/hr/compensation/salary-history-view.tsx`](../../src/features/hr/compensation/salary-history-view.tsx); rota candidata [`src/app/api/rh/employee-profile/[employeeId]/route.ts`](../../src/app/api/rh/employee-profile/%5BemployeeId%5D/route.ts)
- `/api/rh/field-map` — interface [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx); rota candidata [`src/app/api/rh/field-map/route.ts`](../../src/app/api/rh/field-map/route.ts)
- `/api/rh/field-visibility` — interface [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx); rota candidata [`src/app/api/rh/field-visibility/route.ts`](../../src/app/api/rh/field-visibility/route.ts)
- `/api/settings/inter-notification-recipient` — interface [`src/components/user-management.tsx`](../../src/components/user-management.tsx); rota candidata [`src/app/api/settings/inter-notification-recipient/route.ts`](../../src/app/api/settings/inter-notification-recipient/route.ts)
- `/api/uniforms` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/route.ts`](../../src/app/api/uniforms/route.ts)
- `/api/uniforms/deliver` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/deliver/route.ts`](../../src/app/api/uniforms/deliver/route.ts)
- `/api/uniforms/exchange` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/exchange/route.ts`](../../src/app/api/uniforms/exchange/route.ts)
- `/api/uniforms/return` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/return/route.ts`](../../src/app/api/uniforms/return/route.ts)
- `/api/uniforms/terms/` — interface [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx); rota candidata [`src/app/api/uniforms/terms/[id]/route.ts`](../../src/app/api/uniforms/terms/%5Bid%5D/route.ts)
- `/api/users/` — interface [`src/components/collaborator-assets.tsx`](../../src/components/collaborator-assets.tsx); rota candidata [`src/app/api/users/[userId]/route.ts`](../../src/app/api/users/%5BuserId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `dp_units` — [`src/features/dp/responsibility-coverage/time-access.server.ts`](../../src/features/dp/responsibility-coverage/time-access.server.ts)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `app.goals.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.localPurchase.register` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.localPurchase.stockEntry` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.pepperReviews.respond` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.reposition.receive` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.requests.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.schedule.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.schedule.viewAllUnits` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.signage.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.stockCount.perform` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.timeRecording.mark` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.printLabels` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.retire` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.transfer` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.viewHistory` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.export` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.audit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.collaborator` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.operational` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.technicalSheets` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.collaborators.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.collaborators.edit` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.collaborators.ownProfileOnly` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.collaborators.syncProfile` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.collaborators.terminate` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.collaborators.view` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.diarists.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.approveStatement` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.bindIdentity` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.confirmRubrics` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.handoffFinance` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.manageContacts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.releaseReceipts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.reviewReceipts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.sendCorrections` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.sendToAccountant` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payslips.respond` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.requests.review` — [`src/app/dashboard/dp/prestadores/page.tsx`](../../src/app/dashboard/dp/prestadores/page.tsx)
- `dp.requests.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.responsibilities.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.responsibilities.receiveUnassignedAlerts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.rh.can_view_salary` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.schedules.assignExternal` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.export` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.publish` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.publishBizneo` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageAbsences` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageCalendars` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageFieldVisibility` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageShifts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageTime` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageUnits` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.timeClosure` — [`src/features/dp/rep-p/employee-time-access.server.ts`](../../src/features/dp/rep-p/employee-time-access.server.ts)
- `dp.timeClosure.close` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.timeClosure.reopen` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.timeRecording.readLocation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.timeRecording.view` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `dp.vacation.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.vacation.manageSettings` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.vacation.request` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.vacation.viewAll` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.effectuate` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.ignore` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.import` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.audit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.close` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.import` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.reconcile` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.adjustExpected` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.reopen` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.resync` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.adjust` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.cancel` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.issue` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashFlow.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashFlow.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.dashboard` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.dre` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.pay` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.analyze` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.deleteFiles` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.discard` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.link` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.interIntegration.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.monthClosings.close` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.monthClosings.reopen` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.monthClosings.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.authorize` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.refresh` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.submit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.viewProof` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.personnelCosts.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.personnelCosts.export` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.personnelCosts.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.administer` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.classifyAdjustments` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.confirm` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.correct` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.manageAccountPlans` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.manageBankAccounts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.manageBudgets` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.manageExpenseDescriptions` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.manageImportAliases` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.manageResultCenters` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.create_projects` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.manage_templates` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.view_all_projects` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.view_analytics` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `goals.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `goals.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `help.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.companyDocuments.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.companyDocuments.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.consents.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.consents.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.signatures.send` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.signatures.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.templates.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.templates.publish` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.templates.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `itemRequests.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `itemRequests.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `notifications.pepperPending` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `pricing.manageParameters` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `pricing.simulate` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `pricing.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.cancelPurchase` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.createPurchase` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.createQuotation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.finalizeQuotation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.manageBaseItems` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.manageFinancialLink` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.receivePurchase` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.revertPurchaseStage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `recruitment.manage` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)
- `recruitment.pipeline.manage` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)
- `registration.baseProducts.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.baseProducts.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.baseProducts.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.entities.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.entities.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.entities.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.items.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.items.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.items.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.cancel` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.finalize` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.prepareDispatch` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.receive` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.manageKiosks` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.manageLabels` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.manageProfiles` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.managePublicBio` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.manageUsers` — [`src/app/dashboard/dp/collaborators/[userId]/page.tsx`](../../src/app/dashboard/dp/collaborators/%5BuserId%5D/page.tsx)
- `settings.view` — [`src/components/inactive-users-screen.tsx`](../../src/components/inactive-users-screen.tsx)
- `settings.viewAiCosts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.viewSystemNotices` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `signage.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `signage.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.consumption` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.projection` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.restock` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.valuation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.audit.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.audit.start` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.audit.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.conversions.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.addLot` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.editLot` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.transfer` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.viewHistory` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.writeDown` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.deleteHistory` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.suggest` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.updateStatus` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.perform` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.requestItem` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.uniforms.deliver` — [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx)
- `stock.uniforms.return` — [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx)
- `stock.uniforms.view` — [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx)
- `stock.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `tasks.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `tasks.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)

## `platform-home`

Páginas: [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx).

Arquivos locais percorridos: 71.

Chamadas candidatas encontradas:

- `/api/dashboard/layouts` — interface [`src/features/management-dashboard/use-layouts.ts`](../../src/features/management-dashboard/use-layouts.ts); rota candidata [`src/app/api/dashboard/layouts/route.ts`](../../src/app/api/dashboard/layouts/route.ts)
- `/api/dp/schedules/` — interface [`src/features/dp/schedules/client.ts`](../../src/features/dp/schedules/client.ts); rota candidata [`src/app/api/dp/schedules/[scheduleId]/route.ts`](../../src/app/api/dp/schedules/%5BscheduleId%5D/route.ts)
- `/api/dp/schedules/manual-journey` — interface [`src/features/dp/schedules/client.ts`](../../src/features/dp/schedules/client.ts); rota candidata [`src/app/api/dp/schedules/manual-journey/route.ts`](../../src/app/api/dp/schedules/manual-journey/route.ts)
- `/api/financial/data` — interface [`src/features/financial/hooks/use-financial-collection.tsx`](../../src/features/financial/hooks/use-financial-collection.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)
- `/api/goals/employee-goals` — interface [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx); rota candidata [`src/app/api/goals/employee-goals/route.ts`](../../src/app/api/goals/employee-goals/route.ts)
- `/api/goals/periods/` — interface [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/stock-audit` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/registry/stock-audit/` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/stock/replenishment-policy` — interface [`src/hooks/use-replenishment-policy.ts`](../../src/hooks/use-replenishment-policy.ts); rota candidata [`src/app/api/stock/replenishment-policy/route.ts`](../../src/app/api/stock/replenishment-policy/route.ts)
- `/api/stock/reposition-activities` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/route.ts`](../../src/app/api/stock/reposition-activities/route.ts)
- `/api/stock/reposition-activities/` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/[activityId]/route.ts`](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts)
- `/api/stock/return-requests` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/route.ts`](../../src/app/api/stock/return-requests/route.ts)
- `/api/stock/return-requests/` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/[requestId]/route.ts`](../../src/app/api/stock/return-requests/%5BrequestId%5D/route.ts)
- `/api/tasks` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/route.ts`](../../src/app/api/tasks/route.ts)
- `/api/tasks/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/[taskId]/route.ts`](../../src/app/api/tasks/%5BtaskId%5D/route.ts)
- `/api/tasks/projects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/route.ts`](../../src/app/api/tasks/projects/route.ts)
- `/api/tasks/projects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/[projectId]/route.ts`](../../src/app/api/tasks/projects/%5BprojectId%5D/route.ts)
- `/api/tasks/purchase-receipt-sync` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/purchase-receipt-sync/route.ts`](../../src/app/api/tasks/purchase-receipt-sync/route.ts)
- `/api/tasks/statuses` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/route.ts`](../../src/app/api/tasks/statuses/route.ts)
- `/api/tasks/statuses/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/[statusId]/route.ts`](../../src/app/api/tasks/statuses/%5BstatusId%5D/route.ts)
- `/api/tasks/subprojects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/route.ts`](../../src/app/api/tasks/subprojects/route.ts)
- `/api/tasks/subprojects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/[subprojectId]/route.ts`](../../src/app/api/tasks/subprojects/%5BsubprojectId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `consumptionReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `dp_schedules` — [`src/hooks/use-dp-shifts.ts`](../../src/hooks/use-dp-shifts.ts)
- `employeeGoals` — [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `goalPeriods` — [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `goalTemplates` — [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `returnRequests` — [`src/components/return-request-provider.tsx`](../../src/components/return-request-provider.tsx)
- `salesReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `stockAuditSessions` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dashboard.collaborator` — [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx)
- `dashboard.operational` — [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx)
- `dashboard.view` — [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx)
- `financial.view` — [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx)
- `reposition.prepareDispatch` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.receive` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.view` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.analysis.consumption` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `stock.analysis.restock` — [`src/app/dashboard/page.tsx`](../../src/app/dashboard/page.tsx)
- `stock.audit.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `stock.returns.updateStatus` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.approve` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.perform` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

## `pricing`

Páginas: [`src/app/dashboard/pricing/cost-analysis/page.tsx`](../../src/app/dashboard/pricing/cost-analysis/page.tsx), [`src/app/dashboard/pricing/price-comparison/page.tsx`](../../src/app/dashboard/pricing/price-comparison/page.tsx).

Arquivos locais percorridos: 83.

Chamadas candidatas encontradas:

- `/api/catalogo` — interface [`src/components/product-simulation-category-provider.tsx`](../../src/components/product-simulation-category-provider.tsx); rota candidata [`src/app/api/catalogo/route.ts`](../../src/app/api/catalogo/route.ts)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `channels` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `competitorGroups` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `concorrente_precos` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `concorrente_produtos` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `concorrentes` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `priceHistory` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `priceOverrides` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `productSimulationCategories` — [`src/components/product-simulation-category-provider.tsx`](../../src/components/product-simulation-category-provider.tsx)
- `productSimulationItems` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)
- `productSimulations` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `purchaseItems` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `purchaseSessions` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `settings` — [`src/components/company-settings-provider.tsx`](../../src/components/company-settings-provider.tsx)
- `simulationPriceHistory` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `pricing.manageParameters` — [`src/components/pricing-simulator.tsx`](../../src/components/pricing-simulator.tsx)
- `pricing.view` — [`src/app/dashboard/pricing/cost-analysis/page.tsx`](../../src/app/dashboard/pricing/cost-analysis/page.tsx)

## `purchasing`

Páginas: [`src/app/dashboard/purchasing/costs/page.tsx`](../../src/app/dashboard/purchasing/costs/page.tsx), [`src/app/dashboard/purchasing/orders/[orderId]/page.tsx`](../../src/app/dashboard/purchasing/orders/%5BorderId%5D/page.tsx), [`src/app/dashboard/purchasing/orders/[orderId]/receipt/page.tsx`](../../src/app/dashboard/purchasing/orders/%5BorderId%5D/receipt/page.tsx), [`src/app/dashboard/purchasing/orders/page.tsx`](../../src/app/dashboard/purchasing/orders/page.tsx), [`src/app/dashboard/purchasing/quotations/[quotationId]/confirm-purchase/page.tsx`](../../src/app/dashboard/purchasing/quotations/%5BquotationId%5D/confirm-purchase/page.tsx), [`src/app/dashboard/purchasing/quotations/[quotationId]/page.tsx`](../../src/app/dashboard/purchasing/quotations/%5BquotationId%5D/page.tsx), [`src/app/dashboard/purchasing/quotations/compare/page.tsx`](../../src/app/dashboard/purchasing/quotations/compare/page.tsx), [`src/app/dashboard/purchasing/quotations/page.tsx`](../../src/app/dashboard/purchasing/quotations/page.tsx), [`src/app/dashboard/purchasing/receipts/page.tsx`](../../src/app/dashboard/purchasing/receipts/page.tsx), [`src/app/dashboard/stock/purchasing/history/page.tsx`](../../src/app/dashboard/stock/purchasing/history/page.tsx), [`src/app/dashboard/stock/purchasing/sessions/[sessionId]/page.tsx`](../../src/app/dashboard/stock/purchasing/sessions/%5BsessionId%5D/page.tsx).

Arquivos locais percorridos: 103.

Chamadas candidatas encontradas:

- `/api/assets` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/route.ts`](../../src/app/api/assets/route.ts)
- `/api/assets/` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/[assetId]/route.ts`](../../src/app/api/assets/%5BassetId%5D/route.ts)
- `/api/assets/categories` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/categories/route.ts`](../../src/app/api/assets/categories/route.ts)
- `/api/products/barcode/` — interface [`src/components/purchasing/quotation-item-form.tsx`](../../src/components/purchasing/quotation-item-form.tsx); rota candidata [`src/app/api/products/barcode/[codigo]/route.ts`](../../src/app/api/products/barcode/%5Bcodigo%5D/route.ts)
- `/api/purchasing/classification-options` — interface [`src/hooks/use-purchasing-financial-options.ts`](../../src/hooks/use-purchasing-financial-options.ts)
- `/api/purchasing/local-purchases/list` — interface [`src/app/dashboard/purchasing/orders/page.tsx`](../../src/app/dashboard/purchasing/orders/page.tsx); rota candidata [`src/app/api/purchasing/local-purchases/list/route.ts`](../../src/app/api/purchasing/local-purchases/list/route.ts)
- `/api/purchasing/local-purchases/reverse` — interface [`src/components/purchasing/local-purchase-panel.tsx`](../../src/components/purchasing/local-purchase-panel.tsx); rota candidata [`src/app/api/purchasing/local-purchases/reverse/route.ts`](../../src/app/api/purchasing/local-purchases/reverse/route.ts)
- `/api/purchasing/orders` — interface [`src/components/purchase-order-provider.tsx`](../../src/components/purchase-order-provider.tsx)
- `/api/purchasing/orders/` — interface [`src/app/dashboard/purchasing/orders/[orderId]/page.tsx`](../../src/app/dashboard/purchasing/orders/%5BorderId%5D/page.tsx)
- `/api/purchasing/quotations` — interface [`src/components/quotation-provider.tsx`](../../src/components/quotation-provider.tsx)
- `/api/purchasing/quotations/` — interface [`src/app/dashboard/purchasing/quotations/[quotationId]/confirm-purchase/page.tsx`](../../src/app/dashboard/purchasing/quotations/%5BquotationId%5D/confirm-purchase/page.tsx)
- `/api/purchasing/receipts/` — interface [`src/components/purchase-receipt-provider.tsx`](../../src/components/purchase-receipt-provider.tsx)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/entities` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/entities/` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/operational-categories` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/operational-categories/` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/tasks` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/route.ts`](../../src/app/api/tasks/route.ts)
- `/api/tasks/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/[taskId]/route.ts`](../../src/app/api/tasks/%5BtaskId%5D/route.ts)
- `/api/tasks/projects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/route.ts`](../../src/app/api/tasks/projects/route.ts)
- `/api/tasks/projects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/[projectId]/route.ts`](../../src/app/api/tasks/projects/%5BprojectId%5D/route.ts)
- `/api/tasks/purchase-receipt-sync` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/purchase-receipt-sync/route.ts`](../../src/app/api/tasks/purchase-receipt-sync/route.ts)
- `/api/tasks/statuses` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/route.ts`](../../src/app/api/tasks/statuses/route.ts)
- `/api/tasks/statuses/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/[statusId]/route.ts`](../../src/app/api/tasks/statuses/%5BstatusId%5D/route.ts)
- `/api/tasks/subprojects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/route.ts`](../../src/app/api/tasks/subprojects/route.ts)
- `/api/tasks/subprojects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/[subprojectId]/route.ts`](../../src/app/api/tasks/subprojects/%5BsubprojectId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `assetCategories` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `assets` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `entities` — [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `priceHistory` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `purchaseItems` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `purchaseSessions` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `settings` — [`src/components/company-settings-provider.tsx`](../../src/components/company-settings-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `assets.view` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)

## `receivables`

Páginas: [`src/app/dashboard/financial/cash-flow/receivables/page.tsx`](../../src/app/dashboard/financial/cash-flow/receivables/page.tsx).

Arquivos locais percorridos: 39.

Chamadas candidatas encontradas:

- `/api/financial/stone-fees` — interface [`src/features/financial/receipts-reconciliation/use-fee-pending.ts`](../../src/features/financial/receipts-reconciliation/use-fee-pending.ts); rota candidata [`src/app/api/financial/stone-fees/route.ts`](../../src/app/api/financial/stone-fees/route.ts)
- `/api/financial/stone-future-receivables` — interface [`src/features/financial/receivables/receivables-page.tsx`](../../src/features/financial/receivables/receivables-page.tsx); rota candidata [`src/app/api/financial/stone-future-receivables/route.ts`](../../src/app/api/financial/stone-future-receivables/route.ts)
- `/api/financial/stone-mappings` — interface [`src/features/financial/receivables/receivables-page.tsx`](../../src/features/financial/receivables/receivables-page.tsx); rota candidata [`src/app/api/financial/stone-mappings/route.ts`](../../src/app/api/financial/stone-mappings/route.ts)
- `/api/financial/stone-portfolio` — interface [`src/features/financial/receivables/portfolio-panel.tsx`](../../src/features/financial/receivables/portfolio-panel.tsx); rota candidata [`src/app/api/financial/stone-portfolio/route.ts`](../../src/app/api/financial/stone-portfolio/route.ts)
- `/api/financial/stone-wallet-position` — interface [`src/features/financial/receivables/wallet-position-panel.tsx`](../../src/features/financial/receivables/wallet-position-panel.tsx); rota candidata [`src/app/api/financial/stone-wallet-position/route.ts`](../../src/app/api/financial/stone-wallet-position/route.ts)

## `recruitment`

Páginas: [`src/app/dashboard/hr/recruitment/page.tsx`](../../src/app/dashboard/hr/recruitment/page.tsx), [`src/app/dashboard/hr/recruitment/talents/page.tsx`](../../src/app/dashboard/hr/recruitment/talents/page.tsx).

Arquivos locais percorridos: 54.

Chamadas candidatas encontradas:

- `/api/documents/generate` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/documents/generate/route.ts`](../../src/app/api/documents/generate/route.ts)
- `/api/hr/applications/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `/api/hr/aso-clinics` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/aso-clinics/route.ts`](../../src/app/api/hr/aso-clinics/route.ts)
- `/api/hr/bootstrap` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/bootstrap/route.ts`](../../src/app/api/hr/bootstrap/route.ts)
- `/api/hr/candidates` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/candidates/route.ts`](../../src/app/api/hr/candidates/route.ts)
- `/api/hr/candidates/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/candidates/[id]/route.ts`](../../src/app/api/hr/candidates/%5Bid%5D/route.ts)
- `/api/hr/departments` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/route.ts`](../../src/app/api/hr/departments/route.ts)
- `/api/hr/departments/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/[departmentId]/route.ts`](../../src/app/api/hr/departments/%5BdepartmentId%5D/route.ts)
- `/api/hr/functions` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/route.ts`](../../src/app/api/hr/functions/route.ts)
- `/api/hr/functions/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/functions/[functionId]/route.ts`](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts)
- `/api/hr/integration-templates` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/integration-templates/route.ts`](../../src/app/api/hr/integration-templates/route.ts)
- `/api/hr/integration-templates/` — interface [`src/features/hr/integration/client.ts`](../../src/features/hr/integration/client.ts); rota candidata [`src/app/api/hr/integration-templates/[templateId]/route.ts`](../../src/app/api/hr/integration-templates/%5BtemplateId%5D/route.ts)
- `/api/hr/integrations/pdvlegal/catalog` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/integrations/pdvlegal/catalog/route.ts`](../../src/app/api/hr/integrations/pdvlegal/catalog/route.ts)
- `/api/hr/login-access` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/route.ts`](../../src/app/api/hr/login-access/route.ts)
- `/api/hr/login-access/audit` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/audit/route.ts`](../../src/app/api/hr/login-access/audit/route.ts)
- `/api/hr/onboarding` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/onboarding/route.ts`](../../src/app/api/hr/onboarding/route.ts)
- `/api/hr/onboarding/` — interface [`src/components/hr/recruitment/onboarding-form-preview.tsx`](../../src/components/hr/recruitment/onboarding-form-preview.tsx); rota candidata [`src/app/api/hr/onboarding/[id]/route.ts`](../../src/app/api/hr/onboarding/%5Bid%5D/route.ts)
- `/api/hr/onboarding/access-catalog` — interface [`src/features/hr/onboarding-pj/detail-panel.tsx`](../../src/features/hr/onboarding-pj/detail-panel.tsx); rota candidata [`src/app/api/hr/onboarding/access-catalog/route.ts`](../../src/app/api/hr/onboarding/access-catalog/route.ts)
- `/api/hr/openings` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/openings/route.ts`](../../src/app/api/hr/openings/route.ts)
- `/api/hr/openings/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/openings/[id]/route.ts`](../../src/app/api/hr/openings/%5Bid%5D/route.ts)
- `/api/hr/recruitment/bank-decision` — interface [`src/components/hr/recruitment/role-bank.tsx`](../../src/components/hr/recruitment/role-bank.tsx); rota candidata [`src/app/api/hr/recruitment/bank-decision/route.ts`](../../src/app/api/hr/recruitment/bank-decision/route.ts)
- `/api/hr/recruitment/forms/talent-pool` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/recruitment/forms/talent-pool/route.ts`](../../src/app/api/hr/recruitment/forms/talent-pool/route.ts)
- `/api/hr/roles` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/route.ts`](../../src/app/api/hr/roles/route.ts)
- `/api/hr/roles/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/roles/[roleId]/route.ts`](../../src/app/api/hr/roles/%5BroleId%5D/route.ts)
- `/api/hr/upload` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/upload/route.ts`](../../src/app/api/hr/upload/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.edit` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `dp.collaborators.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `dp.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.manage` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.pipeline.manage` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.pipeline.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `settings.manageUsers` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)

## `registry`

Páginas: [`src/app/dashboard/registration/base-products/page.tsx`](../../src/app/dashboard/registration/base-products/page.tsx), [`src/app/dashboard/registration/entities/page.tsx`](../../src/app/dashboard/registration/entities/page.tsx), [`src/app/dashboard/registration/items/page.tsx`](../../src/app/dashboard/registration/items/page.tsx).

Arquivos locais percorridos: 78.

Chamadas candidatas encontradas:

- `/api/companies` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/route.ts`](../../src/app/api/companies/route.ts)
- `/api/companies/` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/[id]/route.ts`](../../src/app/api/companies/%5Bid%5D/route.ts)
- `/api/companies/cnpj/` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/cnpj/[cnpj]/route.ts`](../../src/app/api/companies/cnpj/%5Bcnpj%5D/route.ts)
- `/api/companies/document-signatories` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/document-signatories/route.ts`](../../src/app/api/companies/document-signatories/route.ts)
- `/api/financial/beneficiaries/entities/` — interface [`src/components/entity-ficha-modal.tsx`](../../src/components/entity-ficha-modal.tsx); rota candidata [`src/app/api/financial/beneficiaries/entities/[entityId]/route.ts`](../../src/app/api/financial/beneficiaries/entities/%5BentityId%5D/route.ts)
- `/api/hr/aso-clinics` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/hr/aso-clinics/route.ts`](../../src/app/api/hr/aso-clinics/route.ts)
- `/api/products` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/route.ts`](../../src/app/api/products/route.ts)
- `/api/products/` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/[id]/route.ts`](../../src/app/api/products/%5Bid%5D/route.ts)
- `/api/products/barcode/` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/barcode/[codigo]/route.ts`](../../src/app/api/products/barcode/%5Bcodigo%5D/route.ts)
- `/api/purchasing/local-purchases/list` — interface [`src/components/cadastros/supplier-group-client.ts`](../../src/components/cadastros/supplier-group-client.ts); rota candidata [`src/app/api/purchasing/local-purchases/list/route.ts`](../../src/app/api/purchasing/local-purchases/list/route.ts)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/add-edit-base-product-modal.tsx`](../../src/components/add-edit-base-product-modal.tsx)
- `/api/registry/entities` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/entities/` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/operational-categories` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/operational-categories/` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/supplier-groups` — interface [`src/components/cadastros/supplier-group-client.ts`](../../src/components/cadastros/supplier-group-client.ts); rota candidata [`src/app/api/registry/supplier-groups/route.ts`](../../src/app/api/registry/supplier-groups/route.ts)
- `/api/stock/replenishment-policy` — interface [`src/hooks/use-replenishment-policy.ts`](../../src/hooks/use-replenishment-policy.ts); rota candidata [`src/app/api/stock/replenishment-policy/route.ts`](../../src/app/api/stock/replenishment-policy/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `classifications` — [`src/components/classifications-provider.tsx`](../../src/components/classifications-provider.tsx)
- `entities` — [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `predefinedLists` — [`src/components/predefined-lists-provider.tsx`](../../src/components/predefined-lists-provider.tsx)
- `priceHistory` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `purchaseItems` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `purchaseSessions` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `registration.entities.add` — [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx)
- `registration.entities.edit` — [`src/components/entity-ficha-modal.tsx`](../../src/components/entity-ficha-modal.tsx)
- `registration.view` — [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx)

## `rh-bizneo`

Páginas: [`src/app/dashboard/rh/config/fields/page.tsx`](../../src/app/dashboard/rh/config/fields/page.tsx), [`src/app/dashboard/rh/config/roles/page.tsx`](../../src/app/dashboard/rh/config/roles/page.tsx), [`src/app/dashboard/rh/employees/[bizneo_employee_id]/page.tsx`](../../src/app/dashboard/rh/employees/%5Bbizneo_employee_id%5D/page.tsx), [`src/app/dashboard/rh/employees/page.tsx`](../../src/app/dashboard/rh/employees/page.tsx), [`src/app/dashboard/rh/me/page.tsx`](../../src/app/dashboard/rh/me/page.tsx), [`src/app/dashboard/rh/sync/page.tsx`](../../src/app/dashboard/rh/sync/page.tsx).

Arquivos locais percorridos: 48.

Chamadas candidatas encontradas:

- `/api/hr/functions` — interface [`src/features/rh/components/FieldConfigPage.tsx`](../../src/features/rh/components/FieldConfigPage.tsx); rota candidata [`src/app/api/hr/functions/route.ts`](../../src/app/api/hr/functions/route.ts)
- `/api/hr/functions/` — interface [`src/features/hr/compensation/salary-history-view.tsx`](../../src/features/hr/compensation/salary-history-view.tsx); rota candidata [`src/app/api/hr/functions/[functionId]/route.ts`](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts)
- `/api/hr/roles` — interface [`src/features/rh/components/FieldConfigPage.tsx`](../../src/features/rh/components/FieldConfigPage.tsx); rota candidata [`src/app/api/hr/roles/route.ts`](../../src/app/api/hr/roles/route.ts)
- `/api/rh/employee-profile/` — interface [`src/features/hr/compensation/salary-history-view.tsx`](../../src/features/hr/compensation/salary-history-view.tsx); rota candidata [`src/app/api/rh/employee-profile/[employeeId]/route.ts`](../../src/app/api/rh/employee-profile/%5BemployeeId%5D/route.ts)
- `/api/rh/field-map` — interface [`src/features/rh/components/FieldConfigPage.tsx`](../../src/features/rh/components/FieldConfigPage.tsx); rota candidata [`src/app/api/rh/field-map/route.ts`](../../src/app/api/rh/field-map/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.edit` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)
- `dp.collaborators.ownProfileOnly` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)
- `dp.collaborators.view` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)
- `dp.rh.can_view_salary` — [`src/features/hr/compensation/salary-history-view.tsx`](../../src/features/hr/compensation/salary-history-view.tsx)
- `recruitment.manage` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)
- `recruitment.pipeline.manage` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)
- `settings.manageUsers` — [`src/features/hr/compensation/salary-history.ts`](../../src/features/hr/compensation/salary-history.ts)

## `sales-reconciliation`

Páginas: [`src/app/dashboard/financial/sales-reconciliation/page.tsx`](../../src/app/dashboard/financial/sales-reconciliation/page.tsx).

Arquivos locais percorridos: 37.

Chamadas candidatas encontradas:

- `/api/financial/pdv-stone-review` — interface [`src/features/financial/sales-reconciliation/review-page.tsx`](../../src/features/financial/sales-reconciliation/review-page.tsx); rota candidata [`src/app/api/financial/pdv-stone-review/route.ts`](../../src/app/api/financial/pdv-stone-review/route.ts)
- `/api/financial/pdv-stone-review/unlinked-resolution` — interface [`src/features/financial/sales-reconciliation/review-page.tsx`](../../src/features/financial/sales-reconciliation/review-page.tsx); rota candidata [`src/app/api/financial/pdv-stone-review/unlinked-resolution/route.ts`](../../src/app/api/financial/pdv-stone-review/unlinked-resolution/route.ts)
- `/api/financial/stone-mappings` — interface [`src/features/financial/sales-reconciliation/review-page.tsx`](../../src/features/financial/sales-reconciliation/review-page.tsx); rota candidata [`src/app/api/financial/stone-mappings/route.ts`](../../src/app/api/financial/stone-mappings/route.ts)

## `settings`

Páginas: [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx), [`src/app/dashboard/settings/units/page.tsx`](../../src/app/dashboard/settings/units/page.tsx).

Arquivos locais percorridos: 274.

Chamadas candidatas encontradas:

- `/api/assets` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/route.ts`](../../src/app/api/assets/route.ts)
- `/api/assets/` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/[assetId]/route.ts`](../../src/app/api/assets/%5BassetId%5D/route.ts)
- `/api/assets/barcode-labels` — interface [`src/components/assets/asset-barcode-labels-panel.tsx`](../../src/components/assets/asset-barcode-labels-panel.tsx); rota candidata [`src/app/api/assets/barcode-labels/route.ts`](../../src/app/api/assets/barcode-labels/route.ts)
- `/api/assets/categories` — interface [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx); rota candidata [`src/app/api/assets/categories/route.ts`](../../src/app/api/assets/categories/route.ts)
- `/api/audit/log` — interface [`src/features/audit/client.ts`](../../src/features/audit/client.ts); rota candidata [`src/app/api/audit/log/route.ts`](../../src/app/api/audit/log/route.ts)
- `/api/audit/logs` — interface [`src/features/audit/client.ts`](../../src/features/audit/client.ts); rota candidata [`src/app/api/audit/logs/route.ts`](../../src/app/api/audit/logs/route.ts)
- `/api/companies` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/route.ts`](../../src/app/api/companies/route.ts)
- `/api/companies/` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/[id]/route.ts`](../../src/app/api/companies/%5Bid%5D/route.ts)
- `/api/companies/cnpj/` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/cnpj/[cnpj]/route.ts`](../../src/app/api/companies/cnpj/%5Bcnpj%5D/route.ts)
- `/api/companies/document-signatories` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/companies/document-signatories/route.ts`](../../src/app/api/companies/document-signatories/route.ts)
- `/api/documents/generate` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/documents/generate/route.ts`](../../src/app/api/documents/generate/route.ts)
- `/api/documents/templates/` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts); rota candidata [`src/app/api/documents/templates/[id]/route.ts`](../../src/app/api/documents/templates/%5Bid%5D/route.ts)
- `/api/documents/templates/system-asset-custody-term/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-asset-maintenance-order/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-dp-combined-payroll-statement/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-dp-isolated-payroll-receipt/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-dp-person-payroll-bundle/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-dp-person-payroll-refusal/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-dp-regional-payroll-closing/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-editor-document/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-financial-dre-report/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-letterhead-blank/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-ptrp-time-mirror/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-receipt-standard/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-receipt-standard/source` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-rep-p-marking-receipt/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/documents/templates/system-rep-p-pilot-receipt/preview` — interface [`src/features/hr/documents/system-template-catalog.ts`](../../src/features/hr/documents/system-template-catalog.ts)
- `/api/dp/responsibility-coverages` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-coverages/route.ts`](../../src/app/api/dp/responsibility-coverages/route.ts)
- `/api/dp/responsibility-coverages/candidates` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-coverages/candidates/route.ts`](../../src/app/api/dp/responsibility-coverages/candidates/route.ts)
- `/api/dp/responsibility-tasks` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-tasks/route.ts`](../../src/app/api/dp/responsibility-tasks/route.ts)
- `/api/dp/responsibility-tasks/` — interface [`src/features/dp/responsibility-coverage/client.ts`](../../src/features/dp/responsibility-coverage/client.ts); rota candidata [`src/app/api/dp/responsibility-tasks/[taskId]/route.ts`](../../src/app/api/dp/responsibility-tasks/%5BtaskId%5D/route.ts)
- `/api/dp/time-recording/` — interface [`src/features/dp/time-adjustments/fiscal-exports-card.tsx`](../../src/features/dp/time-adjustments/fiscal-exports-card.tsx)
- `/api/dp/time-recording/fiscal-options` — interface [`src/features/dp/time-adjustments/fiscal-exports-card.tsx`](../../src/features/dp/time-adjustments/fiscal-exports-card.tsx); rota candidata [`src/app/api/dp/time-recording/fiscal-options/route.ts`](../../src/app/api/dp/time-recording/fiscal-options/route.ts)
- `/api/dp/time-recording/location-policies/` — interface [`src/features/dp/rep-p/location-policy-control.tsx`](../../src/features/dp/rep-p/location-policy-control.tsx); rota candidata [`src/app/api/dp/time-recording/location-policies/[unitId]/route.ts`](../../src/app/api/dp/time-recording/location-policies/%5BunitId%5D/route.ts)
- `/api/dp/time/` — interface [`src/hooks/use-dp-time-config.ts`](../../src/hooks/use-dp-time-config.ts)
- `/api/financial/accounts` — interface [`src/features/financial/components/settings/account-plans-management.tsx`](../../src/features/financial/components/settings/account-plans-management.tsx); rota candidata [`src/app/api/financial/accounts/route.ts`](../../src/app/api/financial/accounts/route.ts)
- `/api/financial/beneficiaries/entities/` — interface [`src/components/entity-ficha-modal.tsx`](../../src/components/entity-ficha-modal.tsx); rota candidata [`src/app/api/financial/beneficiaries/entities/[entityId]/route.ts`](../../src/app/api/financial/beneficiaries/entities/%5BentityId%5D/route.ts)
- `/api/financial/budget-inputs` — interface [`src/features/financial/components/settings/budgets-management.tsx`](../../src/features/financial/components/settings/budgets-management.tsx); rota candidata [`src/app/api/financial/budget-inputs/route.ts`](../../src/app/api/financial/budget-inputs/route.ts)
- `/api/financial/budget-projects` — interface [`src/features/financial/components/settings/budget-projects-management.tsx`](../../src/features/financial/components/settings/budget-projects-management.tsx); rota candidata [`src/app/api/financial/budget-projects/route.ts`](../../src/app/api/financial/budget-projects/route.ts)
- `/api/financial/budget-projects/` — interface [`src/features/financial/components/settings/budget-projects-management.tsx`](../../src/features/financial/components/settings/budget-projects-management.tsx); rota candidata [`src/app/api/financial/budget-projects/[id]/route.ts`](../../src/app/api/financial/budget-projects/%5Bid%5D/route.ts)
- `/api/financial/budget-rules` — interface [`src/features/financial/components/settings/budgets-management.tsx`](../../src/features/financial/components/settings/budgets-management.tsx); rota candidata [`src/app/api/financial/budget-rules/route.ts`](../../src/app/api/financial/budget-rules/route.ts)
- `/api/financial/budget-rules/` — interface [`src/features/financial/components/settings/budgets-management.tsx`](../../src/features/financial/components/settings/budgets-management.tsx); rota candidata [`src/app/api/financial/budget-rules/[id]/route.ts`](../../src/app/api/financial/budget-rules/%5Bid%5D/route.ts)
- `/api/financial/budget-rules/generate` — interface [`src/features/financial/components/settings/budgets-management.tsx`](../../src/features/financial/components/settings/budgets-management.tsx); rota candidata [`src/app/api/financial/budget-rules/generate/route.ts`](../../src/app/api/financial/budget-rules/generate/route.ts)
- `/api/financial/budget-rules/preview` — interface [`src/features/financial/components/settings/budgets-management.tsx`](../../src/features/financial/components/settings/budgets-management.tsx); rota candidata [`src/app/api/financial/budget-rules/preview/route.ts`](../../src/app/api/financial/budget-rules/preview/route.ts)
- `/api/financial/budgets` — interface [`src/features/financial/components/settings/budget-forecast-conversion.tsx`](../../src/features/financial/components/settings/budget-forecast-conversion.tsx); rota candidata [`src/app/api/financial/budgets/route.ts`](../../src/app/api/financial/budgets/route.ts)
- `/api/financial/budgets/` — interface [`src/features/financial/components/settings/budget-coverage-editor.tsx`](../../src/features/financial/components/settings/budget-coverage-editor.tsx); rota candidata [`src/app/api/financial/budgets/[id]/route.ts`](../../src/app/api/financial/budgets/%5Bid%5D/route.ts)
- `/api/financial/budgets/forecast-conversion` — interface [`src/features/financial/components/settings/budget-forecast-conversion.tsx`](../../src/features/financial/components/settings/budget-forecast-conversion.tsx); rota candidata [`src/app/api/financial/budgets/forecast-conversion/route.ts`](../../src/app/api/financial/budgets/forecast-conversion/route.ts)
- `/api/financial/budgets/person-references` — interface [`src/features/financial/components/settings/budget-api.ts`](../../src/features/financial/components/settings/budget-api.ts); rota candidata [`src/app/api/financial/budgets/person-references/route.ts`](../../src/app/api/financial/budgets/person-references/route.ts)
- `/api/financial/data` — interface [`src/features/financial/components/settings/account-plans-management.tsx`](../../src/features/financial/components/settings/account-plans-management.tsx); rota candidata [`src/app/api/financial/data/route.ts`](../../src/app/api/financial/data/route.ts)
- `/api/hr/applications/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `/api/hr/aso-clinics` — interface [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx); rota candidata [`src/app/api/hr/aso-clinics/route.ts`](../../src/app/api/hr/aso-clinics/route.ts)
- `/api/hr/bootstrap` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/bootstrap/route.ts`](../../src/app/api/hr/bootstrap/route.ts)
- `/api/hr/candidates` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/candidates/route.ts`](../../src/app/api/hr/candidates/route.ts)
- `/api/hr/candidates/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/candidates/[id]/route.ts`](../../src/app/api/hr/candidates/%5Bid%5D/route.ts)
- `/api/hr/departments` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/route.ts`](../../src/app/api/hr/departments/route.ts)
- `/api/hr/departments/` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/departments/[departmentId]/route.ts`](../../src/app/api/hr/departments/%5BdepartmentId%5D/route.ts)
- `/api/hr/functions` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/functions/route.ts`](../../src/app/api/hr/functions/route.ts)
- `/api/hr/functions/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/functions/[functionId]/route.ts`](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts)
- `/api/hr/integration-templates` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/integration-templates/route.ts`](../../src/app/api/hr/integration-templates/route.ts)
- `/api/hr/integration-templates/` — interface [`src/features/hr/integration/client.ts`](../../src/features/hr/integration/client.ts); rota candidata [`src/app/api/hr/integration-templates/[templateId]/route.ts`](../../src/app/api/hr/integration-templates/%5BtemplateId%5D/route.ts)
- `/api/hr/integrations/pdvlegal/catalog` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/integrations/pdvlegal/catalog/route.ts`](../../src/app/api/hr/integrations/pdvlegal/catalog/route.ts)
- `/api/hr/login-access` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/route.ts`](../../src/app/api/hr/login-access/route.ts)
- `/api/hr/login-access/audit` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/login-access/audit/route.ts`](../../src/app/api/hr/login-access/audit/route.ts)
- `/api/hr/onboarding` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/onboarding/route.ts`](../../src/app/api/hr/onboarding/route.ts)
- `/api/hr/onboarding/` — interface [`src/components/hr/recruitment/onboarding-form-preview.tsx`](../../src/components/hr/recruitment/onboarding-form-preview.tsx); rota candidata [`src/app/api/hr/onboarding/[id]/route.ts`](../../src/app/api/hr/onboarding/%5Bid%5D/route.ts)
- `/api/hr/onboarding/access-catalog` — interface [`src/features/hr/onboarding-pj/detail-panel.tsx`](../../src/features/hr/onboarding-pj/detail-panel.tsx); rota candidata [`src/app/api/hr/onboarding/access-catalog/route.ts`](../../src/app/api/hr/onboarding/access-catalog/route.ts)
- `/api/hr/openings` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/openings/route.ts`](../../src/app/api/hr/openings/route.ts)
- `/api/hr/openings/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/openings/[id]/route.ts`](../../src/app/api/hr/openings/%5Bid%5D/route.ts)
- `/api/hr/recruitment/bank-decision` — interface [`src/components/hr/recruitment/role-bank.tsx`](../../src/components/hr/recruitment/role-bank.tsx); rota candidata [`src/app/api/hr/recruitment/bank-decision/route.ts`](../../src/app/api/hr/recruitment/bank-decision/route.ts)
- `/api/hr/recruitment/forms/talent-pool` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/recruitment/forms/talent-pool/route.ts`](../../src/app/api/hr/recruitment/forms/talent-pool/route.ts)
- `/api/hr/roles` — interface [`src/features/hr/lib/client.ts`](../../src/features/hr/lib/client.ts); rota candidata [`src/app/api/hr/roles/route.ts`](../../src/app/api/hr/roles/route.ts)
- `/api/hr/roles/` — interface [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx); rota candidata [`src/app/api/hr/roles/[roleId]/route.ts`](../../src/app/api/hr/roles/%5BroleId%5D/route.ts)
- `/api/hr/upload` — interface [`src/components/hr/recruitment/recruitment-onboarding-view.tsx`](../../src/components/hr/recruitment/recruitment-onboarding-view.tsx); rota candidata [`src/app/api/hr/upload/route.ts`](../../src/app/api/hr/upload/route.ts)
- `/api/privacy/incidents` — interface [`src/features/privacy/client.ts`](../../src/features/privacy/client.ts); rota candidata [`src/app/api/privacy/incidents/route.ts`](../../src/app/api/privacy/incidents/route.ts)
- `/api/privacy/incidents/` — interface [`src/features/privacy/client.ts`](../../src/features/privacy/client.ts); rota candidata [`src/app/api/privacy/incidents/[id]/route.ts`](../../src/app/api/privacy/incidents/%5Bid%5D/route.ts)
- `/api/privacy/person-inventory` — interface [`src/features/privacy/client.ts`](../../src/features/privacy/client.ts); rota candidata [`src/app/api/privacy/person-inventory/route.ts`](../../src/app/api/privacy/person-inventory/route.ts)
- `/api/privacy/requests` — interface [`src/features/privacy/client.ts`](../../src/features/privacy/client.ts); rota candidata [`src/app/api/privacy/requests/route.ts`](../../src/app/api/privacy/requests/route.ts)
- `/api/privacy/requests/` — interface [`src/features/privacy/client.ts`](../../src/features/privacy/client.ts); rota candidata [`src/app/api/privacy/requests/[id]/route.ts`](../../src/app/api/privacy/requests/%5Bid%5D/route.ts)
- `/api/products` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/route.ts`](../../src/app/api/products/route.ts)
- `/api/products/` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/[id]/route.ts`](../../src/app/api/products/%5Bid%5D/route.ts)
- `/api/products/barcode/` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/barcode/[codigo]/route.ts`](../../src/app/api/products/barcode/%5Bcodigo%5D/route.ts)
- `/api/profile-compliance/overview` — interface [`src/components/dp/profile-compliance-overview.tsx`](../../src/components/dp/profile-compliance-overview.tsx); rota candidata [`src/app/api/profile-compliance/overview/route.ts`](../../src/app/api/profile-compliance/overview/route.ts)
- `/api/purchasing/classification-options` — interface [`src/hooks/use-purchasing-financial-options.ts`](../../src/hooks/use-purchasing-financial-options.ts)
- `/api/purchasing/local-purchases/list` — interface [`src/components/cadastros/supplier-group-client.ts`](../../src/components/cadastros/supplier-group-client.ts); rota candidata [`src/app/api/purchasing/local-purchases/list/route.ts`](../../src/app/api/purchasing/local-purchases/list/route.ts)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/add-edit-base-product-modal.tsx`](../../src/components/add-edit-base-product-modal.tsx)
- `/api/registry/entities` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/entities/` — interface [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `/api/registry/operational-categories` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/operational-categories/` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/supplier-groups` — interface [`src/components/cadastros/supplier-group-client.ts`](../../src/components/cadastros/supplier-group-client.ts); rota candidata [`src/app/api/registry/supplier-groups/route.ts`](../../src/app/api/registry/supplier-groups/route.ts)
- `/api/rh/employee-profile/` — interface [`src/features/hr/compensation/salary-history-view.tsx`](../../src/features/hr/compensation/salary-history-view.tsx); rota candidata [`src/app/api/rh/employee-profile/[employeeId]/route.ts`](../../src/app/api/rh/employee-profile/%5BemployeeId%5D/route.ts)
- `/api/rh/field-map` — interface [`src/features/rh/components/FieldConfigPage.tsx`](../../src/features/rh/components/FieldConfigPage.tsx); rota candidata [`src/app/api/rh/field-map/route.ts`](../../src/app/api/rh/field-map/route.ts)
- `/api/rh/field-visibility` — interface [`src/features/rh/components/FieldVisibilityList.tsx`](../../src/features/rh/components/FieldVisibilityList.tsx); rota candidata [`src/app/api/rh/field-visibility/route.ts`](../../src/app/api/rh/field-visibility/route.ts)
- `/api/settings/ai-management` — interface [`src/components/ai-management/ai-billing-settings.tsx`](../../src/components/ai-management/ai-billing-settings.tsx); rota candidata [`src/app/api/settings/ai-management/route.ts`](../../src/app/api/settings/ai-management/route.ts)
- `/api/stock/replenishment-policy` — interface [`src/hooks/use-replenishment-policy.ts`](../../src/hooks/use-replenishment-policy.ts); rota candidata [`src/app/api/stock/replenishment-policy/route.ts`](../../src/app/api/stock/replenishment-policy/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `assetCategories` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `assets` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `channels` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `classifications` — [`src/components/classifications-provider.tsx`](../../src/components/classifications-provider.tsx)
- `competitorGroups` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `concorrente_precos` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `concorrente_produtos` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `concorrentes` — [`src/components/competitor-provider.tsx`](../../src/components/competitor-provider.tsx)
- `entities` — [`src/components/entities-provider.tsx`](../../src/components/entities-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `predefinedLists` — [`src/components/predefined-lists-provider.tsx`](../../src/components/predefined-lists-provider.tsx)
- `priceHistory` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `priceOverrides` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `productSimulationItems` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)
- `productSimulations` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)
- `purchaseItems` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `purchaseSessions` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `settings` — [`src/components/company-settings-provider.tsx`](../../src/components/company-settings-provider.tsx)
- `simulationPriceHistory` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `app.goals.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.localPurchase.register` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.localPurchase.stockEntry` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.pepperReviews.respond` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.reposition.receive` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.requests.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.schedule.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.schedule.viewAllUnits` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.signage.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.stockCount.perform` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `app.timeRecording.mark` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.printLabels` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `assets.retire` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.transfer` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `assets.view` — [`src/components/assets-provider.tsx`](../../src/components/assets-provider.tsx)
- `assets.viewHistory` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.export` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `commercial.technicalSheets.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.audit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.collaborator` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.operational` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.technicalSheets` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dashboard.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.collaborators.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.collaborators.edit` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.collaborators.ownProfileOnly` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.collaborators.syncProfile` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.collaborators.terminate` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.collaborators.view` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.diarists.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.approveStatement` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.bindIdentity` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.confirmRubrics` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.handoffFinance` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.manageContacts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.releaseReceipts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.reviewReceipts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.sendCorrections` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.sendToAccountant` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payroll.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.payslips.respond` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.requests.review` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.requests.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.responsibilities.manage` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.responsibilities.receiveUnassignedAlerts` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.rh.can_view_salary` — [`src/features/hr/compensation/salary-history-view.tsx`](../../src/features/hr/compensation/salary-history-view.tsx)
- `dp.schedules.assignExternal` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.export` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.publish` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.publishBizneo` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.schedules.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageAbsences` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.settings.manageCalendars` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.settings.manageFieldVisibility` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.settings.manageShifts` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.settings.manageTime` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `dp.settings.manageUnits` — [`src/components/dp/dp-settings-units.tsx`](../../src/components/dp/dp-settings-units.tsx)
- `dp.timeClosure.close` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.timeClosure.reopen` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.timeRecording.readLocation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.timeRecording.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.vacation.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.vacation.manageSettings` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.vacation.request` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.vacation.viewAll` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `dp.view` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.audits.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.effectuate` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.ignore` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.import` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.audits.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.audit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.close` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.import` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.reconcile` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cardStatements.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.adjustExpected` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.reopen` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.resync` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashClosures.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.adjust` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.cancel` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.issue` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashDeposits.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashFlow.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.cashFlow.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.dashboard` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.dre` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.pay` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.expenses.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.analyze` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.deleteFiles` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.discard` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.link` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.inbox.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.interIntegration.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.monthClosings.close` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.monthClosings.reopen` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.monthClosings.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.authorize` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.create` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.refresh` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.submit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.paymentRequests.viewProof` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.personnelCosts.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.personnelCosts.export` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.personnelCosts.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.administer` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.classifyAdjustments` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.confirm` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.correct` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.reconciliation.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `financial.settings.manageAccountPlans` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.settings.manageBankAccounts` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.settings.manageBudgets` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.settings.manageExpenseDescriptions` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.settings.manageImportAliases` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.settings.manageResultCenters` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.settings.view` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `financial.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.create_projects` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.manage_templates` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.view_all_projects` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `forms.global.view_analytics` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `goals.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `goals.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `help.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.companyDocuments.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.companyDocuments.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.consents.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.consents.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.signatures.send` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.signatures.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.templates.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.templates.publish` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.templates.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `hr.formalization.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `itemRequests.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `itemRequests.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `notifications.pepperPending` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `pricing.manageParameters` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `pricing.simulate` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `pricing.view` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `purchasing.cancelPurchase` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.createPurchase` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.createQuotation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.finalizeQuotation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.manageBaseItems` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.manageFinancialLink` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.receivePurchase` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.revertPurchaseStage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `purchasing.view` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `recruitment.manage` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.pipeline.manage` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.pipeline.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `recruitment.view` — [`src/components/hr/recruitment/recruitment-shell.tsx`](../../src/components/hr/recruitment/recruitment-shell.tsx)
- `registration.baseProducts.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.baseProducts.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.baseProducts.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.entities.add` — [`src/components/entity-management.tsx`](../../src/components/entity-management.tsx)
- `registration.entities.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.entities.edit` — [`src/components/entity-ficha-modal.tsx`](../../src/components/entity-ficha-modal.tsx)
- `registration.items.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.items.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.items.edit` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `registration.view` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `reposition.cancel` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.finalize` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.prepareDispatch` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.receive` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `reposition.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.manageKiosks` — [`src/components/dp/dp-settings-units.tsx`](../../src/components/dp/dp-settings-units.tsx)
- `settings.manageLabels` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.manageProfiles` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `settings.managePublicBio` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `settings.manageUsers` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `settings.view` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `settings.viewAiCosts` — [`src/app/dashboard/settings/page.tsx`](../../src/app/dashboard/settings/page.tsx)
- `settings.viewSystemNotices` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `signage.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `signage.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.consumption` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.projection` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.restock` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.valuation` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.analysis.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.audit.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.audit.start` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.audit.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.conversions.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.addLot` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.editLot` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.transfer` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.viewHistory` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.inventoryControl.writeDown` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.deleteHistory` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.suggest` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.purchasing.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.add` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.delete` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.updateStatus` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.returns.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.approve` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.perform` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.requestItem` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.stockCount.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.uniforms.deliver` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.uniforms.return` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.uniforms.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `stock.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `tasks.manage` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)
- `tasks.view` — [`src/components/profile-management-modal.tsx`](../../src/components/profile-management-modal.tsx)

## `signage`

Páginas: [`src/app/dashboard/signage/page.tsx`](../../src/app/dashboard/signage/page.tsx).

Arquivos locais percorridos: 25.

Chamadas candidatas encontradas:

- `/api/signage/heartbeat` — interface [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx); rota candidata [`src/app/api/signage/heartbeat/route.ts`](../../src/app/api/signage/heartbeat/route.ts)
- `/api/signage/media` — interface [`src/components/signage/signage-media-library.tsx`](../../src/components/signage/signage-media-library.tsx); rota candidata [`src/app/api/signage/media/route.ts`](../../src/app/api/signage/media/route.ts)
- `/api/signage/media/` — interface [`src/components/signage/signage-media-library.tsx`](../../src/components/signage/signage-media-library.tsx); rota candidata [`src/app/api/signage/media/[mediaId]/route.ts`](../../src/app/api/signage/media/%5BmediaId%5D/route.ts)
- `/api/signage/media/folders` — interface [`src/components/signage/signage-media-library.tsx`](../../src/components/signage/signage-media-library.tsx); rota candidata [`src/app/api/signage/media/folders/route.ts`](../../src/app/api/signage/media/folders/route.ts)
- `/api/signage/media/folders/` — interface [`src/components/signage/signage-media-library.tsx`](../../src/components/signage/signage-media-library.tsx); rota candidata [`src/app/api/signage/media/folders/[folderId]/route.ts`](../../src/app/api/signage/media/folders/%5BfolderId%5D/route.ts)
- `/api/signage/media/import` — interface [`src/components/signage/signage-media-library.tsx`](../../src/components/signage/signage-media-library.tsx); rota candidata [`src/app/api/signage/media/import/route.ts`](../../src/app/api/signage/media/import/route.ts)
- `/api/signage/publish` — interface [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx); rota candidata [`src/app/api/signage/publish/route.ts`](../../src/app/api/signage/publish/route.ts)
- `/api/signage/screens` — interface [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx); rota candidata [`src/app/api/signage/screens/route.ts`](../../src/app/api/signage/screens/route.ts)
- `/api/signage/screens/` — interface [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx); rota candidata [`src/app/api/signage/screens/[screenId]/route.ts`](../../src/app/api/signage/screens/%5BscreenId%5D/route.ts)
- `/api/signage/slides` — interface [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx); rota candidata [`src/app/api/signage/slides/route.ts`](../../src/app/api/signage/slides/route.ts)
- `/api/signage/slides/` — interface [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx); rota candidata [`src/app/api/signage/slides/[slideId]/route.ts`](../../src/app/api/signage/slides/%5BslideId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `settings.manageUsers` — [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx)
- `signage.manage` — [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx)
- `signage.view` — [`src/components/signage/signage-admin.tsx`](../../src/components/signage/signage-admin.tsx)

## `stock-analysis`

Páginas: [`src/app/dashboard/stock/analysis/consumption/page.tsx`](../../src/app/dashboard/stock/analysis/consumption/page.tsx), [`src/app/dashboard/stock/analysis/movement-analysis/page.tsx`](../../src/app/dashboard/stock/analysis/movement-analysis/page.tsx), [`src/app/dashboard/stock/analysis/projection/page.tsx`](../../src/app/dashboard/stock/analysis/projection/page.tsx), [`src/app/dashboard/stock/analysis/restock/page.tsx`](../../src/app/dashboard/stock/analysis/restock/page.tsx), [`src/app/dashboard/stock/analysis/sales/page.tsx`](../../src/app/dashboard/stock/analysis/sales/page.tsx), [`src/app/dashboard/stock/analysis/valuation/page.tsx`](../../src/app/dashboard/stock/analysis/valuation/page.tsx).

Arquivos locais percorridos: 89.

Chamadas candidatas encontradas:

- `/api/ai/analyze-consumption` — interface [`src/components/consumption-analysis-dashboard.tsx`](../../src/components/consumption-analysis-dashboard.tsx); rota candidata [`src/app/api/ai/analyze-consumption/route.ts`](../../src/app/api/ai/analyze-consumption/route.ts)
- `/api/catalogo` — interface [`src/components/product-simulation-category-provider.tsx`](../../src/components/product-simulation-category-provider.tsx); rota candidata [`src/app/api/catalogo/route.ts`](../../src/app/api/catalogo/route.ts)
- `/api/goals/employee-goals` — interface [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx); rota candidata [`src/app/api/goals/employee-goals/route.ts`](../../src/app/api/goals/employee-goals/route.ts)
- `/api/goals/periods/` — interface [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `/api/purchasing/pending-by-destination` — interface [`src/components/purchasing/pending-purchase-notices.tsx`](../../src/components/purchasing/pending-purchase-notices.tsx); rota candidata [`src/app/api/purchasing/pending-by-destination/route.ts`](../../src/app/api/purchasing/pending-by-destination/route.ts)
- `/api/purchasing/pending-by-destination/ignore` — interface [`src/components/purchasing/pending-purchase-notices.tsx`](../../src/components/purchasing/pending-purchase-notices.tsx); rota candidata [`src/app/api/purchasing/pending-by-destination/ignore/route.ts`](../../src/app/api/purchasing/pending-by-destination/ignore/route.ts)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/stock/movement-history` — interface [`src/components/movement-history-modal.tsx`](../../src/components/movement-history-modal.tsx); rota candidata [`src/app/api/stock/movement-history/route.ts`](../../src/app/api/stock/movement-history/route.ts)
- `/api/stock/replenishment-policy` — interface [`src/hooks/use-replenishment-policy.ts`](../../src/hooks/use-replenishment-policy.ts); rota candidata [`src/app/api/stock/replenishment-policy/route.ts`](../../src/app/api/stock/replenishment-policy/route.ts)
- `/api/stock/reposition-activities` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/route.ts`](../../src/app/api/stock/reposition-activities/route.ts)
- `/api/stock/reposition-activities/` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/[activityId]/route.ts`](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts)
- `/api/stock/reposition-requests` — interface [`src/features/reposition-requests/lib/client.ts`](../../src/features/reposition-requests/lib/client.ts); rota candidata [`src/app/api/stock/reposition-requests/route.ts`](../../src/app/api/stock/reposition-requests/route.ts)
- `/api/stock/reposition-requests/` — interface [`src/features/reposition-requests/lib/client.ts`](../../src/features/reposition-requests/lib/client.ts); rota candidata [`src/app/api/stock/reposition-requests/[requestId]/route.ts`](../../src/app/api/stock/reposition-requests/%5BrequestId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `channels` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `consumptionReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `employeeGoals` — [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `goalPeriods` — [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `goalTemplates` — [`src/components/goals-provider.tsx`](../../src/components/goals-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/components/movement-history-provider.tsx`](../../src/components/movement-history-provider.tsx)
- `priceHistory` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `priceOverrides` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `productSimulationCategories` — [`src/components/product-simulation-category-provider.tsx`](../../src/components/product-simulation-category-provider.tsx)
- `productSimulationItems` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)
- `productSimulations` — [`src/components/channels-provider.tsx`](../../src/components/channels-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `purchaseItems` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `purchaseSessions` — [`src/components/purchase-provider.tsx`](../../src/components/purchase-provider.tsx)
- `salesReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `settings` — [`src/components/company-settings-provider.tsx`](../../src/components/company-settings-provider.tsx)
- `simulationPriceHistory` — [`src/components/product-simulation-provider.tsx`](../../src/components/product-simulation-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `stock.analysis.consumption` — [`src/app/dashboard/stock/analysis/consumption/page.tsx`](../../src/app/dashboard/stock/analysis/consumption/page.tsx)
- `stock.analysis.projection` — [`src/app/dashboard/stock/analysis/projection/page.tsx`](../../src/app/dashboard/stock/analysis/projection/page.tsx)
- `stock.analysis.restock` — [`src/app/dashboard/stock/analysis/restock/page.tsx`](../../src/app/dashboard/stock/analysis/restock/page.tsx)
- `stock.analysis.valuation` — [`src/app/dashboard/stock/analysis/valuation/page.tsx`](../../src/app/dashboard/stock/analysis/valuation/page.tsx)

## `stock-control`

Páginas: [`src/app/dashboard/expiry/page.tsx`](../../src/app/dashboard/expiry/page.tsx), [`src/app/dashboard/inventory-control/page.tsx`](../../src/app/dashboard/inventory-control/page.tsx), [`src/app/dashboard/stock/inventory-control/page.tsx`](../../src/app/dashboard/stock/inventory-control/page.tsx), [`src/app/dashboard/stock/transfer/page.tsx`](../../src/app/dashboard/stock/transfer/page.tsx), [`src/app/dashboard/stock/write-down/page.tsx`](../../src/app/dashboard/stock/write-down/page.tsx).

Arquivos locais percorridos: 61.

Chamadas candidatas encontradas:

- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/operational-categories` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/operational-categories/` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/stock/movement-history` — interface [`src/components/movement-history-modal.tsx`](../../src/components/movement-history-modal.tsx); rota candidata [`src/app/api/stock/movement-history/route.ts`](../../src/app/api/stock/movement-history/route.ts)
- `/api/stock/replenishment-policy` — interface [`src/hooks/use-replenishment-policy.ts`](../../src/hooks/use-replenishment-policy.ts); rota candidata [`src/app/api/stock/replenishment-policy/route.ts`](../../src/app/api/stock/replenishment-policy/route.ts)
- `/api/stock/reposition-activities` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/route.ts`](../../src/app/api/stock/reposition-activities/route.ts)
- `/api/stock/reposition-activities/` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/[activityId]/route.ts`](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `consumptionReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `locations` — [`src/components/locations-provider.tsx`](../../src/components/locations-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/components/movement-history-provider.tsx`](../../src/components/movement-history-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `salesReports` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `settings` — [`src/components/company-settings-provider.tsx`](../../src/components/company-settings-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `settings.manageLabels` — [`src/app/dashboard/stock/inventory-control/page.tsx`](../../src/app/dashboard/stock/inventory-control/page.tsx)
- `stock.analysis.consumption` — [`src/components/consumption-analysis-provider.tsx`](../../src/components/consumption-analysis-provider.tsx)
- `stock.inventoryControl` — [`src/components/stock/lot-detail-panel.tsx`](../../src/components/stock/lot-detail-panel.tsx)
- `stock.inventoryControl.addLot` — [`src/components/expiry-control.tsx`](../../src/components/expiry-control.tsx)

## `stock-count`

Páginas: [`src/app/dashboard/audit/page.tsx`](../../src/app/dashboard/audit/page.tsx), [`src/app/dashboard/stock/count/page.tsx`](../../src/app/dashboard/stock/count/page.tsx).

Arquivos locais percorridos: 47.

Chamadas candidatas encontradas:

- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/stock-audit` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/registry/stock-audit/` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/stock/count-sessions` — interface [`src/components/stock-session-management.tsx`](../../src/components/stock-session-management.tsx); rota candidata [`src/app/api/stock/count-sessions/route.ts`](../../src/app/api/stock/count-sessions/route.ts)
- `/api/stock/item-requests` — interface [`src/features/item-requests/lib/client.ts`](../../src/features/item-requests/lib/client.ts); rota candidata [`src/app/api/stock/item-requests/route.ts`](../../src/app/api/stock/item-requests/route.ts)
- `/api/stock/item-requests/` — interface [`src/features/item-requests/lib/client.ts`](../../src/features/item-requests/lib/client.ts); rota candidata [`src/app/api/stock/item-requests/[requestId]/route.ts`](../../src/app/api/stock/item-requests/%5BrequestId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)
- `stockAuditSessions` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `stock.audit.approve` — [`src/components/stock-session-management.tsx`](../../src/components/stock-session-management.tsx)
- `stock.audit.start` — [`src/components/stock-session-management.tsx`](../../src/components/stock-session-management.tsx)
- `stock.audit.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `stock.stockCount.approve` — [`src/components/stock-session-management.tsx`](../../src/components/stock-session-management.tsx)
- `stock.stockCount.perform` — [`src/components/stock-session-management.tsx`](../../src/components/stock-session-management.tsx)
- `stock.stockCount.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

## `stock-reposition`

Páginas: [`src/app/dashboard/stock/reposition/page.tsx`](../../src/app/dashboard/stock/reposition/page.tsx).

Arquivos locais percorridos: 31.

Chamadas candidatas encontradas:

- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/stock/reposition-activities` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/route.ts`](../../src/app/api/stock/reposition-activities/route.ts)
- `/api/stock/reposition-activities/` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/[activityId]/route.ts`](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `reposition.cancel` — [`src/components/reposition-management.tsx`](../../src/components/reposition-management.tsx)
- `reposition.finalize` — [`src/components/reposition-management.tsx`](../../src/components/reposition-management.tsx)
- `reposition.prepareDispatch` — [`src/components/reposition-management.tsx`](../../src/components/reposition-management.tsx)
- `reposition.receive` — [`src/components/reposition-management.tsx`](../../src/components/reposition-management.tsx)
- `stock.analysis.restock` — [`src/components/reposition-management.tsx`](../../src/components/reposition-management.tsx)
- `stock.inventoryControl.transfer` — [`src/components/reposition-management.tsx`](../../src/components/reposition-management.tsx)
- `stock.stockCount.approve` — [`src/components/reposition-management.tsx`](../../src/components/reposition-management.tsx)

## `stock-requests`

Páginas: [`src/app/dashboard/stock/item-requests/page.tsx`](../../src/app/dashboard/stock/item-requests/page.tsx).

Arquivos locais percorridos: 15.

Chamadas candidatas encontradas:

- `/api/stock/item-requests` — interface [`src/features/item-requests/lib/client.ts`](../../src/features/item-requests/lib/client.ts); rota candidata [`src/app/api/stock/item-requests/route.ts`](../../src/app/api/stock/item-requests/route.ts)
- `/api/stock/item-requests/` — interface [`src/features/item-requests/lib/client.ts`](../../src/features/item-requests/lib/client.ts); rota candidata [`src/app/api/stock/item-requests/[requestId]/route.ts`](../../src/app/api/stock/item-requests/%5BrequestId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)

## `stock-returns`

Páginas: [`src/app/dashboard/stock/returns/page.tsx`](../../src/app/dashboard/stock/returns/page.tsx).

Arquivos locais percorridos: 36.

Chamadas candidatas encontradas:

- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/stock/return-requests` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/route.ts`](../../src/app/api/stock/return-requests/route.ts)
- `/api/stock/return-requests/` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/[requestId]/route.ts`](../../src/app/api/stock/return-requests/%5BrequestId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `returnRequests` — [`src/components/return-request-provider.tsx`](../../src/components/return-request-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `stock.returns.add` — [`src/app/dashboard/stock/returns/page.tsx`](../../src/app/dashboard/stock/returns/page.tsx)
- `stock.returns.delete` — [`src/components/return-request-management.tsx`](../../src/components/return-request-management.tsx)
- `stock.returns.view` — [`src/app/dashboard/stock/returns/page.tsx`](../../src/app/dashboard/stock/returns/page.tsx)

## `stone`

Páginas: [`src/app/dashboard/financial/stone-anticipations/page.tsx`](../../src/app/dashboard/financial/stone-anticipations/page.tsx).

Arquivos locais percorridos: 41.

Chamadas candidatas encontradas:

- `/api/financial/agent` — interface [`src/features/financial/agent/anticipation-workspace.tsx`](../../src/features/financial/agent/anticipation-workspace.tsx); rota candidata [`src/app/api/financial/agent/route.ts`](../../src/app/api/financial/agent/route.ts)
- `/api/financial/stone-mappings` — interface [`src/features/financial/agent/anticipation-workspace.tsx`](../../src/features/financial/agent/anticipation-workspace.tsx); rota candidata [`src/app/api/financial/stone-mappings/route.ts`](../../src/app/api/financial/stone-mappings/route.ts)
- `/api/financial/stone-receipts/reconcile` — interface [`src/features/financial/receipts-reconciliation/anticipations-panel.tsx`](../../src/features/financial/receipts-reconciliation/anticipations-panel.tsx); rota candidata [`src/app/api/financial/stone-receipts/reconcile/route.ts`](../../src/app/api/financial/stone-receipts/reconcile/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `kiosks` — [`src/features/financial/receivables/mapping.server.ts`](../../src/features/financial/receivables/mapping.server.ts)

## `stone-receipts`

Páginas: [`src/app/dashboard/financial/stone-receipts/page.tsx`](../../src/app/dashboard/financial/stone-receipts/page.tsx).

Arquivos locais percorridos: 81.

Chamadas candidatas encontradas:

- `/api/financial/acquirer-fees` — interface [`src/features/financial/acquirer-fees/auto-recognition-card.tsx`](../../src/features/financial/acquirer-fees/auto-recognition-card.tsx); rota candidata [`src/app/api/financial/acquirer-fees/route.ts`](../../src/app/api/financial/acquirer-fees/route.ts)
- `/api/financial/stone-fee-expenses` — interface [`src/features/financial/receipts-reconciliation/fee-month-expense-panel.tsx`](../../src/features/financial/receipts-reconciliation/fee-month-expense-panel.tsx); rota candidata [`src/app/api/financial/stone-fee-expenses/route.ts`](../../src/app/api/financial/stone-fee-expenses/route.ts)
- `/api/financial/stone-fees` — interface [`src/features/financial/receipts-reconciliation/fee-reference-comparison-panel.tsx`](../../src/features/financial/receipts-reconciliation/fee-reference-comparison-panel.tsx); rota candidata [`src/app/api/financial/stone-fees/route.ts`](../../src/app/api/financial/stone-fees/route.ts)
- `/api/financial/stone-mappings` — interface [`src/features/financial/receipts-reconciliation/receipts-page.tsx`](../../src/features/financial/receipts-reconciliation/receipts-page.tsx); rota candidata [`src/app/api/financial/stone-mappings/route.ts`](../../src/app/api/financial/stone-mappings/route.ts)
- `/api/financial/stone-portfolio` — interface [`src/features/financial/receivables/position-bar.tsx`](../../src/features/financial/receivables/position-bar.tsx); rota candidata [`src/app/api/financial/stone-portfolio/route.ts`](../../src/app/api/financial/stone-portfolio/route.ts)
- `/api/financial/stone-portfolio-cron` — interface [`src/features/financial/receipts-reconciliation/stone-account-daily.server.ts`](../../src/features/financial/receipts-reconciliation/stone-account-daily.server.ts); rota candidata [`src/app/api/financial/stone-portfolio-cron/route.ts`](../../src/app/api/financial/stone-portfolio-cron/route.ts)
- `/api/financial/stone-receipts/reconcile` — interface [`src/features/financial/receipts-reconciliation/stone-account-panel.tsx`](../../src/features/financial/receipts-reconciliation/stone-account-panel.tsx); rota candidata [`src/app/api/financial/stone-receipts/reconcile/route.ts`](../../src/app/api/financial/stone-receipts/reconcile/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `kiosks` — [`src/features/financial/receivables/mapping.server.ts`](../../src/features/financial/receivables/mapping.server.ts)

## `system-notices`

Páginas: [`src/app/dashboard/system-notices/page.tsx`](../../src/app/dashboard/system-notices/page.tsx).

Arquivos locais percorridos: 11.

Chamadas candidatas encontradas:

- `/api/system-notices` — interface [`src/features/system-notices/system-notices-page.tsx`](../../src/features/system-notices/system-notices-page.tsx); rota candidata [`src/app/api/system-notices/route.ts`](../../src/app/api/system-notices/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `settings.view` — [`src/features/system-notices/system-notices-page.tsx`](../../src/features/system-notices/system-notices-page.tsx)
- `settings.viewSystemNotices` — [`src/features/system-notices/system-notices-page.tsx`](../../src/features/system-notices/system-notices-page.tsx)

## `tasks`

Páginas: [`src/app/dashboard/tasks/page.tsx`](../../src/app/dashboard/tasks/page.tsx).

Arquivos locais percorridos: 43.

Chamadas candidatas encontradas:

- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/stock-audit` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/registry/stock-audit/` — interface [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `/api/stock/reposition-activities` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/route.ts`](../../src/app/api/stock/reposition-activities/route.ts)
- `/api/stock/reposition-activities/` — interface [`src/features/reposition/lib/client.ts`](../../src/features/reposition/lib/client.ts); rota candidata [`src/app/api/stock/reposition-activities/[activityId]/route.ts`](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts)
- `/api/stock/return-requests` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/route.ts`](../../src/app/api/stock/return-requests/route.ts)
- `/api/stock/return-requests/` — interface [`src/features/return-requests/lib/client.ts`](../../src/features/return-requests/lib/client.ts); rota candidata [`src/app/api/stock/return-requests/[requestId]/route.ts`](../../src/app/api/stock/return-requests/%5BrequestId%5D/route.ts)
- `/api/tasks` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/route.ts`](../../src/app/api/tasks/route.ts)
- `/api/tasks/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/[taskId]/route.ts`](../../src/app/api/tasks/%5BtaskId%5D/route.ts)
- `/api/tasks/projects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/route.ts`](../../src/app/api/tasks/projects/route.ts)
- `/api/tasks/projects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/projects/[projectId]/route.ts`](../../src/app/api/tasks/projects/%5BprojectId%5D/route.ts)
- `/api/tasks/purchase-receipt-sync` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/purchase-receipt-sync/route.ts`](../../src/app/api/tasks/purchase-receipt-sync/route.ts)
- `/api/tasks/statuses` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/route.ts`](../../src/app/api/tasks/statuses/route.ts)
- `/api/tasks/statuses/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/statuses/[statusId]/route.ts`](../../src/app/api/tasks/statuses/%5BstatusId%5D/route.ts)
- `/api/tasks/subprojects` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/route.ts`](../../src/app/api/tasks/subprojects/route.ts)
- `/api/tasks/subprojects/` — interface [`src/features/tasks/lib/client.ts`](../../src/features/tasks/lib/client.ts); rota candidata [`src/app/api/tasks/subprojects/[subprojectId]/route.ts`](../../src/app/api/tasks/subprojects/%5BsubprojectId%5D/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `kiosks` — [`src/components/kiosks-provider.tsx`](../../src/components/kiosks-provider.tsx)
- `lots` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `movementHistory` — [`src/hooks/use-expiry-products.tsx`](../../src/hooks/use-expiry-products.tsx)
- `profiles` — [`src/components/profiles-provider.tsx`](../../src/components/profiles-provider.tsx)
- `returnRequests` — [`src/components/return-request-provider.tsx`](../../src/components/return-request-provider.tsx)
- `stockAuditSessions` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `reposition.prepareDispatch` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.receive` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `reposition.view` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.audit.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)
- `stock.returns.updateStatus` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.approve` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.perform` — [`src/hooks/use-all-tasks.tsx`](../../src/hooks/use-all-tasks.tsx)
- `stock.stockCount.view` — [`src/components/stock-audit-provider.tsx`](../../src/components/stock-audit-provider.tsx)

## `termination`

Páginas: [`src/app/dashboard/dp/terminations/[id]/page.tsx`](../../src/app/dashboard/dp/terminations/%5Bid%5D/page.tsx), [`src/app/dashboard/dp/terminations/page.tsx`](../../src/app/dashboard/dp/terminations/page.tsx), [`src/app/dashboard/processes/page.tsx`](../../src/app/dashboard/processes/page.tsx), [`src/app/dashboard/resignation/page.tsx`](../../src/app/dashboard/resignation/page.tsx).

Arquivos locais percorridos: 30.

Chamadas candidatas encontradas:

- `/api/hr/onboarding/` — interface [`src/features/hr/termination/termination-detail-page.tsx`](../../src/features/hr/termination/termination-detail-page.tsx); rota candidata [`src/app/api/hr/onboarding/[id]/route.ts`](../../src/app/api/hr/onboarding/%5Bid%5D/route.ts)
- `/api/hr/terminations` — interface [`src/features/hr/termination/client.ts`](../../src/features/hr/termination/client.ts); rota candidata [`src/app/api/hr/terminations/route.ts`](../../src/app/api/hr/terminations/route.ts)
- `/api/hr/terminations/` — interface [`src/features/hr/termination/employee-resignation-detail.tsx`](../../src/features/hr/termination/employee-resignation-detail.tsx); rota candidata [`src/app/api/hr/terminations/[id]/route.ts`](../../src/app/api/hr/terminations/%5Bid%5D/route.ts)
- `/api/processes` — interface [`src/features/hr/termination/process-center-page.tsx`](../../src/features/hr/termination/process-center-page.tsx); rota candidata [`src/app/api/processes/route.ts`](../../src/app/api/processes/route.ts)
- `/api/uniforms` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/route.ts`](../../src/app/api/uniforms/route.ts)
- `/api/uniforms/deliver` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/deliver/route.ts`](../../src/app/api/uniforms/deliver/route.ts)
- `/api/uniforms/exchange` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/exchange/route.ts`](../../src/app/api/uniforms/exchange/route.ts)
- `/api/uniforms/return` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/return/route.ts`](../../src/app/api/uniforms/return/route.ts)
- `/api/uniforms/terms/` — interface [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx); rota candidata [`src/app/api/uniforms/terms/[id]/route.ts`](../../src/app/api/uniforms/terms/%5Bid%5D/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.collaborators.terminate` — [`src/features/hr/termination/resignation-self-service.tsx`](../../src/features/hr/termination/resignation-self-service.tsx)
- `settings.manageUsers` — [`src/features/hr/termination/resignation-self-service.tsx`](../../src/features/hr/termination/resignation-self-service.tsx)
- `stock.uniforms.deliver` — [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx)
- `stock.uniforms.return` — [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx)
- `stock.uniforms.view` — [`src/components/collaborator-uniforms.tsx`](../../src/components/collaborator-uniforms.tsx)

## `uniforms`

Páginas: [`src/app/dashboard/stock/uniforms/page.tsx`](../../src/app/dashboard/stock/uniforms/page.tsx).

Arquivos locais percorridos: 36.

Chamadas candidatas encontradas:

- `/api/products` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/route.ts`](../../src/app/api/products/route.ts)
- `/api/products/` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/[id]/route.ts`](../../src/app/api/products/%5Bid%5D/route.ts)
- `/api/products/barcode/` — interface [`src/components/add-edit-product-modal.tsx`](../../src/components/add-edit-product-modal.tsx); rota candidata [`src/app/api/products/barcode/[codigo]/route.ts`](../../src/app/api/products/barcode/%5Bcodigo%5D/route.ts)
- `/api/registry/base-products` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/base-products/` — interface [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `/api/registry/operational-categories` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/operational-categories/` — interface [`src/components/operational-item-categories-provider.tsx`](../../src/components/operational-item-categories-provider.tsx)
- `/api/registry/products` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/registry/products/` — interface [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)
- `/api/uniforms` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/route.ts`](../../src/app/api/uniforms/route.ts)
- `/api/uniforms/deliver` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/deliver/route.ts`](../../src/app/api/uniforms/deliver/route.ts)
- `/api/uniforms/exchange` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/exchange/route.ts`](../../src/app/api/uniforms/exchange/route.ts)
- `/api/uniforms/return` — interface [`src/features/uniforms/client.ts`](../../src/features/uniforms/client.ts); rota candidata [`src/app/api/uniforms/return/route.ts`](../../src/app/api/uniforms/return/route.ts)

Coleções Firestore candidatas por literal no cliente (confirmar ramo e regras):

- `baseProducts` — [`src/components/base-products-provider.tsx`](../../src/components/base-products-provider.tsx)
- `classifications` — [`src/components/classifications-provider.tsx`](../../src/components/classifications-provider.tsx)
- `products` — [`src/components/products-provider.tsx`](../../src/components/products-provider.tsx)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `registration.items.edit` — [`src/components/uniform-management.tsx`](../../src/components/uniform-management.tsx)
- `stock.inventoryControl.editLot` — [`src/components/uniform-management.tsx`](../../src/components/uniform-management.tsx)
- `stock.uniforms.manageEvaluation` — [`src/components/uniform-management.tsx`](../../src/components/uniform-management.tsx)
- `stock.uniforms.view` — [`src/components/uniform-management.tsx`](../../src/components/uniform-management.tsx)

## `vacations`

Páginas: [`src/app/dashboard/dp/ferias/[userId]/page.tsx`](../../src/app/dashboard/dp/ferias/%5BuserId%5D/page.tsx), [`src/app/dashboard/dp/ferias/page.tsx`](../../src/app/dashboard/dp/ferias/page.tsx).

Arquivos locais percorridos: 36.

Chamadas candidatas encontradas:

- `/api/dp/vacations` — interface [`src/components/dp/dp-ferias-profile.tsx`](../../src/components/dp/dp-ferias-profile.tsx); rota candidata [`src/app/api/dp/vacations/route.ts`](../../src/app/api/dp/vacations/route.ts)
- `/api/dp/vacations/` — interface [`src/components/dp/dp-ferias-profile.tsx`](../../src/components/dp/dp-ferias-profile.tsx); rota candidata [`src/app/api/dp/vacations/[vacationId]/route.ts`](../../src/app/api/dp/vacations/%5BvacationId%5D/route.ts)

Permissões citadas pela interface (a autorização deve ser conferida no servidor/regras):

- `dp.vacation.approve` — [`src/components/dp/dp-ferias-profile.tsx`](../../src/components/dp/dp-ferias-profile.tsx)
- `dp.vacation.request` — [`src/components/dp/dp-ferias-profile.tsx`](../../src/components/dp/dp-ferias-profile.tsx)
- `dp.vacation.viewAll` — [`src/app/dashboard/dp/ferias/[userId]/page.tsx`](../../src/app/dashboard/dp/ferias/%5BuserId%5D/page.tsx)
