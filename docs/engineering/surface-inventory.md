# Entradas externas e rotas de API

Inventário estrutural gerado de `src/app`: **677 rotas de API** e **25 páginas fora do dashboard**. Os métodos são extraídos dos exports; uma linha aqui não comprova autenticação, autorização, uso efetivo nem cobertura de fluxo. Para páginas internas, veja o [inventário do dashboard](route-inventory.md). Para entender comportamento, siga o [harness](investigation-harness.md) e confira o código.

Inclui **78 exports de Cloud Functions** resolvidos de `functions/src/index.ts`. Destinos manuais na [matriz de superfícies](surface-flow-matrix.csv); uma entrada nova exige classificação explícita. Esta associação indica onde investigar, não certifica autorização, implantação nem execução. Veja a [auditoria ampliada](surface-audit.md).

## Páginas fora do dashboard

| Caminho | Arquivo | Guia |
| --- | --- | --- |
| `/` | [src/app/page.tsx](../../src/app/page.tsx) | [recruitment](flows/recruitment.md) |
| `/app` | [src/app/app/page.tsx](../../src/app/app/page.tsx) | [signage](flows/signage.md) |
| `/aso/candidato/[token]` | [src/app/aso/candidato/[token]/page.tsx](../../src/app/aso/candidato/%5Btoken%5D/page.tsx) | [onboarding-aso](flows/onboarding-aso.md) |
| `/aso/clinica/[token]` | [src/app/aso/clinica/[token]/page.tsx](../../src/app/aso/clinica/%5Btoken%5D/page.tsx) | [onboarding-aso](flows/onboarding-aso.md) |
| `/catalogo` | [src/app/catalogo/page.tsx](../../src/app/catalogo/page.tsx) | [catalog](flows/catalog.md) |
| `/contador/ficha-registro/[token]` | [src/app/contador/ficha-registro/[token]/page.tsx](../../src/app/contador/ficha-registro/%5Btoken%5D/page.tsx) | [onboarding-accountant](flows/onboarding-accountant.md) |
| `/desligamento/contabilidade/[token]` | [src/app/desligamento/contabilidade/[token]/page.tsx](../../src/app/desligamento/contabilidade/%5Btoken%5D/page.tsx) | [termination-notice-accountant](flows/termination-notice-accountant.md) |
| `/desligamento/documentos/[token]` | [src/app/desligamento/documentos/[token]/page.tsx](../../src/app/desligamento/documentos/%5Btoken%5D/page.tsx) | [termination-audit-payment-closure](flows/termination-audit-payment-closure.md) |
| `/document-preview/[id]` | [src/app/document-preview/[id]/page.tsx](../../src/app/document-preview/%5Bid%5D/page.tsx) | [document-generation](flows/document-generation.md) |
| `/escala` | [src/app/(modules)/escala/page.tsx](../../src/app/%28modules%29/escala/page.tsx) | [dp-schedules](flows/dp-schedules.md) |
| `/ferias/contabilidade/[token]` | [src/app/ferias/contabilidade/[token]/page.tsx](../../src/app/ferias/contabilidade/%5Btoken%5D/page.tsx) | [vacation-accountant-dispatch](flows/vacation-accountant-dispatch.md) |
| `/forgot-password` | [src/app/forgot-password/page.tsx](../../src/app/forgot-password/page.tsx) | [access-and-privacy](access-and-privacy.md) |
| `/instagram-programacao` | [src/app/instagram-programacao/page.tsx](../../src/app/instagram-programacao/page.tsx) | [instagram-publishing](flows/instagram-publishing.md) |
| `/login` | [src/app/login/page.tsx](../../src/app/login/page.tsx) | [access-and-privacy](access-and-privacy.md) |
| `/patrimonio/[code]` | [src/app/patrimonio/[code]/page.tsx](../../src/app/patrimonio/%5Bcode%5D/page.tsx) | [assets](flows/assets.md) |
| `/player` | [src/app/player/page.tsx](../../src/app/player/page.tsx) | [signage](flows/signage.md) |
| `/prestadores` | [src/app/prestadores/page.tsx](../../src/app/prestadores/page.tsx) | [access-and-privacy](access-and-privacy.md) |
| `/prestadores/ativar` | [src/app/prestadores/ativar/page.tsx](../../src/app/prestadores/ativar/page.tsx) | [access-and-privacy](access-and-privacy.md) |
| `/primeiro-acesso/[token]` | [src/app/primeiro-acesso/[token]/page.tsx](../../src/app/primeiro-acesso/%5Btoken%5D/page.tsx) | [onboarding-activation](flows/onboarding-activation.md) |
| `/treinamento/quiz` | [src/app/treinamento/quiz/page.tsx](../../src/app/treinamento/quiz/page.tsx) | [training-quiz](flows/training-quiz.md) |
| `/tv/[kioskId]` | [src/app/tv/[kioskId]/page.tsx](../../src/app/tv/%5BkioskId%5D/page.tsx) | [signage](flows/signage.md) |
| `/vagas` | [src/app/vagas/page.tsx](../../src/app/vagas/page.tsx) | [recruitment](flows/recruitment.md) |
| `/vagas/[slug]` | [src/app/vagas/[slug]/page.tsx](../../src/app/vagas/%5Bslug%5D/page.tsx) | [recruitment](flows/recruitment.md) |
| `/vagas/banco-de-talentos` | [src/app/vagas/banco-de-talentos/page.tsx](../../src/app/vagas/banco-de-talentos/page.tsx) | [recruitment](flows/recruitment.md) |
| `/vagas/onboarding/[token]` | [src/app/vagas/onboarding/[token]/page.tsx](../../src/app/vagas/onboarding/%5Btoken%5D/page.tsx) | [onboarding-public-documents](flows/onboarding-public-documents.md) |

## Rotas de API

| Caminho | Métodos exportados | Arquivo | Guia |
| --- | --- | --- | --- |
| `/api/admin/fix-receipts` | POST | [src/app/api/admin/fix-receipts/route.ts](../../src/app/api/admin/fix-receipts/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/ai/analyze-consumption` | POST | [src/app/api/ai/analyze-consumption/route.ts](../../src/app/api/ai/analyze-consumption/route.ts) | [stock-analysis](flows/stock-analysis.md) |
| `/api/ai/analyze-goals` | POST | [src/app/api/ai/analyze-goals/route.ts](../../src/app/api/ai/analyze-goals/route.ts) | [goals](flows/goals.md) |
| `/api/app/version` | GET | [src/app/api/app/version/route.ts](../../src/app/api/app/version/route.ts) | [signage](flows/signage.md) |
| `/api/assets` | GET, POST | [src/app/api/assets/route.ts](../../src/app/api/assets/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]` | GET, PATCH, POST | [src/app/api/assets/[assetId]/route.ts](../../src/app/api/assets/%5BassetId%5D/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/acquisition` | GET | [src/app/api/assets/[assetId]/acquisition/route.ts](../../src/app/api/assets/%5BassetId%5D/acquisition/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/audits` | POST | [src/app/api/assets/[assetId]/audits/route.ts](../../src/app/api/assets/%5BassetId%5D/audits/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/audits/list` | GET | [src/app/api/assets/[assetId]/audits/list/route.ts](../../src/app/api/assets/%5BassetId%5D/audits/list/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/audits/upload` | POST | [src/app/api/assets/[assetId]/audits/upload/route.ts](../../src/app/api/assets/%5BassetId%5D/audits/upload/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/custody-transfers` | POST | [src/app/api/assets/[assetId]/custody-transfers/route.ts](../../src/app/api/assets/%5BassetId%5D/custody-transfers/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/custody-transfers/[transferId]/term` | POST | [src/app/api/assets/[assetId]/custody-transfers/[transferId]/term/route.ts](../../src/app/api/assets/%5BassetId%5D/custody-transfers/%5BtransferId%5D/term/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/custody-transfers/[transferId]/term/file` | GET | [src/app/api/assets/[assetId]/custody-transfers/[transferId]/term/file/route.ts](../../src/app/api/assets/%5BassetId%5D/custody-transfers/%5BtransferId%5D/term/file/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/custody-transfers/list` | GET | [src/app/api/assets/[assetId]/custody-transfers/list/route.ts](../../src/app/api/assets/%5BassetId%5D/custody-transfers/list/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/history` | GET | [src/app/api/assets/[assetId]/history/route.ts](../../src/app/api/assets/%5BassetId%5D/history/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/history/corrections` | GET, POST | [src/app/api/assets/[assetId]/history/corrections/route.ts](../../src/app/api/assets/%5BassetId%5D/history/corrections/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/inbox-invoices/[messageId]/[fileId]` | GET | [src/app/api/assets/[assetId]/inbox-invoices/[messageId]/[fileId]/route.ts](../../src/app/api/assets/%5BassetId%5D/inbox-invoices/%5BmessageId%5D/%5BfileId%5D/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/maintenance-occurrences` | POST | [src/app/api/assets/[assetId]/maintenance-occurrences/route.ts](../../src/app/api/assets/%5BassetId%5D/maintenance-occurrences/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]` | POST | [src/app/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/route.ts](../../src/app/api/assets/%5BassetId%5D/maintenance-occurrences/%5BoccurrenceId%5D/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/order` | GET | [src/app/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/order/route.ts](../../src/app/api/assets/%5BassetId%5D/maintenance-occurrences/%5BoccurrenceId%5D/order/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/maintenance-occurrences/list` | GET | [src/app/api/assets/[assetId]/maintenance-occurrences/list/route.ts](../../src/app/api/assets/%5BassetId%5D/maintenance-occurrences/list/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/maintenance-plans` | POST | [src/app/api/assets/[assetId]/maintenance-plans/route.ts](../../src/app/api/assets/%5BassetId%5D/maintenance-plans/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/maintenance-plans/list` | GET | [src/app/api/assets/[assetId]/maintenance-plans/list/route.ts](../../src/app/api/assets/%5BassetId%5D/maintenance-plans/list/route.ts) | [assets](flows/assets.md) |
| `/api/assets/[assetId]/movements` | GET, POST | [src/app/api/assets/[assetId]/movements/route.ts](../../src/app/api/assets/%5BassetId%5D/movements/route.ts) | [assets](flows/assets.md) |
| `/api/assets/barcode-labels` | GET, POST | [src/app/api/assets/barcode-labels/route.ts](../../src/app/api/assets/barcode-labels/route.ts) | [assets](flows/assets.md) |
| `/api/assets/categories` | GET, POST | [src/app/api/assets/categories/route.ts](../../src/app/api/assets/categories/route.ts) | [assets](flows/assets.md) |
| `/api/assets/lookup` | GET | [src/app/api/assets/lookup/route.ts](../../src/app/api/assets/lookup/route.ts) | [assets](flows/assets.md) |
| `/api/assets/upload` | POST | [src/app/api/assets/upload/route.ts](../../src/app/api/assets/upload/route.ts) | [assets](flows/assets.md) |
| `/api/audit/log` | POST | [src/app/api/audit/log/route.ts](../../src/app/api/audit/log/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/audit/logs` | GET | [src/app/api/audit/logs/route.ts](../../src/app/api/audit/logs/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/auth/cli-read` | POST, DELETE | [src/app/api/auth/cli-read/route.ts](../../src/app/api/auth/cli-read/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/auth/first-access/[token]` | GET, POST | [src/app/api/auth/first-access/[token]/route.ts](../../src/app/api/auth/first-access/%5Btoken%5D/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/auth/forgot-password` | POST | [src/app/api/auth/forgot-password/route.ts](../../src/app/api/auth/forgot-password/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/auth/last-login` | POST | [src/app/api/auth/last-login/route.ts](../../src/app/api/auth/last-login/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/auth/password-changed` | POST | [src/app/api/auth/password-changed/route.ts](../../src/app/api/auth/password-changed/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/auth/pdv-password` | POST | [src/app/api/auth/pdv-password/route.ts](../../src/app/api/auth/pdv-password/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/auth/view-as` | GET, POST, DELETE | [src/app/api/auth/view-as/route.ts](../../src/app/api/auth/view-as/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/catalogo` | GET | [src/app/api/catalogo/route.ts](../../src/app/api/catalogo/route.ts) | [catalog](flows/catalog.md) |
| `/api/client/bootstrap` | GET | [src/app/api/client/bootstrap/route.ts](../../src/app/api/client/bootstrap/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/collaborator/absence-requests` | GET, POST | [src/app/api/collaborator/absence-requests/route.ts](../../src/app/api/collaborator/absence-requests/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/collaborator/absence-requests/[requestId]` | GET, PATCH | [src/app/api/collaborator/absence-requests/[requestId]/route.ts](../../src/app/api/collaborator/absence-requests/%5BrequestId%5D/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/collaborator/absence-requests/[requestId]/attachments/[fileId]` | GET, DELETE | [src/app/api/collaborator/absence-requests/[requestId]/attachments/[fileId]/route.ts](../../src/app/api/collaborator/absence-requests/%5BrequestId%5D/attachments/%5BfileId%5D/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/collaborator/absence-requests/[requestId]/notifications/reconcile` | POST | [src/app/api/collaborator/absence-requests/[requestId]/notifications/reconcile/route.ts](../../src/app/api/collaborator/absence-requests/%5BrequestId%5D/notifications/reconcile/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/collaborator/absence-requests/options` | GET | [src/app/api/collaborator/absence-requests/options/route.ts](../../src/app/api/collaborator/absence-requests/options/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/collaborator/absence-requests/preparations` | POST | [src/app/api/collaborator/absence-requests/preparations/route.ts](../../src/app/api/collaborator/absence-requests/preparations/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/collaborator/absence-requests/preview` | POST | [src/app/api/collaborator/absence-requests/preview/route.ts](../../src/app/api/collaborator/absence-requests/preview/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/collaborator/dashboard` | GET | [src/app/api/collaborator/dashboard/route.ts](../../src/app/api/collaborator/dashboard/route.ts) | [collaborator-dashboard](flows/collaborator-dashboard.md) |
| `/api/collaborator/documents` | GET | [src/app/api/collaborator/documents/route.ts](../../src/app/api/collaborator/documents/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/collaborator/documents/access` | POST | [src/app/api/collaborator/documents/access/route.ts](../../src/app/api/collaborator/documents/access/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/collaborator/payroll/conversations` | GET, POST | [src/app/api/collaborator/payroll/conversations/route.ts](../../src/app/api/collaborator/payroll/conversations/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/collaborator/payroll/payments` | GET | [src/app/api/collaborator/payroll/payments/route.ts](../../src/app/api/collaborator/payroll/payments/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/collaborator/payroll/previews` | GET | [src/app/api/collaborator/payroll/previews/route.ts](../../src/app/api/collaborator/payroll/previews/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/collaborator/payroll/signature` | GET, POST | [src/app/api/collaborator/payroll/signature/route.ts](../../src/app/api/collaborator/payroll/signature/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/collaborator/requests` | GET, POST | [src/app/api/collaborator/requests/route.ts](../../src/app/api/collaborator/requests/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/collaborator/requests/[requestId]` | PATCH | [src/app/api/collaborator/requests/[requestId]/route.ts](../../src/app/api/collaborator/requests/%5BrequestId%5D/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/collaborator/requests/[requestId]/document` | GET | [src/app/api/collaborator/requests/[requestId]/document/route.ts](../../src/app/api/collaborator/requests/%5BrequestId%5D/document/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/collaborator/requests/[requestId]/signature` | GET, POST | [src/app/api/collaborator/requests/[requestId]/signature/route.ts](../../src/app/api/collaborator/requests/%5BrequestId%5D/signature/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/collaborator/requests/shift-swaps` | GET, POST | [src/app/api/collaborator/requests/shift-swaps/route.ts](../../src/app/api/collaborator/requests/shift-swaps/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/collaborator/requests/shift-swaps/[requestId]` | PATCH | [src/app/api/collaborator/requests/shift-swaps/[requestId]/route.ts](../../src/app/api/collaborator/requests/shift-swaps/%5BrequestId%5D/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/collaborator/requests/shift-swaps/options` | GET | [src/app/api/collaborator/requests/shift-swaps/options/route.ts](../../src/app/api/collaborator/requests/shift-swaps/options/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/collaborator/schedule` | GET | [src/app/api/collaborator/schedule/route.ts](../../src/app/api/collaborator/schedule/route.ts) | [collaborator-schedule](flows/collaborator-schedule.md) |
| `/api/companies` | POST | [src/app/api/companies/route.ts](../../src/app/api/companies/route.ts) | [registry](flows/registry.md) |
| `/api/companies/[id]` | PUT | [src/app/api/companies/[id]/route.ts](../../src/app/api/companies/%5Bid%5D/route.ts) | [registry](flows/registry.md) |
| `/api/companies/[id]/consultation-history` | GET | [src/app/api/companies/[id]/consultation-history/route.ts](../../src/app/api/companies/%5Bid%5D/consultation-history/route.ts) | [registry](flows/registry.md) |
| `/api/companies/cnpj/[cnpj]` | GET | [src/app/api/companies/cnpj/[cnpj]/route.ts](../../src/app/api/companies/cnpj/%5Bcnpj%5D/route.ts) | [registry](flows/registry.md) |
| `/api/companies/cnpj/[cnpj]/refresh` | POST | [src/app/api/companies/cnpj/[cnpj]/refresh/route.ts](../../src/app/api/companies/cnpj/%5Bcnpj%5D/refresh/route.ts) | [registry](flows/registry.md) |
| `/api/companies/document-signatories` | GET | [src/app/api/companies/document-signatories/route.ts](../../src/app/api/companies/document-signatories/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/dashboard/layouts` | GET, PUT, PATCH, DELETE | [src/app/api/dashboard/layouts/route.ts](../../src/app/api/dashboard/layouts/route.ts) | [platform-home](flows/platform-home.md) |
| `/api/dev/transport-voucher-templates/[kind]` | GET | [src/app/api/dev/transport-voucher-templates/[kind]/route.ts](../../src/app/api/dev/transport-voucher-templates/%5Bkind%5D/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/documents/archive/generated` | GET | [src/app/api/documents/archive/generated/route.ts](../../src/app/api/documents/archive/generated/route.ts) | [document-central](flows/document-central.md) |
| `/api/documents/archive/sources/[source]` | GET | [src/app/api/documents/archive/sources/[source]/route.ts](../../src/app/api/documents/archive/sources/%5Bsource%5D/route.ts) | [document-central](flows/document-central.md) |
| `/api/documents/archive/sources/[source]/file` | GET | [src/app/api/documents/archive/sources/[source]/file/route.ts](../../src/app/api/documents/archive/sources/%5Bsource%5D/file/route.ts) | [document-central](flows/document-central.md) |
| `/api/documents/collective-agreements` | GET, POST | [src/app/api/documents/collective-agreements/route.ts](../../src/app/api/documents/collective-agreements/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/collective-agreements/[id]` | PATCH | [src/app/api/documents/collective-agreements/[id]/route.ts](../../src/app/api/documents/collective-agreements/%5Bid%5D/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/company` | GET, POST, DELETE | [src/app/api/documents/company/route.ts](../../src/app/api/documents/company/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/company/access` | POST | [src/app/api/documents/company/access/route.ts](../../src/app/api/documents/company/access/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/company/analyze` | POST | [src/app/api/documents/company/analyze/route.ts](../../src/app/api/documents/company/analyze/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/company/folder` | POST | [src/app/api/documents/company/folder/route.ts](../../src/app/api/documents/company/folder/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/company/intake` | POST, PATCH | [src/app/api/documents/company/intake/route.ts](../../src/app/api/documents/company/intake/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/company/units` | GET | [src/app/api/documents/company/units/route.ts](../../src/app/api/documents/company/units/route.ts) | [company-documents](flows/company-documents.md) |
| `/api/documents/editor` | GET, POST | [src/app/api/documents/editor/route.ts](../../src/app/api/documents/editor/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/[id]` | GET | [src/app/api/documents/editor/[id]/route.ts](../../src/app/api/documents/editor/%5Bid%5D/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/[id]/content` | PUT | [src/app/api/documents/editor/[id]/content/route.ts](../../src/app/api/documents/editor/%5Bid%5D/content/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/[id]/file` | GET | [src/app/api/documents/editor/[id]/file/route.ts](../../src/app/api/documents/editor/%5Bid%5D/file/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/[id]/finalize` | POST | [src/app/api/documents/editor/[id]/finalize/route.ts](../../src/app/api/documents/editor/%5Bid%5D/finalize/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/[id]/preview` | POST | [src/app/api/documents/editor/[id]/preview/route.ts](../../src/app/api/documents/editor/%5Bid%5D/preview/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/templates` | GET, POST | [src/app/api/documents/editor/templates/route.ts](../../src/app/api/documents/editor/templates/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/templates/[tid]` | GET | [src/app/api/documents/editor/templates/[tid]/route.ts](../../src/app/api/documents/editor/templates/%5Btid%5D/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/templates/[tid]/archive` | POST | [src/app/api/documents/editor/templates/[tid]/archive/route.ts](../../src/app/api/documents/editor/templates/%5Btid%5D/archive/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/templates/[tid]/content` | PUT | [src/app/api/documents/editor/templates/[tid]/content/route.ts](../../src/app/api/documents/editor/templates/%5Btid%5D/content/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/templates/[tid]/preview` | POST | [src/app/api/documents/editor/templates/[tid]/preview/route.ts](../../src/app/api/documents/editor/templates/%5Btid%5D/preview/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/templates/[tid]/publish` | POST | [src/app/api/documents/editor/templates/[tid]/publish/route.ts](../../src/app/api/documents/editor/templates/%5Btid%5D/publish/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/editor/templates/[tid]/use` | POST | [src/app/api/documents/editor/templates/[tid]/use/route.ts](../../src/app/api/documents/editor/templates/%5Btid%5D/use/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generate` | POST | [src/app/api/documents/generate/route.ts](../../src/app/api/documents/generate/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generated` | GET | [src/app/api/documents/generated/route.ts](../../src/app/api/documents/generated/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generated/[id]` | POST, PATCH, DELETE | [src/app/api/documents/generated/[id]/route.ts](../../src/app/api/documents/generated/%5Bid%5D/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generated/[id]/audit` | GET | [src/app/api/documents/generated/[id]/audit/route.ts](../../src/app/api/documents/generated/%5Bid%5D/audit/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generated/[id]/file` | GET | [src/app/api/documents/generated/[id]/file/route.ts](../../src/app/api/documents/generated/%5Bid%5D/file/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generated/[id]/payment` | POST, GET | [src/app/api/documents/generated/[id]/payment/route.ts](../../src/app/api/documents/generated/%5Bid%5D/payment/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generated/[id]/signature` | GET, POST | [src/app/api/documents/generated/[id]/signature/route.ts](../../src/app/api/documents/generated/%5Bid%5D/signature/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generator/parties` | GET | [src/app/api/documents/generator/parties/route.ts](../../src/app/api/documents/generator/parties/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/generator/templates` | GET | [src/app/api/documents/generator/templates/route.ts](../../src/app/api/documents/generator/templates/route.ts) | [document-generation](flows/document-generation.md) |
| `/api/documents/history` | GET | [src/app/api/documents/history/route.ts](../../src/app/api/documents/history/route.ts) | [document-central](flows/document-central.md) |
| `/api/documents/templates` | GET, POST | [src/app/api/documents/templates/route.ts](../../src/app/api/documents/templates/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]` | GET, PATCH | [src/app/api/documents/templates/[id]/route.ts](../../src/app/api/documents/templates/%5Bid%5D/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/ai-plan` | GET, POST, PATCH | [src/app/api/documents/templates/[id]/ai-plan/route.ts](../../src/app/api/documents/templates/%5Bid%5D/ai-plan/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/editable-version` | POST | [src/app/api/documents/templates/[id]/editable-version/route.ts](../../src/app/api/documents/templates/%5Bid%5D/editable-version/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/editor` | GET, POST | [src/app/api/documents/templates/[id]/editor/route.ts](../../src/app/api/documents/templates/%5Bid%5D/editor/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/file` | POST | [src/app/api/documents/templates/[id]/file/route.ts](../../src/app/api/documents/templates/%5Bid%5D/file/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/integrity` | POST | [src/app/api/documents/templates/[id]/integrity/route.ts](../../src/app/api/documents/templates/%5Bid%5D/integrity/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/preview` | GET | [src/app/api/documents/templates/[id]/preview/route.ts](../../src/app/api/documents/templates/%5Bid%5D/preview/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/source` | GET | [src/app/api/documents/templates/[id]/source/route.ts](../../src/app/api/documents/templates/%5Bid%5D/source/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/text` | GET | [src/app/api/documents/templates/[id]/text/route.ts](../../src/app/api/documents/templates/%5Bid%5D/text/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/templates/[id]/workflow` | PATCH | [src/app/api/documents/templates/[id]/workflow/route.ts](../../src/app/api/documents/templates/%5Bid%5D/workflow/route.ts) | [document-templates](flows/document-templates.md) |
| `/api/documents/work-items` | GET | [src/app/api/documents/work-items/route.ts](../../src/app/api/documents/work-items/route.ts) | [document-central](flows/document-central.md) |
| `/api/dp/absence-availability/[requestId]/reconcile` | POST | [src/app/api/dp/absence-availability/[requestId]/reconcile/route.ts](../../src/app/api/dp/absence-availability/%5BrequestId%5D/reconcile/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/absence-coverage/[requestId]` | GET, POST | [src/app/api/dp/absence-coverage/[requestId]/route.ts](../../src/app/api/dp/absence-coverage/%5BrequestId%5D/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/absence-coverage/[requestId]/candidates` | GET | [src/app/api/dp/absence-coverage/[requestId]/candidates/route.ts](../../src/app/api/dp/absence-coverage/%5BrequestId%5D/candidates/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/absence-operational/[requestId]/reconcile` | POST | [src/app/api/dp/absence-operational/[requestId]/reconcile/route.ts](../../src/app/api/dp/absence-operational/%5BrequestId%5D/reconcile/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/absence-retention` | GET | [src/app/api/dp/absence-retention/route.ts](../../src/app/api/dp/absence-retention/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/absence-retention/[caseId]/decision` | POST | [src/app/api/dp/absence-retention/[caseId]/decision/route.ts](../../src/app/api/dp/absence-retention/%5BcaseId%5D/decision/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/absence-retention/[caseId]/execute` | POST | [src/app/api/dp/absence-retention/[caseId]/execute/route.ts](../../src/app/api/dp/absence-retention/%5BcaseId%5D/execute/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/bootstrap` | GET | [src/app/api/dp/bootstrap/route.ts](../../src/app/api/dp/bootstrap/route.ts) | [dp-overview](flows/dp-overview.md) |
| `/api/dp/collaborators/[userId]/employment-reference` | GET, PUT | [src/app/api/dp/collaborators/[userId]/employment-reference/route.ts](../../src/app/api/dp/collaborators/%5BuserId%5D/employment-reference/route.ts) | [people-access](flows/people-access.md) |
| `/api/dp/diarists` | GET, POST | [src/app/api/dp/diarists/route.ts](../../src/app/api/dp/diarists/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/mobile-schedule` | GET | [src/app/api/dp/mobile-schedule/route.ts](../../src/app/api/dp/mobile-schedule/route.ts) | [collaborator-schedule](flows/collaborator-schedule.md) |
| `/api/dp/natasha/availability` | GET | [src/app/api/dp/natasha/availability/route.ts](../../src/app/api/dp/natasha/availability/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/natasha/journeys` | GET | [src/app/api/dp/natasha/journeys/route.ts](../../src/app/api/dp/natasha/journeys/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/natasha/shift-definitions` | GET | [src/app/api/dp/natasha/shift-definitions/route.ts](../../src/app/api/dp/natasha/shift-definitions/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/natasha/team` | GET | [src/app/api/dp/natasha/team/route.ts](../../src/app/api/dp/natasha/team/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/payroll-contacts` | GET, PUT | [src/app/api/dp/payroll-contacts/route.ts](../../src/app/api/dp/payroll-contacts/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-contacts/options` | GET | [src/app/api/dp/payroll-contacts/options/route.ts](../../src/app/api/dp/payroll-contacts/options/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles` | GET, POST | [src/app/api/dp/payroll-cycles/route.ts](../../src/app/api/dp/payroll-cycles/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/context` | GET | [src/app/api/dp/payroll-cycles/context/route.ts](../../src/app/api/dp/payroll-cycles/context/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/conversations` | GET, POST | [src/app/api/dp/payroll-cycles/conversations/route.ts](../../src/app/api/dp/payroll-cycles/conversations/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/corrections` | POST | [src/app/api/dp/payroll-cycles/corrections/route.ts](../../src/app/api/dp/payroll-cycles/corrections/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/finance` | GET, POST | [src/app/api/dp/payroll-cycles/finance/route.ts](../../src/app/api/dp/payroll-cycles/finance/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/finance/release` | POST | [src/app/api/dp/payroll-cycles/finance/release/route.ts](../../src/app/api/dp/payroll-cycles/finance/release/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/portal` | GET, POST | [src/app/api/dp/payroll-cycles/portal/route.ts](../../src/app/api/dp/payroll-cycles/portal/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/previews` | GET, POST | [src/app/api/dp/payroll-cycles/previews/route.ts](../../src/app/api/dp/payroll-cycles/previews/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/receipt-request` | GET, POST | [src/app/api/dp/payroll-cycles/receipt-request/route.ts](../../src/app/api/dp/payroll-cycles/receipt-request/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/receipts` | GET, POST | [src/app/api/dp/payroll-cycles/receipts/route.ts](../../src/app/api/dp/payroll-cycles/receipts/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/receipts/corrections` | GET, POST | [src/app/api/dp/payroll-cycles/receipts/corrections/route.ts](../../src/app/api/dp/payroll-cycles/receipts/corrections/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/rubrics` | GET, POST | [src/app/api/dp/payroll-cycles/rubrics/route.ts](../../src/app/api/dp/payroll-cycles/rubrics/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/send` | POST, GET | [src/app/api/dp/payroll-cycles/send/route.ts](../../src/app/api/dp/payroll-cycles/send/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/statement` | GET, POST | [src/app/api/dp/payroll-cycles/statement/route.ts](../../src/app/api/dp/payroll-cycles/statement/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/statement/analysis` | GET | [src/app/api/dp/payroll-cycles/statement/analysis/route.ts](../../src/app/api/dp/payroll-cycles/statement/analysis/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/statement/candidates` | GET | [src/app/api/dp/payroll-cycles/statement/candidates/route.ts](../../src/app/api/dp/payroll-cycles/statement/candidates/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/payroll-cycles/statement/sources` | GET, POST | [src/app/api/dp/payroll-cycles/statement/sources/route.ts](../../src/app/api/dp/payroll-cycles/statement/sources/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/dp/responsibility-coverages` | GET, PUT | [src/app/api/dp/responsibility-coverages/route.ts](../../src/app/api/dp/responsibility-coverages/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/responsibility-coverages/candidates` | GET | [src/app/api/dp/responsibility-coverages/candidates/route.ts](../../src/app/api/dp/responsibility-coverages/candidates/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/responsibility-tasks` | GET | [src/app/api/dp/responsibility-tasks/route.ts](../../src/app/api/dp/responsibility-tasks/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/responsibility-tasks/[taskId]` | PATCH | [src/app/api/dp/responsibility-tasks/[taskId]/route.ts](../../src/app/api/dp/responsibility-tasks/%5BtaskId%5D/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/schedules/[scheduleId]` | GET, DELETE | [src/app/api/dp/schedules/[scheduleId]/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/absences` | GET | [src/app/api/dp/schedules/[scheduleId]/absences/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/absences/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/schedules/[scheduleId]/coverage-demands/[date]` | PUT, PATCH | [src/app/api/dp/schedules/[scheduleId]/coverage-demands/[date]/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/coverage-demands/%5Bdate%5D/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/day-offs` | POST, DELETE | [src/app/api/dp/schedules/[scheduleId]/day-offs/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/day-offs/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/day-offs/local` | DELETE | [src/app/api/dp/schedules/[scheduleId]/day-offs/local/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/day-offs/local/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/diarist-coverages` | GET, POST | [src/app/api/dp/schedules/[scheduleId]/diarist-coverages/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/diarist-coverages/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/draft-shifts` | GET, POST | [src/app/api/dp/schedules/[scheduleId]/draft-shifts/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/draft-shifts/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/draft-shifts/day-off` | PATCH | [src/app/api/dp/schedules/[scheduleId]/draft-shifts/day-off/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/draft-shifts/day-off/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/external-candidates` | GET | [src/app/api/dp/schedules/[scheduleId]/external-candidates/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/external-candidates/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/journey-validation` | GET | [src/app/api/dp/schedules/[scheduleId]/journey-validation/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/journey-validation/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/publish` | POST | [src/app/api/dp/schedules/[scheduleId]/publish/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/publish/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/shifts` | GET | [src/app/api/dp/schedules/[scheduleId]/shifts/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/shifts/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/shifts/[shiftId]` | PUT, PATCH, DELETE | [src/app/api/dp/schedules/[scheduleId]/shifts/[shiftId]/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/shifts/%5BshiftId%5D/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/shifts/bulk` | POST | [src/app/api/dp/schedules/[scheduleId]/shifts/bulk/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/shifts/bulk/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/[scheduleId]/vacations` | GET | [src/app/api/dp/schedules/[scheduleId]/vacations/route.ts](../../src/app/api/dp/schedules/%5BscheduleId%5D/vacations/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/schedules/manual-journey` | POST | [src/app/api/dp/schedules/manual-journey/route.ts](../../src/app/api/dp/schedules/manual-journey/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/dp/service-providers` | GET, POST | [src/app/api/dp/service-providers/route.ts](../../src/app/api/dp/service-providers/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/dp/service-providers/closures` | GET, POST | [src/app/api/dp/service-providers/closures/route.ts](../../src/app/api/dp/service-providers/closures/route.ts) | [service-provider-access](service-provider-access.md) |
| `/api/dp/shift-swaps` | GET | [src/app/api/dp/shift-swaps/route.ts](../../src/app/api/dp/shift-swaps/route.ts) | [collaborator-requests](flows/collaborator-requests.md) |
| `/api/dp/time-recording/adjustments` | GET, POST | [src/app/api/dp/time-recording/adjustments/route.ts](../../src/app/api/dp/time-recording/adjustments/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/adjustments/[adjustmentId]` | PATCH | [src/app/api/dp/time-recording/adjustments/[adjustmentId]/route.ts](../../src/app/api/dp/time-recording/adjustments/%5BadjustmentId%5D/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/adjustments/[adjustmentId]/day` | GET | [src/app/api/dp/time-recording/adjustments/[adjustmentId]/day/route.ts](../../src/app/api/dp/time-recording/adjustments/%5BadjustmentId%5D/day/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/adjustments/review` | GET | [src/app/api/dp/time-recording/adjustments/review/route.ts](../../src/app/api/dp/time-recording/adjustments/review/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/aej` | POST | [src/app/api/dp/time-recording/aej/route.ts](../../src/app/api/dp/time-recording/aej/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/afd` | POST | [src/app/api/dp/time-recording/afd/route.ts](../../src/app/api/dp/time-recording/afd/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/availability` | GET | [src/app/api/dp/time-recording/availability/route.ts](../../src/app/api/dp/time-recording/availability/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/closing-packages` | GET, POST | [src/app/api/dp/time-recording/closing-packages/route.ts](../../src/app/api/dp/time-recording/closing-packages/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/closing-packages/accountant` | GET | [src/app/api/dp/time-recording/closing-packages/accountant/route.ts](../../src/app/api/dp/time-recording/closing-packages/accountant/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/closing-packages/files` | GET | [src/app/api/dp/time-recording/closing-packages/files/route.ts](../../src/app/api/dp/time-recording/closing-packages/files/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/closing-progress` | GET | [src/app/api/dp/time-recording/closing-progress/route.ts](../../src/app/api/dp/time-recording/closing-progress/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/closures` | GET, POST | [src/app/api/dp/time-recording/closures/route.ts](../../src/app/api/dp/time-recording/closures/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/closures/[competence]` | PATCH | [src/app/api/dp/time-recording/closures/[competence]/route.ts](../../src/app/api/dp/time-recording/closures/%5Bcompetence%5D/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/day-corrections` | GET, POST | [src/app/api/dp/time-recording/day-corrections/route.ts](../../src/app/api/dp/time-recording/day-corrections/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/employees/[employeeUid]` | POST | [src/app/api/dp/time-recording/employees/[employeeUid]/route.ts](../../src/app/api/dp/time-recording/employees/%5BemployeeUid%5D/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/employees/[employeeUid]/review-requests` | POST | [src/app/api/dp/time-recording/employees/[employeeUid]/review-requests/route.ts](../../src/app/api/dp/time-recording/employees/%5BemployeeUid%5D/review-requests/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/fiscal-options` | GET | [src/app/api/dp/time-recording/fiscal-options/route.ts](../../src/app/api/dp/time-recording/fiscal-options/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/journey-location` | POST | [src/app/api/dp/time-recording/journey-location/route.ts](../../src/app/api/dp/time-recording/journey-location/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/journey-location/lease` | POST | [src/app/api/dp/time-recording/journey-location/lease/route.ts](../../src/app/api/dp/time-recording/journey-location/lease/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/location-access` | POST | [src/app/api/dp/time-recording/location-access/route.ts](../../src/app/api/dp/time-recording/location-access/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/location-policies/[unitId]` | GET, PUT | [src/app/api/dp/time-recording/location-policies/[unitId]/route.ts](../../src/app/api/dp/time-recording/location-policies/%5BunitId%5D/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/markings` | POST, GET | [src/app/api/dp/time-recording/markings/route.ts](../../src/app/api/dp/time-recording/markings/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/markings/[receiptId]/classification` | PATCH | [src/app/api/dp/time-recording/markings/[receiptId]/classification/route.ts](../../src/app/api/dp/time-recording/markings/%5BreceiptId%5D/classification/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/mirrors` | GET, POST | [src/app/api/dp/time-recording/mirrors/route.ts](../../src/app/api/dp/time-recording/mirrors/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/mirrors/pdf` | GET | [src/app/api/dp/time-recording/mirrors/pdf/route.ts](../../src/app/api/dp/time-recording/mirrors/pdf/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/month` | GET | [src/app/api/dp/time-recording/month/route.ts](../../src/app/api/dp/time-recording/month/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/month-view` | GET | [src/app/api/dp/time-recording/month-view/route.ts](../../src/app/api/dp/time-recording/month-view/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/offline-cycles` | POST | [src/app/api/dp/time-recording/offline-cycles/route.ts](../../src/app/api/dp/time-recording/offline-cycles/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/offline-permits` | POST | [src/app/api/dp/time-recording/offline-permits/route.ts](../../src/app/api/dp/time-recording/offline-permits/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/options` | GET | [src/app/api/dp/time-recording/options/route.ts](../../src/app/api/dp/time-recording/options/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/payroll-finance` | GET, POST | [src/app/api/dp/time-recording/payroll-finance/route.ts](../../src/app/api/dp/time-recording/payroll-finance/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/payslip-reconciliation` | GET, POST | [src/app/api/dp/time-recording/payslip-reconciliation/route.ts](../../src/app/api/dp/time-recording/payslip-reconciliation/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/pending-days` | GET | [src/app/api/dp/time-recording/pending-days/route.ts](../../src/app/api/dp/time-recording/pending-days/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/pending-receipts` | GET | [src/app/api/dp/time-recording/pending-receipts/route.ts](../../src/app/api/dp/time-recording/pending-receipts/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/receipts/[receiptId]` | GET, POST | [src/app/api/dp/time-recording/receipts/[receiptId]/route.ts](../../src/app/api/dp/time-recording/receipts/%5BreceiptId%5D/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/receipts/export` | GET | [src/app/api/dp/time-recording/receipts/export/route.ts](../../src/app/api/dp/time-recording/receipts/export/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/review-requests/[requestId]` | POST | [src/app/api/dp/time-recording/review-requests/[requestId]/route.ts](../../src/app/api/dp/time-recording/review-requests/%5BrequestId%5D/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/signer-status` | GET | [src/app/api/dp/time-recording/signer-status/route.ts](../../src/app/api/dp/time-recording/signer-status/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time-recording/time-bank` | GET, POST | [src/app/api/dp/time-recording/time-bank/route.ts](../../src/app/api/dp/time-recording/time-bank/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/dp/time/absence-types` | GET, POST | [src/app/api/dp/time/absence-types/route.ts](../../src/app/api/dp/time/absence-types/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/time/absence-types/[id]` | GET, PATCH, DELETE | [src/app/api/dp/time/absence-types/[id]/route.ts](../../src/app/api/dp/time/absence-types/%5Bid%5D/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/dp/time/journeys` | GET, POST | [src/app/api/dp/time/journeys/route.ts](../../src/app/api/dp/time/journeys/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/time/journeys/[id]` | GET, PATCH, DELETE | [src/app/api/dp/time/journeys/[id]/route.ts](../../src/app/api/dp/time/journeys/%5Bid%5D/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/time/overtime-policies` | GET, POST | [src/app/api/dp/time/overtime-policies/route.ts](../../src/app/api/dp/time/overtime-policies/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/time/overtime-policies/[id]` | GET, PATCH, DELETE | [src/app/api/dp/time/overtime-policies/[id]/route.ts](../../src/app/api/dp/time/overtime-policies/%5Bid%5D/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/time/shifts` | GET, POST | [src/app/api/dp/time/shifts/route.ts](../../src/app/api/dp/time/shifts/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/time/shifts/[id]` | GET, PATCH, DELETE | [src/app/api/dp/time/shifts/[id]/route.ts](../../src/app/api/dp/time/shifts/%5Bid%5D/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/unit-groups` | POST | [src/app/api/dp/unit-groups/route.ts](../../src/app/api/dp/unit-groups/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/unit-groups/[groupId]` | PATCH, DELETE | [src/app/api/dp/unit-groups/[groupId]/route.ts](../../src/app/api/dp/unit-groups/%5BgroupId%5D/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/unit-organizations` | POST | [src/app/api/dp/unit-organizations/route.ts](../../src/app/api/dp/unit-organizations/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/unit-organizations/[organizationId]` | PATCH, DELETE | [src/app/api/dp/unit-organizations/[organizationId]/route.ts](../../src/app/api/dp/unit-organizations/%5BorganizationId%5D/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/units` | POST | [src/app/api/dp/units/route.ts](../../src/app/api/dp/units/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/units/[unitId]` | PATCH, DELETE | [src/app/api/dp/units/[unitId]/route.ts](../../src/app/api/dp/units/%5BunitId%5D/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/units/[unitId]/time-zone` | PATCH | [src/app/api/dp/units/[unitId]/time-zone/route.ts](../../src/app/api/dp/units/%5BunitId%5D/time-zone/route.ts) | [dp-configuration](flows/dp-configuration.md) |
| `/api/dp/vacations` | GET, POST | [src/app/api/dp/vacations/route.ts](../../src/app/api/dp/vacations/route.ts) | [vacation-payment-closure](flows/vacation-payment-closure.md) |
| `/api/dp/vacations/[vacationId]` | PATCH, DELETE | [src/app/api/dp/vacations/[vacationId]/route.ts](../../src/app/api/dp/vacations/%5BvacationId%5D/route.ts) | [vacation-payment-closure](flows/vacation-payment-closure.md) |
| `/api/dp/vacations/[vacationId]/assets/[kind]` | GET | [src/app/api/dp/vacations/[vacationId]/assets/[kind]/route.ts](../../src/app/api/dp/vacations/%5BvacationId%5D/assets/%5Bkind%5D/route.ts) | [vacation-notice](flows/vacation-notice.md) |
| `/api/dp/vacations/[vacationId]/events` | GET | [src/app/api/dp/vacations/[vacationId]/events/route.ts](../../src/app/api/dp/vacations/%5BvacationId%5D/events/route.ts) | [vacation-payment-closure](flows/vacation-payment-closure.md) |
| `/api/dp/vacations/[vacationId]/notice` | GET | [src/app/api/dp/vacations/[vacationId]/notice/route.ts](../../src/app/api/dp/vacations/%5BvacationId%5D/notice/route.ts) | [vacation-notice](flows/vacation-notice.md) |
| `/api/dp/vacations/[vacationId]/receipt-documents` | POST | [src/app/api/dp/vacations/[vacationId]/receipt-documents/route.ts](../../src/app/api/dp/vacations/%5BvacationId%5D/receipt-documents/route.ts) | [vacation-receipts](flows/vacation-receipts.md) |
| `/api/dp/vacations/[vacationId]/receipt-documents/[documentId]` | GET | [src/app/api/dp/vacations/[vacationId]/receipt-documents/[documentId]/route.ts](../../src/app/api/dp/vacations/%5BvacationId%5D/receipt-documents/%5BdocumentId%5D/route.ts) | [vacation-receipts](flows/vacation-receipts.md) |
| `/api/financial/accounts` | POST, PATCH, DELETE | [src/app/api/financial/accounts/route.ts](../../src/app/api/financial/accounts/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/acquirer-fees` | GET, POST | [src/app/api/financial/acquirer-fees/route.ts](../../src/app/api/financial/acquirer-fees/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/financial/agent` | POST | [src/app/api/financial/agent/route.ts](../../src/app/api/financial/agent/route.ts) | [financial-overview](flows/financial-overview.md) |
| `/api/financial/analysis-routines` | GET, POST | [src/app/api/financial/analysis-routines/route.ts](../../src/app/api/financial/analysis-routines/route.ts) | [financial-overview](flows/financial-overview.md) |
| `/api/financial/analysis-routines/scheduler` | POST | [src/app/api/financial/analysis-routines/scheduler/route.ts](../../src/app/api/financial/analysis-routines/scheduler/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/financial/beneficiaries` | GET | [src/app/api/financial/beneficiaries/route.ts](../../src/app/api/financial/beneficiaries/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/beneficiaries/entities/[entityId]` | GET, PATCH | [src/app/api/financial/beneficiaries/entities/[entityId]/route.ts](../../src/app/api/financial/beneficiaries/entities/%5BentityId%5D/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/bootstrap` | POST | [src/app/api/financial/bootstrap/route.ts](../../src/app/api/financial/bootstrap/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/budget-inputs` | GET | [src/app/api/financial/budget-inputs/route.ts](../../src/app/api/financial/budget-inputs/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-projects` | GET, POST | [src/app/api/financial/budget-projects/route.ts](../../src/app/api/financial/budget-projects/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-projects/[id]` | GET, PATCH | [src/app/api/financial/budget-projects/[id]/route.ts](../../src/app/api/financial/budget-projects/%5Bid%5D/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-projects/[id]/candidates` | GET | [src/app/api/financial/budget-projects/[id]/candidates/route.ts](../../src/app/api/financial/budget-projects/%5Bid%5D/candidates/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-projects/[id]/expenses` | POST, DELETE | [src/app/api/financial/budget-projects/[id]/expenses/route.ts](../../src/app/api/financial/budget-projects/%5Bid%5D/expenses/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-projects/[id]/stages` | POST | [src/app/api/financial/budget-projects/[id]/stages/route.ts](../../src/app/api/financial/budget-projects/%5Bid%5D/stages/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-rules` | GET, POST | [src/app/api/financial/budget-rules/route.ts](../../src/app/api/financial/budget-rules/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-rules/[id]` | PATCH | [src/app/api/financial/budget-rules/[id]/route.ts](../../src/app/api/financial/budget-rules/%5Bid%5D/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-rules/generate` | POST | [src/app/api/financial/budget-rules/generate/route.ts](../../src/app/api/financial/budget-rules/generate/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budget-rules/preview` | POST | [src/app/api/financial/budget-rules/preview/route.ts](../../src/app/api/financial/budget-rules/preview/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budgets` | GET, POST | [src/app/api/financial/budgets/route.ts](../../src/app/api/financial/budgets/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budgets/[id]` | GET, PATCH | [src/app/api/financial/budgets/[id]/route.ts](../../src/app/api/financial/budgets/%5Bid%5D/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budgets/[id]/coverage` | POST | [src/app/api/financial/budgets/[id]/coverage/route.ts](../../src/app/api/financial/budgets/%5Bid%5D/coverage/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budgets/cash-projections` | GET | [src/app/api/financial/budgets/cash-projections/route.ts](../../src/app/api/financial/budgets/cash-projections/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budgets/centers` | GET | [src/app/api/financial/budgets/centers/route.ts](../../src/app/api/financial/budgets/centers/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budgets/forecast-conversion` | GET, POST | [src/app/api/financial/budgets/forecast-conversion/route.ts](../../src/app/api/financial/budgets/forecast-conversion/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/budgets/person-references` | POST, GET | [src/app/api/financial/budgets/person-references/route.ts](../../src/app/api/financial/budgets/person-references/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/financial/card-statements/[statementId]/reconcile` | POST | [src/app/api/financial/card-statements/[statementId]/reconcile/route.ts](../../src/app/api/financial/card-statements/%5BstatementId%5D/reconcile/route.ts) | [card-statements](flows/card-statements.md) |
| `/api/financial/card-statements/import` | POST | [src/app/api/financial/card-statements/import/route.ts](../../src/app/api/financial/card-statements/import/route.ts) | [card-statements](flows/card-statements.md) |
| `/api/financial/card-statements/import-preview` | POST | [src/app/api/financial/card-statements/import-preview/route.ts](../../src/app/api/financial/card-statements/import-preview/route.ts) | [card-statements](flows/card-statements.md) |
| `/api/financial/cash-audit/catalog` | GET | [src/app/api/financial/cash-audit/catalog/route.ts](../../src/app/api/financial/cash-audit/catalog/route.ts) | [cash-audit](flows/cash-audit.md) |
| `/api/financial/cash-audit/config` | GET, PUT | [src/app/api/financial/cash-audit/config/route.ts](../../src/app/api/financial/cash-audit/config/route.ts) | [cash-audit](flows/cash-audit.md) |
| `/api/financial/cash-audit/sagas/[sourceId]` | GET, POST | [src/app/api/financial/cash-audit/sagas/[sourceId]/route.ts](../../src/app/api/financial/cash-audit/sagas/%5BsourceId%5D/route.ts) | [cash-audit](flows/cash-audit.md) |
| `/api/financial/cash-audit/windows` | GET, POST | [src/app/api/financial/cash-audit/windows/route.ts](../../src/app/api/financial/cash-audit/windows/route.ts) | [cash-audit](flows/cash-audit.md) |
| `/api/financial/cash-audit/windows/[runId]` | GET | [src/app/api/financial/cash-audit/windows/[runId]/route.ts](../../src/app/api/financial/cash-audit/windows/%5BrunId%5D/route.ts) | [cash-audit](flows/cash-audit.md) |
| `/api/financial/cash-closures` | GET | [src/app/api/financial/cash-closures/route.ts](../../src/app/api/financial/cash-closures/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]` | GET, PATCH | [src/app/api/financial/cash-closures/[closureId]/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/audit` | GET | [src/app/api/financial/cash-closures/[closureId]/audit/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/audit/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/daily-conference` | GET, POST | [src/app/api/financial/cash-closures/[closureId]/daily-conference/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/daily-conference/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/expected-adjustment` | POST, DELETE | [src/app/api/financial/cash-closures/[closureId]/expected-adjustment/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/expected-adjustment/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/finalize` | POST | [src/app/api/financial/cash-closures/[closureId]/finalize/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/finalize/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/native-conference` | POST | [src/app/api/financial/cash-closures/[closureId]/native-conference/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/native-conference/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/reopen` | POST | [src/app/api/financial/cash-closures/[closureId]/reopen/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/reopen/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/repair-import` | POST | [src/app/api/financial/cash-closures/[closureId]/repair-import/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/repair-import/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/split-deposit` | POST | [src/app/api/financial/cash-closures/[closureId]/split-deposit/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/split-deposit/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/supplies` | PATCH | [src/app/api/financial/cash-closures/[closureId]/supplies/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/supplies/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/[closureId]/withdrawals` | GET, PATCH | [src/app/api/financial/cash-closures/[closureId]/withdrawals/route.ts](../../src/app/api/financial/cash-closures/%5BclosureId%5D/withdrawals/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/months` | GET | [src/app/api/financial/cash-closures/months/route.ts](../../src/app/api/financial/cash-closures/months/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/overview` | GET | [src/app/api/financial/cash-closures/overview/route.ts](../../src/app/api/financial/cash-closures/overview/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/stone-counts` | POST | [src/app/api/financial/cash-closures/stone-counts/route.ts](../../src/app/api/financial/cash-closures/stone-counts/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-closures/sync` | POST | [src/app/api/financial/cash-closures/sync/route.ts](../../src/app/api/financial/cash-closures/sync/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions` | GET, POST | [src/app/api/financial/cash-counting-sessions/route.ts](../../src/app/api/financial/cash-counting-sessions/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions/[sessionId]` | GET | [src/app/api/financial/cash-counting-sessions/[sessionId]/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions/[sessionId]/cancel` | POST | [src/app/api/financial/cash-counting-sessions/[sessionId]/cancel/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/cancel/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions/[sessionId]/coins/exchange` | POST | [src/app/api/financial/cash-counting-sessions/[sessionId]/coins/exchange/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/coins/exchange/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions/[sessionId]/denominations` | POST | [src/app/api/financial/cash-counting-sessions/[sessionId]/denominations/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/denominations/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions/[sessionId]/draft-position` | PATCH | [src/app/api/financial/cash-counting-sessions/[sessionId]/draft-position/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/draft-position/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions/[sessionId]/finish` | POST | [src/app/api/financial/cash-counting-sessions/[sessionId]/finish/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/finish/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/financial/cash-counting-sessions/[sessionId]/operators` | GET, POST | [src/app/api/financial/cash-counting-sessions/[sessionId]/operators/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/operators/route.ts) | [count-for-deposit](flows/count-for-deposit.md) |
| `/api/financial/cash-counting-sessions/[sessionId]/operators/[id]/correction` | POST | [src/app/api/financial/cash-counting-sessions/[sessionId]/operators/[id]/correction/route.ts](../../src/app/api/financial/cash-counting-sessions/%5BsessionId%5D/operators/%5Bid%5D/correction/route.ts) | [count-for-deposit](flows/count-for-deposit.md) |
| `/api/financial/cash-deposits` | GET | [src/app/api/financial/cash-deposits/route.ts](../../src/app/api/financial/cash-deposits/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/[batchId]` | GET | [src/app/api/financial/cash-deposits/[batchId]/route.ts](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/[batchId]/assemble` | POST | [src/app/api/financial/cash-deposits/[batchId]/assemble/route.ts](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/assemble/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/[batchId]/cancel` | POST | [src/app/api/financial/cash-deposits/[batchId]/cancel/route.ts](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/cancel/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/[batchId]/coins` | POST | [src/app/api/financial/cash-deposits/[batchId]/coins/route.ts](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/coins/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/[batchId]/issue` | POST | [src/app/api/financial/cash-deposits/[batchId]/issue/route.ts](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/issue/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/[batchId]/pdf` | GET | [src/app/api/financial/cash-deposits/[batchId]/pdf/route.ts](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/pdf/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/[batchId]/refresh` | POST | [src/app/api/financial/cash-deposits/[batchId]/refresh/route.ts](../../src/app/api/financial/cash-deposits/%5BbatchId%5D/refresh/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/adjustments/allocate` | POST | [src/app/api/financial/cash-deposits/adjustments/allocate/route.ts](../../src/app/api/financial/cash-deposits/adjustments/allocate/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/coins/exchange` | POST | [src/app/api/financial/cash-deposits/coins/exchange/route.ts](../../src/app/api/financial/cash-deposits/coins/exchange/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/inter/webhook` | GET, POST | [src/app/api/financial/cash-deposits/inter/webhook/route.ts](../../src/app/api/financial/cash-deposits/inter/webhook/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/financial/cash-deposits/reports` | GET | [src/app/api/financial/cash-deposits/reports/route.ts](../../src/app/api/financial/cash-deposits/reports/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-deposits/reports/export` | GET | [src/app/api/financial/cash-deposits/reports/export/route.ts](../../src/app/api/financial/cash-deposits/reports/export/route.ts) | [cash-deposits](flows/cash-deposits.md) |
| `/api/financial/cash-flow-study` | GET | [src/app/api/financial/cash-flow-study/route.ts](../../src/app/api/financial/cash-flow-study/route.ts) | [cash-flow](flows/cash-flow.md) |
| `/api/financial/cli-provisions` | GET | [src/app/api/financial/cli-provisions/route.ts](../../src/app/api/financial/cli-provisions/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/data` | GET | [src/app/api/financial/data/route.ts](../../src/app/api/financial/data/route.ts) | [cash-flow](flows/cash-flow.md) |
| `/api/financial/document-counterparties` | GET | [src/app/api/financial/document-counterparties/route.ts](../../src/app/api/financial/document-counterparties/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/dre/cmv-closure` | POST | [src/app/api/financial/dre/cmv-closure/route.ts](../../src/app/api/financial/dre/cmv-closure/route.ts) | [dre](flows/dre.md) |
| `/api/financial/dre/export` | POST | [src/app/api/financial/dre/export/route.ts](../../src/app/api/financial/dre/export/route.ts) | [dre](flows/dre.md) |
| `/api/financial/dre/source-data` | GET | [src/app/api/financial/dre/source-data/route.ts](../../src/app/api/financial/dre/source-data/route.ts) | [dre](flows/dre.md) |
| `/api/financial/dre/stock-cmv` | GET | [src/app/api/financial/dre/stock-cmv/route.ts](../../src/app/api/financial/dre/stock-cmv/route.ts) | [dre](flows/dre.md) |
| `/api/financial/expenses/[expenseId]/adjustments/[adjustmentId]` | PATCH | [src/app/api/financial/expenses/[expenseId]/adjustments/[adjustmentId]/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/adjustments/%5BadjustmentId%5D/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/expenses/[expenseId]/boleto` | POST, GET | [src/app/api/financial/expenses/[expenseId]/boleto/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/boleto/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/expenses/[expenseId]/boleto/payment` | POST | [src/app/api/financial/expenses/[expenseId]/boleto/payment/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/boleto/payment/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/expenses/[expenseId]/consultancy-pix` | POST | [src/app/api/financial/expenses/[expenseId]/consultancy-pix/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/consultancy-pix/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/expenses/[expenseId]/invoice-files` | GET, POST | [src/app/api/financial/expenses/[expenseId]/invoice-files/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/invoice-files/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/expenses/[expenseId]/invoice-files/[messageId]/[fileId]` | GET | [src/app/api/financial/expenses/[expenseId]/invoice-files/[messageId]/[fileId]/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/invoice-files/%5BmessageId%5D/%5BfileId%5D/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/expenses/[expenseId]/payments` | POST | [src/app/api/financial/expenses/[expenseId]/payments/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/payments/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/expenses/[expenseId]/reconcile-provision` | POST | [src/app/api/financial/expenses/[expenseId]/reconcile-provision/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/reconcile-provision/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/expenses/[expenseId]/settlement` | GET | [src/app/api/financial/expenses/[expenseId]/settlement/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/settlement/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/expenses/[expenseId]/supplier-pix` | POST | [src/app/api/financial/expenses/[expenseId]/supplier-pix/route.ts](../../src/app/api/financial/expenses/%5BexpenseId%5D/supplier-pix/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/expenses/cli-create` | POST, PATCH | [src/app/api/financial/expenses/cli-create/route.ts](../../src/app/api/financial/expenses/cli-create/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/expenses/provision-series` | PATCH | [src/app/api/financial/expenses/provision-series/route.ts](../../src/app/api/financial/expenses/provision-series/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/import-sessions/[sessionId]` | PATCH | [src/app/api/financial/import-sessions/[sessionId]/route.ts](../../src/app/api/financial/import-sessions/%5BsessionId%5D/route.ts) | [expenses](flows/expenses.md) |
| `/api/financial/inbox` | GET | [src/app/api/financial/inbox/route.ts](../../src/app/api/financial/inbox/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]` | GET, PATCH | [src/app/api/financial/inbox/[id]/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/analyze` | POST | [src/app/api/financial/inbox/[id]/analyze/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/analyze/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/case` | GET, PATCH | [src/app/api/financial/inbox/[id]/case/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/case/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/expense` | POST | [src/app/api/financial/inbox/[id]/expense/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/expense/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/files/[fileId]` | GET | [src/app/api/financial/inbox/[id]/files/[fileId]/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/files/%5BfileId%5D/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/files/[fileId]/destination` | POST, DELETE | [src/app/api/financial/inbox/[id]/files/[fileId]/destination/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/files/%5BfileId%5D/destination/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/files/[fileId]/naming` | POST | [src/app/api/financial/inbox/[id]/files/[fileId]/naming/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/files/%5BfileId%5D/naming/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/link` | POST | [src/app/api/financial/inbox/[id]/link/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/link/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/payment` | POST | [src/app/api/financial/inbox/[id]/payment/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/payment/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/pepper-review` | POST | [src/app/api/financial/inbox/[id]/pepper-review/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/pepper-review/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/[id]/pix-payment` | POST | [src/app/api/financial/inbox/[id]/pix-payment/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/pix-payment/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/inbox/[id]/restore` | POST | [src/app/api/financial/inbox/[id]/restore/route.ts](../../src/app/api/financial/inbox/%5Bid%5D/restore/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/bulk-review` | POST | [src/app/api/financial/inbox/bulk-review/route.ts](../../src/app/api/financial/inbox/bulk-review/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inbox/mobile-upload` | POST | [src/app/api/financial/inbox/mobile-upload/route.ts](../../src/app/api/financial/inbox/mobile-upload/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/financial/inbox/mobile-upload/cancel` | POST | [src/app/api/financial/inbox/mobile-upload/cancel/route.ts](../../src/app/api/financial/inbox/mobile-upload/cancel/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/financial/inbox/mobile-upload/reanalyze` | POST | [src/app/api/financial/inbox/mobile-upload/reanalyze/route.ts](../../src/app/api/financial/inbox/mobile-upload/reanalyze/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/financial/inbox/mobile-upload/status` | GET | [src/app/api/financial/inbox/mobile-upload/status/route.ts](../../src/app/api/financial/inbox/mobile-upload/status/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/financial/inbox/settings` | GET, PUT | [src/app/api/financial/inbox/settings/route.ts](../../src/app/api/financial/inbox/settings/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/financial/inter-credit-decisions` | POST | [src/app/api/financial/inter-credit-decisions/route.ts](../../src/app/api/financial/inter-credit-decisions/route.ts) | [cash-flow](flows/cash-flow.md) |
| `/api/financial/management-analysis` | POST | [src/app/api/financial/management-analysis/route.ts](../../src/app/api/financial/management-analysis/route.ts) | [financial-overview](flows/financial-overview.md) |
| `/api/financial/month-closing` | GET | [src/app/api/financial/month-closing/route.ts](../../src/app/api/financial/month-closing/route.ts) | [month-closing](flows/month-closing.md) |
| `/api/financial/payment-requests` | GET, POST | [src/app/api/financial/payment-requests/route.ts](../../src/app/api/financial/payment-requests/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/authorize` | POST | [src/app/api/financial/payment-requests/[id]/authorize/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/authorize/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/cancel-and-replace` | POST | [src/app/api/financial/payment-requests/[id]/cancel-and-replace/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/cancel-and-replace/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/proof` | GET | [src/app/api/financial/payment-requests/[id]/proof/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/proof/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/recover` | POST | [src/app/api/financial/payment-requests/[id]/recover/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/recover/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/refresh` | POST | [src/app/api/financial/payment-requests/[id]/refresh/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/refresh/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/replacement-preflight` | GET | [src/app/api/financial/payment-requests/[id]/replacement-preflight/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/replacement-preflight/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/submit` | POST | [src/app/api/financial/payment-requests/[id]/submit/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/submit/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/[id]/supplier-pix-bank-check` | POST | [src/app/api/financial/payment-requests/[id]/supplier-pix-bank-check/route.ts](../../src/app/api/financial/payment-requests/%5Bid%5D/supplier-pix-bank-check/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/adopt-inter` | POST | [src/app/api/financial/payment-requests/adopt-inter/route.ts](../../src/app/api/financial/payment-requests/adopt-inter/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/payment-requests/history` | GET | [src/app/api/financial/payment-requests/history/route.ts](../../src/app/api/financial/payment-requests/history/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/financial/pdv-stone-review` | GET, POST | [src/app/api/financial/pdv-stone-review/route.ts](../../src/app/api/financial/pdv-stone-review/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/financial/pdv-stone-review/unlinked-resolution` | POST | [src/app/api/financial/pdv-stone-review/unlinked-resolution/route.ts](../../src/app/api/financial/pdv-stone-review/unlinked-resolution/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/financial/stone-agenda` | GET | [src/app/api/financial/stone-agenda/route.ts](../../src/app/api/financial/stone-agenda/route.ts) | [receivables-stone](flows/receivables-stone.md) |
| `/api/financial/stone-anticipations` | GET | [src/app/api/financial/stone-anticipations/route.ts](../../src/app/api/financial/stone-anticipations/route.ts) | [receivables-stone](flows/receivables-stone.md) |
| `/api/financial/stone-fee-expenses` | GET, POST | [src/app/api/financial/stone-fee-expenses/route.ts](../../src/app/api/financial/stone-fee-expenses/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/financial/stone-fees` | GET, POST | [src/app/api/financial/stone-fees/route.ts](../../src/app/api/financial/stone-fees/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/financial/stone-future-receivables` | POST | [src/app/api/financial/stone-future-receivables/route.ts](../../src/app/api/financial/stone-future-receivables/route.ts) | [receivables-stone](flows/receivables-stone.md) |
| `/api/financial/stone-mappings` | GET, POST | [src/app/api/financial/stone-mappings/route.ts](../../src/app/api/financial/stone-mappings/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/financial/stone-portfolio` | GET, POST | [src/app/api/financial/stone-portfolio/route.ts](../../src/app/api/financial/stone-portfolio/route.ts) | [receivables-stone](flows/receivables-stone.md) |
| `/api/financial/stone-portfolio-cron` | POST | [src/app/api/financial/stone-portfolio-cron/route.ts](../../src/app/api/financial/stone-portfolio-cron/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/financial/stone-receipts/reconcile` | POST | [src/app/api/financial/stone-receipts/reconcile/route.ts](../../src/app/api/financial/stone-receipts/reconcile/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/financial/stone-wallet-position` | GET | [src/app/api/financial/stone-wallet-position/route.ts](../../src/app/api/financial/stone-wallet-position/route.ts) | [receivables-stone](flows/receivables-stone.md) |
| `/api/forms/analytics/admin/aggregates/recompute` | POST | [src/app/api/forms/analytics/admin/aggregates/recompute/route.ts](../../src/app/api/forms/analytics/admin/aggregates/recompute/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/admin/privacy/anonymize-due` | POST | [src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts](../../src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/admin/privacy/backfill` | POST | [src/app/api/forms/analytics/admin/privacy/backfill/route.ts](../../src/app/api/forms/analytics/admin/privacy/backfill/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/admin/reprocess/execute` | POST | [src/app/api/forms/analytics/admin/reprocess/execute/route.ts](../../src/app/api/forms/analytics/admin/reprocess/execute/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/admin/reprocess/simulate` | POST | [src/app/api/forms/analytics/admin/reprocess/simulate/route.ts](../../src/app/api/forms/analytics/admin/reprocess/simulate/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/criteria` | GET, POST | [src/app/api/forms/analytics/criteria/route.ts](../../src/app/api/forms/analytics/criteria/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/criteria/[criterionId]` | PATCH, DELETE | [src/app/api/forms/analytics/criteria/[criterionId]/route.ts](../../src/app/api/forms/analytics/criteria/%5BcriterionId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/domains` | GET, POST | [src/app/api/forms/analytics/domains/route.ts](../../src/app/api/forms/analytics/domains/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/domains/[domainId]` | PATCH, DELETE | [src/app/api/forms/analytics/domains/[domainId]/route.ts](../../src/app/api/forms/analytics/domains/%5BdomainId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/jobs/anonymize-due` | POST | [src/app/api/forms/analytics/jobs/anonymize-due/route.ts](../../src/app/api/forms/analytics/jobs/anonymize-due/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/forms/analytics/jobs/recompute-daily` | POST | [src/app/api/forms/analytics/jobs/recompute-daily/route.ts](../../src/app/api/forms/analytics/jobs/recompute-daily/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/forms/analytics/occurrences` | GET | [src/app/api/forms/analytics/occurrences/route.ts](../../src/app/api/forms/analytics/occurrences/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/occurrences/[occurrenceId]` | GET, PATCH | [src/app/api/forms/analytics/occurrences/[occurrenceId]/route.ts](../../src/app/api/forms/analytics/occurrences/%5BoccurrenceId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/occurrences/[occurrenceId]/cancel` | POST | [src/app/api/forms/analytics/occurrences/[occurrenceId]/cancel/route.ts](../../src/app/api/forms/analytics/occurrences/%5BoccurrenceId%5D/cancel/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/occurrences/[occurrenceId]/reject-resolution` | POST | [src/app/api/forms/analytics/occurrences/[occurrenceId]/reject-resolution/route.ts](../../src/app/api/forms/analytics/occurrences/%5BoccurrenceId%5D/reject-resolution/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/occurrences/[occurrenceId]/resolve` | POST | [src/app/api/forms/analytics/occurrences/[occurrenceId]/resolve/route.ts](../../src/app/api/forms/analytics/occurrences/%5BoccurrenceId%5D/resolve/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/occurrences/[occurrenceId]/validate-resolution` | POST | [src/app/api/forms/analytics/occurrences/[occurrenceId]/validate-resolution/route.ts](../../src/app/api/forms/analytics/occurrences/%5BoccurrenceId%5D/validate-resolution/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/occurrences/export.csv` | GET | [src/app/api/forms/analytics/occurrences/export.csv/route.ts](../../src/app/api/forms/analytics/occurrences/export.csv/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/results` | GET, POST | [src/app/api/forms/analytics/results/route.ts](../../src/app/api/forms/analytics/results/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/results/[resultId]` | PATCH, DELETE | [src/app/api/forms/analytics/results/[resultId]/route.ts](../../src/app/api/forms/analytics/results/%5BresultId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/retention-policies` | GET, POST | [src/app/api/forms/analytics/retention-policies/route.ts](../../src/app/api/forms/analytics/retention-policies/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/retention-policies/[policyId]` | PATCH | [src/app/api/forms/analytics/retention-policies/[policyId]/route.ts](../../src/app/api/forms/analytics/retention-policies/%5BpolicyId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/seed` | POST | [src/app/api/forms/analytics/seed/route.ts](../../src/app/api/forms/analytics/seed/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/summary` | GET | [src/app/api/forms/analytics/summary/route.ts](../../src/app/api/forms/analytics/summary/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/targets` | GET, POST | [src/app/api/forms/analytics/targets/route.ts](../../src/app/api/forms/analytics/targets/route.ts) | [forms](flows/forms.md) |
| `/api/forms/analytics/targets/[targetId]` | PATCH, DELETE | [src/app/api/forms/analytics/targets/[targetId]/route.ts](../../src/app/api/forms/analytics/targets/%5BtargetId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/bootstrap` | GET | [src/app/api/forms/bootstrap/route.ts](../../src/app/api/forms/bootstrap/route.ts) | [forms](flows/forms.md) |
| `/api/forms/events/trigger` | POST | [src/app/api/forms/events/trigger/route.ts](../../src/app/api/forms/events/trigger/route.ts) | [forms](flows/forms.md) |
| `/api/forms/executions` | GET, POST | [src/app/api/forms/executions/route.ts](../../src/app/api/forms/executions/route.ts) | [forms](flows/forms.md) |
| `/api/forms/executions/[executionId]` | GET, PATCH | [src/app/api/forms/executions/[executionId]/route.ts](../../src/app/api/forms/executions/%5BexecutionId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/executions/[executionId]/claim` | POST | [src/app/api/forms/executions/[executionId]/claim/route.ts](../../src/app/api/forms/executions/%5BexecutionId%5D/claim/route.ts) | [forms](flows/forms.md) |
| `/api/forms/models` | GET, POST | [src/app/api/forms/models/route.ts](../../src/app/api/forms/models/route.ts) | [forms](flows/forms.md) |
| `/api/forms/models/[modelId]` | PATCH, DELETE | [src/app/api/forms/models/[modelId]/route.ts](../../src/app/api/forms/models/%5BmodelId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/navigation` | GET | [src/app/api/forms/navigation/route.ts](../../src/app/api/forms/navigation/route.ts) | [forms](flows/forms.md) |
| `/api/forms/projects` | GET, POST | [src/app/api/forms/projects/route.ts](../../src/app/api/forms/projects/route.ts) | [forms](flows/forms.md) |
| `/api/forms/projects/[projectId]` | PATCH, DELETE | [src/app/api/forms/projects/[projectId]/route.ts](../../src/app/api/forms/projects/%5BprojectId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/projects/ensure-units` | POST | [src/app/api/forms/projects/ensure-units/route.ts](../../src/app/api/forms/projects/ensure-units/route.ts) | [forms](flows/forms.md) |
| `/api/forms/scheduler` | POST | [src/app/api/forms/scheduler/route.ts](../../src/app/api/forms/scheduler/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/forms/subtypes` | GET, POST | [src/app/api/forms/subtypes/route.ts](../../src/app/api/forms/subtypes/route.ts) | [forms](flows/forms.md) |
| `/api/forms/subtypes/[subtypeId]` | GET, PATCH | [src/app/api/forms/subtypes/[subtypeId]/route.ts](../../src/app/api/forms/subtypes/%5BsubtypeId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/templates` | GET, POST | [src/app/api/forms/templates/route.ts](../../src/app/api/forms/templates/route.ts) | [forms](flows/forms.md) |
| `/api/forms/templates/[templateId]` | GET, PATCH | [src/app/api/forms/templates/[templateId]/route.ts](../../src/app/api/forms/templates/%5BtemplateId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/templates/[templateId]/application` | GET, PATCH | [src/app/api/forms/templates/[templateId]/application/route.ts](../../src/app/api/forms/templates/%5BtemplateId%5D/application/route.ts) | [forms](flows/forms.md) |
| `/api/forms/types` | GET, POST | [src/app/api/forms/types/route.ts](../../src/app/api/forms/types/route.ts) | [forms](flows/forms.md) |
| `/api/forms/types/[typeId]` | GET, PATCH | [src/app/api/forms/types/[typeId]/route.ts](../../src/app/api/forms/types/%5BtypeId%5D/route.ts) | [forms](flows/forms.md) |
| `/api/forms/upload` | POST, PATCH | [src/app/api/forms/upload/route.ts](../../src/app/api/forms/upload/route.ts) | [forms](flows/forms.md) |
| `/api/goals/employee-goals` | POST | [src/app/api/goals/employee-goals/route.ts](../../src/app/api/goals/employee-goals/route.ts) | [goals](flows/goals.md) |
| `/api/goals/mobile` | GET | [src/app/api/goals/mobile/route.ts](../../src/app/api/goals/mobile/route.ts) | [goals](flows/goals.md) |
| `/api/goals/periods/[periodId]/status` | POST | [src/app/api/goals/periods/[periodId]/status/route.ts](../../src/app/api/goals/periods/%5BperiodId%5D/status/route.ts) | [goals](flows/goals.md) |
| `/api/goals/schedule-shifts` | GET | [src/app/api/goals/schedule-shifts/route.ts](../../src/app/api/goals/schedule-shifts/route.ts) | [goals](flows/goals.md) |
| `/api/hr/accountant/[token]` | GET, POST | [src/app/api/hr/accountant/[token]/route.ts](../../src/app/api/hr/accountant/%5Btoken%5D/route.ts) | [onboarding-accountant](flows/onboarding-accountant.md) |
| `/api/hr/applications/[applicationId]/soft-sales-review` | PATCH | [src/app/api/hr/applications/[applicationId]/soft-sales-review/route.ts](../../src/app/api/hr/applications/%5BapplicationId%5D/soft-sales-review/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/apply` | POST | [src/app/api/hr/apply/route.ts](../../src/app/api/hr/apply/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/aso-clinics` | GET, POST | [src/app/api/hr/aso-clinics/route.ts](../../src/app/api/hr/aso-clinics/route.ts) | [onboarding-aso](flows/onboarding-aso.md) |
| `/api/hr/aso/candidate/[token]` | GET, POST | [src/app/api/hr/aso/candidate/[token]/route.ts](../../src/app/api/hr/aso/candidate/%5Btoken%5D/route.ts) | [onboarding-aso](flows/onboarding-aso.md) |
| `/api/hr/aso/clinic/[token]` | GET, POST | [src/app/api/hr/aso/clinic/[token]/route.ts](../../src/app/api/hr/aso/clinic/%5Btoken%5D/route.ts) | [onboarding-aso](flows/onboarding-aso.md) |
| `/api/hr/bootstrap` | GET | [src/app/api/hr/bootstrap/route.ts](../../src/app/api/hr/bootstrap/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/candidates` | GET, POST | [src/app/api/hr/candidates/route.ts](../../src/app/api/hr/candidates/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/candidates/[id]` | PATCH, DELETE | [src/app/api/hr/candidates/[id]/route.ts](../../src/app/api/hr/candidates/%5Bid%5D/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/candidates/[id]/profile` | GET | [src/app/api/hr/candidates/[id]/profile/route.ts](../../src/app/api/hr/candidates/%5Bid%5D/profile/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/collaborators/[userId]/pdv-access` | PATCH, DELETE | [src/app/api/hr/collaborators/[userId]/pdv-access/route.ts](../../src/app/api/hr/collaborators/%5BuserId%5D/pdv-access/route.ts) | [people-access](flows/people-access.md) |
| `/api/hr/consents/image-voice/[employeeId]` | GET, POST | [src/app/api/hr/consents/image-voice/[employeeId]/route.ts](../../src/app/api/hr/consents/image-voice/%5BemployeeId%5D/route.ts) | [consents](flows/consents.md) |
| `/api/hr/departments` | GET, POST | [src/app/api/hr/departments/route.ts](../../src/app/api/hr/departments/route.ts) | [organization](flows/organization.md) |
| `/api/hr/departments/[departmentId]` | PATCH | [src/app/api/hr/departments/[departmentId]/route.ts](../../src/app/api/hr/departments/%5BdepartmentId%5D/route.ts) | [organization](flows/organization.md) |
| `/api/hr/employee-document-folder-profile` | GET | [src/app/api/hr/employee-document-folder-profile/route.ts](../../src/app/api/hr/employee-document-folder-profile/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents` | GET, POST, PATCH, DELETE | [src/app/api/hr/employee-documents/route.ts](../../src/app/api/hr/employee-documents/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/access` | POST | [src/app/api/hr/employee-documents/access/route.ts](../../src/app/api/hr/employee-documents/access/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/analyze-upload` | POST | [src/app/api/hr/employee-documents/analyze-upload/route.ts](../../src/app/api/hr/employee-documents/analyze-upload/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/batches` | GET | [src/app/api/hr/employee-documents/batches/route.ts](../../src/app/api/hr/employee-documents/batches/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/classification` | POST | [src/app/api/hr/employee-documents/classification/route.ts](../../src/app/api/hr/employee-documents/classification/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/cleanup` | POST | [src/app/api/hr/employee-documents/cleanup/route.ts](../../src/app/api/hr/employee-documents/cleanup/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/confirm` | POST | [src/app/api/hr/employee-documents/confirm/route.ts](../../src/app/api/hr/employee-documents/confirm/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/item` | PATCH | [src/app/api/hr/employee-documents/item/route.ts](../../src/app/api/hr/employee-documents/item/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/organization` | POST | [src/app/api/hr/employee-documents/organization/route.ts](../../src/app/api/hr/employee-documents/organization/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/publication` | POST | [src/app/api/hr/employee-documents/publication/route.ts](../../src/app/api/hr/employee-documents/publication/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/publication-policy` | GET, PUT | [src/app/api/hr/employee-documents/publication-policy/route.ts](../../src/app/api/hr/employee-documents/publication-policy/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/reanalyze` | POST | [src/app/api/hr/employee-documents/reanalyze/route.ts](../../src/app/api/hr/employee-documents/reanalyze/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/status` | POST | [src/app/api/hr/employee-documents/status/route.ts](../../src/app/api/hr/employee-documents/status/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/summary` | GET | [src/app/api/hr/employee-documents/summary/route.ts](../../src/app/api/hr/employee-documents/summary/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/employee-documents/visibility` | GET, PUT | [src/app/api/hr/employee-documents/visibility/route.ts](../../src/app/api/hr/employee-documents/visibility/route.ts) | [employee-documents](flows/employee-documents.md) |
| `/api/hr/functions` | GET, POST | [src/app/api/hr/functions/route.ts](../../src/app/api/hr/functions/route.ts) | [organization](flows/organization.md) |
| `/api/hr/functions/[functionId]` | PATCH | [src/app/api/hr/functions/[functionId]/route.ts](../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts) | [organization](flows/organization.md) |
| `/api/hr/functions/[functionId]/salary-history` | GET, POST | [src/app/api/hr/functions/[functionId]/salary-history/route.ts](../../src/app/api/hr/functions/%5BfunctionId%5D/salary-history/route.ts) | [function-remuneration](flows/function-remuneration.md) |
| `/api/hr/integration-templates` | GET, POST | [src/app/api/hr/integration-templates/route.ts](../../src/app/api/hr/integration-templates/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/integration-templates/[templateId]` | GET, PATCH, DELETE | [src/app/api/hr/integration-templates/[templateId]/route.ts](../../src/app/api/hr/integration-templates/%5BtemplateId%5D/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/integration-templates/[templateId]/publish` | POST | [src/app/api/hr/integration-templates/[templateId]/publish/route.ts](../../src/app/api/hr/integration-templates/%5BtemplateId%5D/publish/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/integration-templates/[templateId]/versions/[version]` | GET | [src/app/api/hr/integration-templates/[templateId]/versions/[version]/route.ts](../../src/app/api/hr/integration-templates/%5BtemplateId%5D/versions/%5Bversion%5D/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/integrations/pdvlegal/catalog` | GET | [src/app/api/hr/integrations/pdvlegal/catalog/route.ts](../../src/app/api/hr/integrations/pdvlegal/catalog/route.ts) | [people-access](flows/people-access.md) |
| `/api/hr/login-access` | GET, POST | [src/app/api/hr/login-access/route.ts](../../src/app/api/hr/login-access/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/hr/login-access/audit` | GET | [src/app/api/hr/login-access/audit/route.ts](../../src/app/api/hr/login-access/audit/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/hr/navigation` | GET | [src/app/api/hr/navigation/route.ts](../../src/app/api/hr/navigation/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/onboarding` | GET, POST | [src/app/api/hr/onboarding/route.ts](../../src/app/api/hr/onboarding/route.ts) | [onboarding-stage-control](flows/onboarding-stage-control.md) |
| `/api/hr/onboarding/[id]` | GET, PATCH | [src/app/api/hr/onboarding/[id]/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/route.ts) | [onboarding-stage-control](flows/onboarding-stage-control.md) |
| `/api/hr/onboarding/[id]/accountant-form` | POST | [src/app/api/hr/onboarding/[id]/accountant-form/route.tsx](../../src/app/api/hr/onboarding/%5Bid%5D/accountant-form/route.tsx) | [onboarding-accountant](flows/onboarding-accountant.md) |
| `/api/hr/onboarding/[id]/accountant-workflow` | GET, POST, PATCH | [src/app/api/hr/onboarding/[id]/accountant-workflow/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/accountant-workflow/route.ts) | [onboarding-accountant](flows/onboarding-accountant.md) |
| `/api/hr/onboarding/[id]/aso-guide` | POST | [src/app/api/hr/onboarding/[id]/aso-guide/route.tsx](../../src/app/api/hr/onboarding/%5Bid%5D/aso-guide/route.tsx) | [onboarding-aso](flows/onboarding-aso.md) |
| `/api/hr/onboarding/[id]/aso-workflow` | GET, PATCH | [src/app/api/hr/onboarding/[id]/aso-workflow/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/aso-workflow/route.ts) | [onboarding-aso](flows/onboarding-aso.md) |
| `/api/hr/onboarding/[id]/integration` | GET, PATCH | [src/app/api/hr/onboarding/[id]/integration/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/integration/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/onboarding/[id]/pj-workflow` | GET, PATCH | [src/app/api/hr/onboarding/[id]/pj-workflow/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/pj-workflow/route.ts) | [onboarding-pj-workflow](flows/onboarding-pj-workflow.md) |
| `/api/hr/onboarding/[id]/probation` | GET, PATCH | [src/app/api/hr/onboarding/[id]/probation/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/probation/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/onboarding/[id]/signature-documents` | GET, POST | [src/app/api/hr/onboarding/[id]/signature-documents/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/signature-documents/route.ts) | [onboarding-signatures](flows/onboarding-signatures.md) |
| `/api/hr/onboarding/[id]/training` | PATCH | [src/app/api/hr/onboarding/[id]/training/route.ts](../../src/app/api/hr/onboarding/%5Bid%5D/training/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/onboarding/access-catalog` | GET | [src/app/api/hr/onboarding/access-catalog/route.ts](../../src/app/api/hr/onboarding/access-catalog/route.ts) | [onboarding-stage-control](flows/onboarding-stage-control.md) |
| `/api/hr/onboarding/public/[token]` | GET, POST | [src/app/api/hr/onboarding/public/[token]/route.ts](../../src/app/api/hr/onboarding/public/%5Btoken%5D/route.ts) | [onboarding-public-documents](flows/onboarding-public-documents.md) |
| `/api/hr/openings` | GET, POST | [src/app/api/hr/openings/route.ts](../../src/app/api/hr/openings/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/openings/[id]` | PATCH, DELETE | [src/app/api/hr/openings/[id]/route.ts](../../src/app/api/hr/openings/%5Bid%5D/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/openings/public` | GET | [src/app/api/hr/openings/public/route.ts](../../src/app/api/hr/openings/public/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/probation/alerts` | POST | [src/app/api/hr/probation/alerts/route.ts](../../src/app/api/hr/probation/alerts/route.ts) | [onboarding-training](flows/onboarding-training.md) |
| `/api/hr/public-stats` | GET | [src/app/api/hr/public-stats/route.ts](../../src/app/api/hr/public-stats/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/recruitment/bank-decision` | POST | [src/app/api/hr/recruitment/bank-decision/route.ts](../../src/app/api/hr/recruitment/bank-decision/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/recruitment/forms/talent-pool` | GET, PATCH | [src/app/api/hr/recruitment/forms/talent-pool/route.ts](../../src/app/api/hr/recruitment/forms/talent-pool/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/recruitment/forms/talent-pool/public` | GET | [src/app/api/hr/recruitment/forms/talent-pool/public/route.ts](../../src/app/api/hr/recruitment/forms/talent-pool/public/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/roles` | GET, POST | [src/app/api/hr/roles/route.ts](../../src/app/api/hr/roles/route.ts) | [organization](flows/organization.md) |
| `/api/hr/roles/[roleId]` | PATCH | [src/app/api/hr/roles/[roleId]/route.ts](../../src/app/api/hr/roles/%5BroleId%5D/route.ts) | [organization](flows/organization.md) |
| `/api/hr/roles/[roleId]/sync-profile` | POST | [src/app/api/hr/roles/[roleId]/sync-profile/route.ts](../../src/app/api/hr/roles/%5BroleId%5D/sync-profile/route.ts) | [organization](flows/organization.md) |
| `/api/hr/talent` | POST | [src/app/api/hr/talent/route.ts](../../src/app/api/hr/talent/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/termination-accountant/[token]` | GET, POST | [src/app/api/hr/termination-accountant/[token]/route.ts](../../src/app/api/hr/termination-accountant/%5Btoken%5D/route.ts) | [termination-audit-payment-closure](flows/termination-audit-payment-closure.md) |
| `/api/hr/termination-documents/[token]` | GET | [src/app/api/hr/termination-documents/[token]/route.ts](../../src/app/api/hr/termination-documents/%5Btoken%5D/route.ts) | [termination-audit-payment-closure](flows/termination-audit-payment-closure.md) |
| `/api/hr/terminations` | GET, POST | [src/app/api/hr/terminations/route.ts](../../src/app/api/hr/terminations/route.ts) | [termination-audit-payment-closure](flows/termination-audit-payment-closure.md) |
| `/api/hr/terminations/[id]` | GET, PATCH | [src/app/api/hr/terminations/[id]/route.ts](../../src/app/api/hr/terminations/%5Bid%5D/route.ts) | [termination-audit-payment-closure](flows/termination-audit-payment-closure.md) |
| `/api/hr/terminations/[id]/asset` | GET | [src/app/api/hr/terminations/[id]/asset/route.ts](../../src/app/api/hr/terminations/%5Bid%5D/asset/route.ts) | [termination-audit-payment-closure](flows/termination-audit-payment-closure.md) |
| `/api/hr/terminations/[id]/letter` | POST | [src/app/api/hr/terminations/[id]/letter/route.ts](../../src/app/api/hr/terminations/%5Bid%5D/letter/route.ts) | [termination-audit-payment-closure](flows/termination-audit-payment-closure.md) |
| `/api/hr/upload` | POST | [src/app/api/hr/upload/route.ts](../../src/app/api/hr/upload/route.ts) | [recruitment](flows/recruitment.md) |
| `/api/hr/vacation-accountant/[token]` | GET, POST | [src/app/api/hr/vacation-accountant/[token]/route.ts](../../src/app/api/hr/vacation-accountant/%5Btoken%5D/route.ts) | [vacation-accountant-dispatch](flows/vacation-accountant-dispatch.md) |
| `/api/integrations/bizneo/push-schedule` | POST | [src/app/api/integrations/bizneo/push-schedule/route.ts](../../src/app/api/integrations/bizneo/push-schedule/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/integrations/bizneo/shift-templates` | GET | [src/app/api/integrations/bizneo/shift-templates/route.ts](../../src/app/api/integrations/bizneo/shift-templates/route.ts) | [dp-schedules](flows/dp-schedules.md) |
| `/api/integrations/bizneo/sync-taxons` | GET | [src/app/api/integrations/bizneo/sync-taxons/route.ts](../../src/app/api/integrations/bizneo/sync-taxons/route.ts) | [rh-bizneo](flows/rh-bizneo.md) |
| `/api/integrations/bizneo/sync-users` | GET | [src/app/api/integrations/bizneo/sync-users/route.ts](../../src/app/api/integrations/bizneo/sync-users/route.ts) | [rh-bizneo](flows/rh-bizneo.md) |
| `/api/integrations/instagram/feed` | GET | [src/app/api/integrations/instagram/feed/route.ts](../../src/app/api/integrations/instagram/feed/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/insights` | GET | [src/app/api/integrations/instagram/insights/route.ts](../../src/app/api/integrations/instagram/insights/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/media` | GET, POST | [src/app/api/integrations/instagram/media/route.ts](../../src/app/api/integrations/instagram/media/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/media/[id]` | GET | [src/app/api/integrations/instagram/media/[id]/route.ts](../../src/app/api/integrations/instagram/media/%5Bid%5D/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/media/folders` | GET, POST | [src/app/api/integrations/instagram/media/folders/route.ts](../../src/app/api/integrations/instagram/media/folders/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/media/folders/[id]` | PATCH, DELETE | [src/app/api/integrations/instagram/media/folders/[id]/route.ts](../../src/app/api/integrations/instagram/media/folders/%5Bid%5D/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/media/move` | POST | [src/app/api/integrations/instagram/media/move/route.ts](../../src/app/api/integrations/instagram/media/move/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/posts` | GET, POST | [src/app/api/integrations/instagram/posts/route.ts](../../src/app/api/integrations/instagram/posts/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/posts/[id]` | GET, PATCH | [src/app/api/integrations/instagram/posts/[id]/route.ts](../../src/app/api/integrations/instagram/posts/%5Bid%5D/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/posts/[id]/actions` | POST | [src/app/api/integrations/instagram/posts/[id]/actions/route.ts](../../src/app/api/integrations/instagram/posts/%5Bid%5D/actions/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/posts/[id]/media` | POST | [src/app/api/integrations/instagram/posts/[id]/media/route.ts](../../src/app/api/integrations/instagram/posts/%5Bid%5D/media/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/posts/[id]/media/[mediaId]` | GET | [src/app/api/integrations/instagram/posts/[id]/media/[mediaId]/route.ts](../../src/app/api/integrations/instagram/posts/%5Bid%5D/media/%5BmediaId%5D/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/schedule` | GET, POST | [src/app/api/integrations/instagram/schedule/route.ts](../../src/app/api/integrations/instagram/schedule/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/schedule/[id]` | PATCH, DELETE | [src/app/api/integrations/instagram/schedule/[id]/route.ts](../../src/app/api/integrations/instagram/schedule/%5Bid%5D/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/instagram/schedule/[id]/media/[index]` | GET | [src/app/api/integrations/instagram/schedule/[id]/media/[index]/route.ts](../../src/app/api/integrations/instagram/schedule/%5Bid%5D/media/%5Bindex%5D/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/marketing/products` | GET | [src/app/api/integrations/marketing/products/route.ts](../../src/app/api/integrations/marketing/products/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/integrations/pdvlegal/filiais` | GET | [src/app/api/integrations/pdvlegal/filiais/route.ts](../../src/app/api/integrations/pdvlegal/filiais/route.ts) | [pdv-sync](flows/pdv-sync.md) |
| `/api/integrations/pdvlegal/inspect` | GET | [src/app/api/integrations/pdvlegal/inspect/route.ts](../../src/app/api/integrations/pdvlegal/inspect/route.ts) | [pdv-sync](flows/pdv-sync.md) |
| `/api/integrations/pdvlegal/sync` | GET | [src/app/api/integrations/pdvlegal/sync/route.ts](../../src/app/api/integrations/pdvlegal/sync/route.ts) | [pdv-sync](flows/pdv-sync.md) |
| `/api/jobs/acquirer-fees/auto` | POST | [src/app/api/jobs/acquirer-fees/auto/route.ts](../../src/app/api/jobs/acquirer-fees/auto/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/jobs/assets/maintenance-materialize` | POST | [src/app/api/jobs/assets/maintenance-materialize/route.ts](../../src/app/api/jobs/assets/maintenance-materialize/route.ts) | [assets](flows/assets.md) |
| `/api/jobs/cash-audit` | GET, POST | [src/app/api/jobs/cash-audit/route.ts](../../src/app/api/jobs/cash-audit/route.ts) | [cash-audit](flows/cash-audit.md) |
| `/api/jobs/cash-closures/daily-sync` | POST | [src/app/api/jobs/cash-closures/daily-sync/route.ts](../../src/app/api/jobs/cash-closures/daily-sync/route.ts) | [cash-closures](flows/cash-closures.md) |
| `/api/jobs/cash-deposits/reconcile` | POST | [src/app/api/jobs/cash-deposits/reconcile/route.ts](../../src/app/api/jobs/cash-deposits/reconcile/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/jobs/documents/retention-reconcile` | POST | [src/app/api/jobs/documents/retention-reconcile/route.ts](../../src/app/api/jobs/documents/retention-reconcile/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/jobs/dp-payroll/conversations` | POST | [src/app/api/jobs/dp-payroll/conversations/route.ts](../../src/app/api/jobs/dp-payroll/conversations/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/jobs/dp-payroll/reminders` | POST | [src/app/api/jobs/dp-payroll/reminders/route.ts](../../src/app/api/jobs/dp-payroll/reminders/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/jobs/dp/absences/tacit-approval` | POST | [src/app/api/jobs/dp/absences/tacit-approval/route.ts](../../src/app/api/jobs/dp/absences/tacit-approval/route.ts) | [dp-absences](flows/dp-absences.md) |
| `/api/jobs/dp/time-closing/overdue` | POST | [src/app/api/jobs/dp/time-closing/overdue/route.ts](../../src/app/api/jobs/dp/time-closing/overdue/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/jobs/dp/time-recording/automatic-absences` | POST | [src/app/api/jobs/dp/time-recording/automatic-absences/route.ts](../../src/app/api/jobs/dp/time-recording/automatic-absences/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/jobs/dp/time-recording/review-requests` | POST | [src/app/api/jobs/dp/time-recording/review-requests/route.ts](../../src/app/api/jobs/dp/time-recording/review-requests/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/jobs/financial-budgets/generate` | POST | [src/app/api/jobs/financial-budgets/generate/route.ts](../../src/app/api/jobs/financial-budgets/generate/route.ts) | [financial-budgets](flows/financial-budgets.md) |
| `/api/jobs/financial-inbox/maintenance` | POST | [src/app/api/jobs/financial-inbox/maintenance/route.ts](../../src/app/api/jobs/financial-inbox/maintenance/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/jobs/financial-inbox/pepper` | POST | [src/app/api/jobs/financial-inbox/pepper/route.ts](../../src/app/api/jobs/financial-inbox/pepper/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/jobs/hr/onboarding-document-discard` | POST | [src/app/api/jobs/hr/onboarding-document-discard/route.ts](../../src/app/api/jobs/hr/onboarding-document-discard/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/jobs/inter/cobrancas/reconcile` | POST | [src/app/api/jobs/inter/cobrancas/reconcile/route.ts](../../src/app/api/jobs/inter/cobrancas/reconcile/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/jobs/inter/reconcile` | POST | [src/app/api/jobs/inter/reconcile/route.ts](../../src/app/api/jobs/inter/reconcile/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/jobs/inter/statements/sync` | POST | [src/app/api/jobs/inter/statements/sync/route.ts](../../src/app/api/jobs/inter/statements/sync/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/jobs/rep-p/availability-events` | POST | [src/app/api/jobs/rep-p/availability-events/route.ts](../../src/app/api/jobs/rep-p/availability-events/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/jobs/rep-p/receipts-retry` | POST | [src/app/api/jobs/rep-p/receipts-retry/route.ts](../../src/app/api/jobs/rep-p/receipts-retry/route.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `/api/jobs/stone-pix/request` | POST | [src/app/api/jobs/stone-pix/request/route.ts](../../src/app/api/jobs/stone-pix/request/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/jobs/stone-sales-review/reconcile` | POST | [src/app/api/jobs/stone-sales-review/reconcile/route.ts](../../src/app/api/jobs/stone-sales-review/reconcile/route.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `/api/jobs/system-notices/daily` | POST | [src/app/api/jobs/system-notices/daily/route.ts](../../src/app/api/jobs/system-notices/daily/route.ts) | [system-notices](flows/system-notices.md) |
| `/api/jobs/users/operational-follow-up` | POST | [src/app/api/jobs/users/operational-follow-up/route.ts](../../src/app/api/jobs/users/operational-follow-up/route.ts) | [people-access](flows/people-access.md) |
| `/api/mercadorias` | GET | [src/app/api/mercadorias/route.ts](../../src/app/api/mercadorias/route.ts) | [registry](flows/registry.md) |
| `/api/mercadorias/export` | GET | [src/app/api/mercadorias/export/route.ts](../../src/app/api/mercadorias/export/route.ts) | [registry](flows/registry.md) |
| `/api/mobile/app-attestation` | POST, GET | [src/app/api/mobile/app-attestation/route.ts](../../src/app/api/mobile/app-attestation/route.ts) | [android-direct-apk-attestation](android-direct-apk-attestation.md) |
| `/api/mobile/auth/google-migration` | GET, POST | [src/app/api/mobile/auth/google-migration/route.ts](../../src/app/api/mobile/auth/google-migration/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/mobile/corporate-device` | GET, POST | [src/app/api/mobile/corporate-device/route.ts](../../src/app/api/mobile/corporate-device/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/mobile/payments` | GET | [src/app/api/mobile/payments/route.ts](../../src/app/api/mobile/payments/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/mobile/payments/[id]` | GET | [src/app/api/mobile/payments/[id]/route.ts](../../src/app/api/mobile/payments/%5Bid%5D/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/mobile/payments/[id]/authorize` | POST | [src/app/api/mobile/payments/[id]/authorize/route.ts](../../src/app/api/mobile/payments/%5Bid%5D/authorize/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/mobile/payments/[id]/bank-check` | GET | [src/app/api/mobile/payments/[id]/bank-check/route.ts](../../src/app/api/mobile/payments/%5Bid%5D/bank-check/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/mobile/payments/[id]/document` | GET | [src/app/api/mobile/payments/[id]/document/route.ts](../../src/app/api/mobile/payments/%5Bid%5D/document/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/mobile/payments/[id]/submit` | POST | [src/app/api/mobile/payments/[id]/submit/route.ts](../../src/app/api/mobile/payments/%5Bid%5D/submit/route.ts) | [payment-requests](flows/payment-requests.md) |
| `/api/mobile/pepper/reviews` | GET, POST | [src/app/api/mobile/pepper/reviews/route.ts](../../src/app/api/mobile/pepper/reviews/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/mobile/profile` | GET | [src/app/api/mobile/profile/route.ts](../../src/app/api/mobile/profile/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/mobile/profile/photo` | POST | [src/app/api/mobile/profile/photo/route.ts](../../src/app/api/mobile/profile/photo/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/mobile/push/devices` | POST, DELETE | [src/app/api/mobile/push/devices/route.ts](../../src/app/api/mobile/push/devices/route.ts) | [coala-go-parity](coala-go-parity.md) |
| `/api/observability/client-errors` | POST | [src/app/api/observability/client-errors/route.ts](../../src/app/api/observability/client-errors/route.ts) | [observability](observability.md) |
| `/api/privacy/incidents` | GET, POST | [src/app/api/privacy/incidents/route.ts](../../src/app/api/privacy/incidents/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/privacy/incidents/[id]` | PATCH | [src/app/api/privacy/incidents/[id]/route.ts](../../src/app/api/privacy/incidents/%5Bid%5D/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/privacy/person-inventory` | GET | [src/app/api/privacy/person-inventory/route.ts](../../src/app/api/privacy/person-inventory/route.ts) | [document-person-traceability](document-person-traceability.md) |
| `/api/privacy/requests` | GET, POST | [src/app/api/privacy/requests/route.ts](../../src/app/api/privacy/requests/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/privacy/requests/[id]` | PATCH | [src/app/api/privacy/requests/[id]/route.ts](../../src/app/api/privacy/requests/%5Bid%5D/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/processes` | GET | [src/app/api/processes/route.ts](../../src/app/api/processes/route.ts) | [termination-process-center](flows/termination-process-center.md) |
| `/api/products` | POST | [src/app/api/products/route.ts](../../src/app/api/products/route.ts) | [registry](flows/registry.md) |
| `/api/products/[id]` | PUT | [src/app/api/products/[id]/route.ts](../../src/app/api/products/%5Bid%5D/route.ts) | [registry](flows/registry.md) |
| `/api/products/barcode/[codigo]` | GET | [src/app/api/products/barcode/[codigo]/route.ts](../../src/app/api/products/barcode/%5Bcodigo%5D/route.ts) | [registry](flows/registry.md) |
| `/api/products/barcode/[codigo]/sources` | GET | [src/app/api/products/barcode/[codigo]/sources/route.ts](../../src/app/api/products/barcode/%5Bcodigo%5D/sources/route.ts) | [registry](flows/registry.md) |
| `/api/profile-compliance` | GET, POST | [src/app/api/profile-compliance/route.ts](../../src/app/api/profile-compliance/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/profile-compliance/overview` | GET | [src/app/api/profile-compliance/overview/route.ts](../../src/app/api/profile-compliance/overview/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/public/bio` | GET | [src/app/api/public/bio/route.ts](../../src/app/api/public/bio/route.ts) | [settings](flows/settings.md) |
| `/api/public/bio/analytics` | POST | [src/app/api/public/bio/analytics/route.ts](../../src/app/api/public/bio/analytics/route.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `/api/public/bio/media/[id]` | GET | [src/app/api/public/bio/media/[id]/route.ts](../../src/app/api/public/bio/media/%5Bid%5D/route.ts) | [settings](flows/settings.md) |
| `/api/purchasing/[...path]` | GET, POST, PATCH, DELETE | [src/app/api/purchasing/[...path]/route.ts](../../src/app/api/purchasing/%5B...path%5D/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/local-purchases/confirm` | POST | [src/app/api/purchasing/local-purchases/confirm/route.ts](../../src/app/api/purchasing/local-purchases/confirm/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/local-purchases/context` | GET | [src/app/api/purchasing/local-purchases/context/route.ts](../../src/app/api/purchasing/local-purchases/context/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/local-purchases/link-withdrawal` | POST | [src/app/api/purchasing/local-purchases/link-withdrawal/route.ts](../../src/app/api/purchasing/local-purchases/link-withdrawal/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/local-purchases/list` | GET | [src/app/api/purchasing/local-purchases/list/route.ts](../../src/app/api/purchasing/local-purchases/list/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/local-purchases/reverse` | POST | [src/app/api/purchasing/local-purchases/reverse/route.ts](../../src/app/api/purchasing/local-purchases/reverse/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/local-purchases/withdrawals` | GET | [src/app/api/purchasing/local-purchases/withdrawals/route.ts](../../src/app/api/purchasing/local-purchases/withdrawals/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/pending-by-destination` | GET | [src/app/api/purchasing/pending-by-destination/route.ts](../../src/app/api/purchasing/pending-by-destination/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/purchasing/pending-by-destination/ignore` | POST | [src/app/api/purchasing/pending-by-destination/ignore/route.ts](../../src/app/api/purchasing/pending-by-destination/ignore/route.ts) | [purchasing-order-receipt](flows/purchasing-order-receipt.md) |
| `/api/registry/[...path]` | GET, POST, PATCH, DELETE | [src/app/api/registry/[...path]/route.ts](../../src/app/api/registry/%5B...path%5D/route.ts) | [registry](flows/registry.md) |
| `/api/registry/cnpj/[cnpj]` | GET | [src/app/api/registry/cnpj/[cnpj]/route.ts](../../src/app/api/registry/cnpj/%5Bcnpj%5D/route.ts) | [registry](flows/registry.md) |
| `/api/registry/supplier-groups` | GET, POST | [src/app/api/registry/supplier-groups/route.ts](../../src/app/api/registry/supplier-groups/route.ts) | [registry](flows/registry.md) |
| `/api/rh/employee-profile/[employeeId]` | GET | [src/app/api/rh/employee-profile/[employeeId]/route.ts](../../src/app/api/rh/employee-profile/%5BemployeeId%5D/route.ts) | [rh-bizneo](flows/rh-bizneo.md) |
| `/api/rh/employee-profile/[employeeId]/image-voice-consent` | POST | [src/app/api/rh/employee-profile/[employeeId]/image-voice-consent/route.ts](../../src/app/api/rh/employee-profile/%5BemployeeId%5D/image-voice-consent/route.ts) | [rh-bizneo](flows/rh-bizneo.md) |
| `/api/rh/employee-profile/[employeeId]/salary-history` | GET | [src/app/api/rh/employee-profile/[employeeId]/salary-history/route.ts](../../src/app/api/rh/employee-profile/%5BemployeeId%5D/salary-history/route.ts) | [function-remuneration](flows/function-remuneration.md) |
| `/api/rh/field-map` | GET, PUT | [src/app/api/rh/field-map/route.ts](../../src/app/api/rh/field-map/route.ts) | [rh-bizneo](flows/rh-bizneo.md) |
| `/api/rh/field-visibility` | GET, PATCH | [src/app/api/rh/field-visibility/route.ts](../../src/app/api/rh/field-visibility/route.ts) | [people-access](flows/people-access.md) |
| `/api/service-portal/activate` | POST | [src/app/api/service-portal/activate/route.ts](../../src/app/api/service-portal/activate/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/service-portal/closures` | GET, POST | [src/app/api/service-portal/closures/route.ts](../../src/app/api/service-portal/closures/route.ts) | [service-provider-access](service-provider-access.md) |
| `/api/service-portal/login` | POST | [src/app/api/service-portal/login/route.ts](../../src/app/api/service-portal/login/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/service-portal/logout` | POST | [src/app/api/service-portal/logout/route.ts](../../src/app/api/service-portal/logout/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/service-portal/payroll` | GET, POST | [src/app/api/service-portal/payroll/route.ts](../../src/app/api/service-portal/payroll/route.ts) | [service-provider-access](service-provider-access.md) |
| `/api/service-portal/payroll/upload` | POST | [src/app/api/service-portal/payroll/upload/route.ts](../../src/app/api/service-portal/payroll/upload/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/service-portal/session` | GET | [src/app/api/service-portal/session/route.ts](../../src/app/api/service-portal/session/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/settings/ai-management` | GET | [src/app/api/settings/ai-management/route.ts](../../src/app/api/settings/ai-management/route.ts) | [settings](flows/settings.md) |
| `/api/settings/inter-notification-recipient` | GET, PUT | [src/app/api/settings/inter-notification-recipient/route.ts](../../src/app/api/settings/inter-notification-recipient/route.ts) | [financial-inbox](flows/financial-inbox.md) |
| `/api/settings/public-bio` | GET, PUT | [src/app/api/settings/public-bio/route.ts](../../src/app/api/settings/public-bio/route.ts) | [settings](flows/settings.md) |
| `/api/settings/public-bio/media` | POST | [src/app/api/settings/public-bio/media/route.ts](../../src/app/api/settings/public-bio/media/route.ts) | [settings](flows/settings.md) |
| `/api/settings/public-bio/media/[id]` | GET | [src/app/api/settings/public-bio/media/[id]/route.ts](../../src/app/api/settings/public-bio/media/%5Bid%5D/route.ts) | [settings](flows/settings.md) |
| `/api/signage/app/downloads` | POST | [src/app/api/signage/app/downloads/route.ts](../../src/app/api/signage/app/downloads/route.ts) | [signage](flows/signage.md) |
| `/api/signage/asset/[...assetPath]` | GET | [src/app/api/signage/asset/[...assetPath]/route.ts](../../src/app/api/signage/asset/%5B...assetPath%5D/route.ts) | [signage](flows/signage.md) |
| `/api/signage/heartbeat` | GET, POST | [src/app/api/signage/heartbeat/route.ts](../../src/app/api/signage/heartbeat/route.ts) | [signage](flows/signage.md) |
| `/api/signage/media` | GET, POST | [src/app/api/signage/media/route.ts](../../src/app/api/signage/media/route.ts) | [signage](flows/signage.md) |
| `/api/signage/media/[mediaId]` | PATCH, DELETE | [src/app/api/signage/media/[mediaId]/route.ts](../../src/app/api/signage/media/%5BmediaId%5D/route.ts) | [signage](flows/signage.md) |
| `/api/signage/media/folders` | POST | [src/app/api/signage/media/folders/route.ts](../../src/app/api/signage/media/folders/route.ts) | [signage](flows/signage.md) |
| `/api/signage/media/folders/[folderId]` | PATCH, DELETE | [src/app/api/signage/media/folders/[folderId]/route.ts](../../src/app/api/signage/media/folders/%5BfolderId%5D/route.ts) | [signage](flows/signage.md) |
| `/api/signage/media/import` | POST | [src/app/api/signage/media/import/route.ts](../../src/app/api/signage/media/import/route.ts) | [signage](flows/signage.md) |
| `/api/signage/mobile` | GET | [src/app/api/signage/mobile/route.ts](../../src/app/api/signage/mobile/route.ts) | [signage](flows/signage.md) |
| `/api/signage/mobile/screens` | POST | [src/app/api/signage/mobile/screens/route.ts](../../src/app/api/signage/mobile/screens/route.ts) | [signage](flows/signage.md) |
| `/api/signage/pair` | POST | [src/app/api/signage/pair/route.ts](../../src/app/api/signage/pair/route.ts) | [signage](flows/signage.md) |
| `/api/signage/pair/qr` | GET | [src/app/api/signage/pair/qr/route.ts](../../src/app/api/signage/pair/qr/route.ts) | [signage](flows/signage.md) |
| `/api/signage/public/[kioskId]` | GET | [src/app/api/signage/public/[kioskId]/route.ts](../../src/app/api/signage/public/%5BkioskId%5D/route.ts) | [signage](flows/signage.md) |
| `/api/signage/publish` | POST | [src/app/api/signage/publish/route.ts](../../src/app/api/signage/publish/route.ts) | [signage](flows/signage.md) |
| `/api/signage/screens` | GET, POST | [src/app/api/signage/screens/route.ts](../../src/app/api/signage/screens/route.ts) | [signage](flows/signage.md) |
| `/api/signage/screens/[screenId]` | PATCH, DELETE | [src/app/api/signage/screens/[screenId]/route.ts](../../src/app/api/signage/screens/%5BscreenId%5D/route.ts) | [signage](flows/signage.md) |
| `/api/signage/slides` | GET, POST | [src/app/api/signage/slides/route.ts](../../src/app/api/signage/slides/route.ts) | [signage](flows/signage.md) |
| `/api/signage/slides/[slideId]` | PUT, DELETE | [src/app/api/signage/slides/[slideId]/route.ts](../../src/app/api/signage/slides/%5BslideId%5D/route.ts) | [signage](flows/signage.md) |
| `/api/signage/upload` | POST | [src/app/api/signage/upload/route.ts](../../src/app/api/signage/upload/route.ts) | [signage](flows/signage.md) |
| `/api/stock/count-sessions` | GET | [src/app/api/stock/count-sessions/route.ts](../../src/app/api/stock/count-sessions/route.ts) | [stock-count](flows/stock-count.md) |
| `/api/stock/item-requests` | GET, POST | [src/app/api/stock/item-requests/route.ts](../../src/app/api/stock/item-requests/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/item-requests/[requestId]` | PATCH, DELETE | [src/app/api/stock/item-requests/[requestId]/route.ts](../../src/app/api/stock/item-requests/%5BrequestId%5D/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/mobile-count` | GET | [src/app/api/stock/mobile-count/route.ts](../../src/app/api/stock/mobile-count/route.ts) | [stock-count](flows/stock-count.md) |
| `/api/stock/mobile-count/cancel` | POST | [src/app/api/stock/mobile-count/cancel/route.ts](../../src/app/api/stock/mobile-count/cancel/route.ts) | [stock-count](flows/stock-count.md) |
| `/api/stock/mobile-count/photo` | GET | [src/app/api/stock/mobile-count/photo/route.ts](../../src/app/api/stock/mobile-count/photo/route.ts) | [stock-count](flows/stock-count.md) |
| `/api/stock/mobile-count/save` | POST | [src/app/api/stock/mobile-count/save/route.ts](../../src/app/api/stock/mobile-count/save/route.ts) | [stock-count](flows/stock-count.md) |
| `/api/stock/mobile-count/start` | POST | [src/app/api/stock/mobile-count/start/route.ts](../../src/app/api/stock/mobile-count/start/route.ts) | [stock-count](flows/stock-count.md) |
| `/api/stock/mobile-reposition` | GET | [src/app/api/stock/mobile-reposition/route.ts](../../src/app/api/stock/mobile-reposition/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/mobile-reposition/photo` | GET | [src/app/api/stock/mobile-reposition/photo/route.ts](../../src/app/api/stock/mobile-reposition/photo/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/mobile-reposition/receive` | POST | [src/app/api/stock/mobile-reposition/receive/route.ts](../../src/app/api/stock/mobile-reposition/receive/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/movement-history` | GET | [src/app/api/stock/movement-history/route.ts](../../src/app/api/stock/movement-history/route.ts) | [stock-control](flows/stock-control.md) |
| `/api/stock/replenishment-policy` | GET | [src/app/api/stock/replenishment-policy/route.ts](../../src/app/api/stock/replenishment-policy/route.ts) | [stock-analysis](flows/stock-analysis.md) |
| `/api/stock/reposition-activities` | GET, POST | [src/app/api/stock/reposition-activities/route.ts](../../src/app/api/stock/reposition-activities/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/reposition-activities/[activityId]` | PATCH, DELETE | [src/app/api/stock/reposition-activities/[activityId]/route.ts](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/reposition-activities/[activityId]/finalize` | POST | [src/app/api/stock/reposition-activities/[activityId]/finalize/route.ts](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/finalize/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/reposition-activities/[activityId]/reopen-audit` | POST | [src/app/api/stock/reposition-activities/[activityId]/reopen-audit/route.ts](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/reopen-audit/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/reposition-activities/[activityId]/reopen-dispatch` | POST | [src/app/api/stock/reposition-activities/[activityId]/reopen-dispatch/route.ts](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/reopen-dispatch/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/reposition-activities/[activityId]/revert` | POST | [src/app/api/stock/reposition-activities/[activityId]/revert/route.ts](../../src/app/api/stock/reposition-activities/%5BactivityId%5D/revert/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/reposition-requests` | GET, POST | [src/app/api/stock/reposition-requests/route.ts](../../src/app/api/stock/reposition-requests/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/reposition-requests/[requestId]` | PATCH | [src/app/api/stock/reposition-requests/[requestId]/route.ts](../../src/app/api/stock/reposition-requests/%5BrequestId%5D/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/return-requests` | GET, POST | [src/app/api/stock/return-requests/route.ts](../../src/app/api/stock/return-requests/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/stock/return-requests/[requestId]` | PATCH, DELETE | [src/app/api/stock/return-requests/[requestId]/route.ts](../../src/app/api/stock/return-requests/%5BrequestId%5D/route.ts) | [stock-requests-reposition-returns](flows/stock-requests-reposition-returns.md) |
| `/api/system-notices` | GET | [src/app/api/system-notices/route.ts](../../src/app/api/system-notices/route.ts) | [system-notices](flows/system-notices.md) |
| `/api/tasks` | GET, POST | [src/app/api/tasks/route.ts](../../src/app/api/tasks/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/[taskId]` | PATCH, DELETE | [src/app/api/tasks/[taskId]/route.ts](../../src/app/api/tasks/%5BtaskId%5D/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/[taskId]/status` | PATCH | [src/app/api/tasks/[taskId]/status/route.ts](../../src/app/api/tasks/%5BtaskId%5D/status/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/navigation` | GET | [src/app/api/tasks/navigation/route.ts](../../src/app/api/tasks/navigation/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/projects` | GET, POST | [src/app/api/tasks/projects/route.ts](../../src/app/api/tasks/projects/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/projects/[projectId]` | PATCH, DELETE | [src/app/api/tasks/projects/[projectId]/route.ts](../../src/app/api/tasks/projects/%5BprojectId%5D/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/purchase-receipt-sync` | POST | [src/app/api/tasks/purchase-receipt-sync/route.ts](../../src/app/api/tasks/purchase-receipt-sync/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/statuses` | GET, POST | [src/app/api/tasks/statuses/route.ts](../../src/app/api/tasks/statuses/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/statuses/[statusId]` | PATCH, DELETE | [src/app/api/tasks/statuses/[statusId]/route.ts](../../src/app/api/tasks/statuses/%5BstatusId%5D/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/subprojects` | GET, POST | [src/app/api/tasks/subprojects/route.ts](../../src/app/api/tasks/subprojects/route.ts) | [tasks](flows/tasks.md) |
| `/api/tasks/subprojects/[subprojectId]` | PATCH, DELETE | [src/app/api/tasks/subprojects/[subprojectId]/route.ts](../../src/app/api/tasks/subprojects/%5BsubprojectId%5D/route.ts) | [tasks](flows/tasks.md) |
| `/api/treinamento/quiz/attempts` | POST | [src/app/api/treinamento/quiz/attempts/route.ts](../../src/app/api/treinamento/quiz/attempts/route.ts) | [training-quiz](flows/training-quiz.md) |
| `/api/treinamento/quiz/attempts/[attemptId]/submit` | POST | [src/app/api/treinamento/quiz/attempts/[attemptId]/submit/route.ts](../../src/app/api/treinamento/quiz/attempts/%5BattemptId%5D/submit/route.ts) | [training-quiz](flows/training-quiz.md) |
| `/api/treinamento/quiz/ranking` | GET | [src/app/api/treinamento/quiz/ranking/route.ts](../../src/app/api/treinamento/quiz/ranking/route.ts) | [training-quiz](flows/training-quiz.md) |
| `/api/treinamento/quiz/sessions` | POST | [src/app/api/treinamento/quiz/sessions/route.ts](../../src/app/api/treinamento/quiz/sessions/route.ts) | [training-quiz](flows/training-quiz.md) |
| `/api/uniforms` | GET, PATCH | [src/app/api/uniforms/route.ts](../../src/app/api/uniforms/route.ts) | [uniforms](flows/uniforms.md) |
| `/api/uniforms/deliver` | POST | [src/app/api/uniforms/deliver/route.ts](../../src/app/api/uniforms/deliver/route.ts) | [uniforms](flows/uniforms.md) |
| `/api/uniforms/exchange` | POST | [src/app/api/uniforms/exchange/route.ts](../../src/app/api/uniforms/exchange/route.ts) | [uniforms](flows/uniforms.md) |
| `/api/uniforms/return` | POST | [src/app/api/uniforms/return/route.ts](../../src/app/api/uniforms/return/route.ts) | [uniforms](flows/uniforms.md) |
| `/api/uniforms/terms/[id]` | GET | [src/app/api/uniforms/terms/[id]/route.ts](../../src/app/api/uniforms/terms/%5Bid%5D/route.ts) | [uniforms](flows/uniforms.md) |
| `/api/uploads/operations` | POST | [src/app/api/uploads/operations/route.ts](../../src/app/api/uploads/operations/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/user-notifications` | GET, PATCH | [src/app/api/user-notifications/route.ts](../../src/app/api/user-notifications/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/users` | POST | [src/app/api/users/route.ts](../../src/app/api/users/route.ts) | [people-access](flows/people-access.md) |
| `/api/users/[userId]` | PATCH | [src/app/api/users/[userId]/route.ts](../../src/app/api/users/%5BuserId%5D/route.ts) | [people-access](flows/people-access.md) |
| `/api/users/[userId]/assets` | GET | [src/app/api/users/[userId]/assets/route.ts](../../src/app/api/users/%5BuserId%5D/assets/route.ts) | [assets](flows/assets.md) |
| `/api/users/[userId]/contract-changes` | GET | [src/app/api/users/[userId]/contract-changes/route.ts](../../src/app/api/users/%5BuserId%5D/contract-changes/route.ts) | [people-access](flows/people-access.md) |
| `/api/users/[userId]/corporate-devices` | GET, POST | [src/app/api/users/[userId]/corporate-devices/route.ts](../../src/app/api/users/%5BuserId%5D/corporate-devices/route.ts) | [access-and-privacy](access-and-privacy.md) |
| `/api/webhooks/autentique` | POST | [src/app/api/webhooks/autentique/route.ts](../../src/app/api/webhooks/autentique/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/webhooks/inter/banking` | POST | [src/app/api/webhooks/inter/banking/route.ts](../../src/app/api/webhooks/inter/banking/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/webhooks/inter/cobranca` | POST | [src/app/api/webhooks/inter/cobranca/route.ts](../../src/app/api/webhooks/inter/cobranca/route.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `/api/webhooks/resend` | POST | [src/app/api/webhooks/resend/route.ts](../../src/app/api/webhooks/resend/route.ts) | [dp-payroll](flows/dp-payroll.md) |
| `/api/webhooks/stone/conciliation` | POST, GET | [src/app/api/webhooks/stone/conciliation/route.ts](../../src/app/api/webhooks/stone/conciliation/route.ts) | [runtime-surfaces](runtime-surfaces.md) |

## Cloud Functions exportadas

| Export | Gatilho declarado | Fonte | Guia |
| --- | --- | --- | --- |
| `absenceRetentionDailyReview` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [dp-absences](flows/dp-absences.md) |
| `absenceRetentionExecutionReconciliation` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [dp-absences](flows/dp-absences.md) |
| `absenceRetentionReconciliation` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [dp-absences](flows/dp-absences.md) |
| `absenceTacitApprovalJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [dp-absences](flows/dp-absences.md) |
| `absenceTerminationEffectsResume` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [dp-absences](flows/dp-absences.md) |
| `acquirerFeeAutoRecognition` | `onSchedule` | [functions/src/acquirer-fee-auto-jobs.ts](../../functions/src/acquirer-fee-auto-jobs.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `activateCollaboratorPeriods` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [people-access](flows/people-access.md) |
| `assetMaintenanceDailyMaterialize` | `onSchedule` | [functions/src/asset-maintenance-jobs.ts](../../functions/src/asset-maintenance-jobs.ts) | [assets](flows/assets.md) |
| `automaticAbsenceJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `cashAuditDaily` | `onSchedule` | [functions/src/cash-audit-job.ts](../../functions/src/cash-audit-job.ts) | [cash-audit](flows/cash-audit.md) |
| `cashClosureDailySync` | `onSchedule` | [functions/src/cash-closure-jobs.ts](../../functions/src/cash-closure-jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cashClosureFinalCheck` | `onSchedule` | [functions/src/cash-closure-monitor.ts](../../functions/src/cash-closure-monitor.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cashClosureFinalWatch` | `onSchedule` | [functions/src/cash-closure-monitor.ts](../../functions/src/cash-closure-monitor.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cashClosureSummaryReinforcement` | `onSchedule` | [functions/src/cash-closure-summaries.ts](../../functions/src/cash-closure-summaries.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cashClosureSummaryWritten` | `onDocumentWritten` | [functions/src/cash-closure-summaries.ts](../../functions/src/cash-closure-summaries.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cashClosureSyncRecovery` | `onSchedule` | [functions/src/cash-closure-jobs.ts](../../functions/src/cash-closure-jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cashDepositDailyReconciliation` | `onSchedule` | [functions/src/cash-deposit-reconciliation-job.ts](../../functions/src/cash-deposit-reconciliation-job.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `checkFieldMapConsistency` | `onSchedule` | [functions/src/rh/propagation.ts](../../functions/src/rh/propagation.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `checklistDailyGenerate` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `checklistEscalateTasks` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `checklistMarkOverdue` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cleanupExpiredActionLogs` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `cleanupExpiredEmployeeDocumentBatches` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `createUser` | `onCall` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `dailyAlertsEmail` | `onSchedule` | [functions/src/daily-alerts-email.ts](../../functions/src/daily-alerts-email.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `deleteUser` | `onCall` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `discardLateOnboardingEmployeeDocument` | `onDocumentWritten` | [functions/src/onboarding-document-discard.ts](../../functions/src/onboarding-document-discard.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `discardLateOnboardingObject` | `onObjectFinalized` | [functions/src/onboarding-document-discard.ts](../../functions/src/onboarding-document-discard.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `dpPayrollConversationInactivityJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [dp-payroll](flows/dp-payroll.md) |
| `dpPayrollResponseReminderJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [dp-payroll](flows/dp-payroll.md) |
| `expireQuotations` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `financialBudgetGeneration` | `onSchedule` | [functions/src/financial-budget-jobs.ts](../../functions/src/financial-budget-jobs.ts) | [financial-budgets](flows/financial-budgets.md) |
| `financialInboxMaintenance` | `onSchedule` | [functions/src/financial-inbox-jobs.ts](../../functions/src/financial-inbox-jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `financialInboxPepper` | `onSchedule` | [functions/src/financial-pepper-job.ts](../../functions/src/financial-pepper-job.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `hourlyPdvSync` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `instagramInsightsSnapshotScheduler` | `onSchedule` | [functions/src/instagram-insights-snapshot-job.ts](../../functions/src/instagram-insights-snapshot-job.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `instagramPublishingScheduler` | `onSchedule` | [functions/src/instagram-publishing-job.ts](../../functions/src/instagram-publishing-job.ts) | [instagram-publishing](flows/instagram-publishing.md) |
| `interCobrancaReconciliation` | `onSchedule` | [functions/src/inter-cobranca-jobs.ts](../../functions/src/inter-cobranca-jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `interPaymentReconciliation` | `onSchedule` | [functions/src/inter-payment-jobs.ts](../../functions/src/inter-payment-jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `interStatementSync` | `onSchedule` | [functions/src/inter-statement-jobs.ts](../../functions/src/inter-statement-jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `lgpdScheduledCleanup` | `onSchedule` | [functions/src/rh/termination.ts](../../functions/src/rh/termination.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `manualSyncFromBizneo` | `onCall` | [functions/src/rh/sync.ts](../../functions/src/rh/sync.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `monthlyRevenueClosingEmail` | `onSchedule` | [functions/src/monthly-revenue-closing-email.ts](../../functions/src/monthly-revenue-closing-email.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `onFieldUpdate` | `onCall` | [functions/src/rh/field-update.ts](../../functions/src/rh/field-update.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `onProfileChange` | `onDocumentWritten` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `onReceiptStatusChange` | `onDocumentWritten` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `onResponsibilityUnitChange` | `onDocumentWritten` | [functions/src/index.ts](../../functions/src/index.ts) | [dp-absences](flows/dp-absences.md) |
| `onResponsibilityUnitGroupChange` | `onDocumentWritten` | [functions/src/index.ts](../../functions/src/index.ts) | [dp-absences](flows/dp-absences.md) |
| `onScheduleGoalEligibilityChange` | `onDocumentWritten` | [functions/src/schedule-goals.ts](../../functions/src/schedule-goals.ts) | [goals](flows/goals.md) |
| `onTermination` | `onDocumentWritten` | [functions/src/rh/termination.ts](../../functions/src/rh/termination.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `onUserProfileChange` | `onDocumentWritten` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `onboardingDocumentDiscardRequested` | `onDocumentWritten` | [functions/src/onboarding-document-discard.ts](../../functions/src/onboarding-document-discard.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `operationalFollowUpJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [people-access](flows/people-access.md) |
| `reactivateUser` | `onCall` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `recalculateMinimumStock` | `onSchedule` | [functions/src/stock-min-recalc-schedule.ts](../../functions/src/stock-min-recalc-schedule.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `reconcileGeneratedDocumentRetention` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `reconcilePdvSalesHistory` | `onSchedule` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `repPAvailabilityAlertRelay` | `onMessagePublished` | [functions/src/rep-p-availability.ts](../../functions/src/rep-p-availability.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `repPReceiptRetryJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `retryOnboardingDocumentDiscard` | `onSchedule` | [functions/src/onboarding-document-discard.ts](../../functions/src/onboarding-document-discard.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `reviewFieldChangeRequest` | `onCall` | [functions/src/rh/field-update.ts](../../functions/src/rh/field-update.ts) | [dp-configuration](flows/dp-configuration.md) |
| `scheduledDateAlerts` | `onSchedule` | [functions/src/rh/automations.ts](../../functions/src/rh/automations.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `scheduledProfileCompletion` | `onSchedule` | [functions/src/rh/automations.ts](../../functions/src/rh/automations.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `stonePixDailyRequest` | `onSchedule` | [functions/src/stone-pix-job.ts](../../functions/src/stone-pix-job.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `stonePortfolioDailySync` | `onSchedule` | [functions/src/stone-portfolio-job.ts](../../functions/src/stone-portfolio-job.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `stoneSalesReviewScheduler` | `onSchedule` | [functions/src/stone-sales-review-job.ts](../../functions/src/stone-sales-review-job.ts) | [stone-sales-review](flows/stone-sales-review.md) |
| `syncGoalsForRange` | `onCall` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `syncRhAccessCache` | `onDocumentWritten` | [functions/src/rh/sync.ts](../../functions/src/rh/sync.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `systemNoticesDailyMonitor` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [system-notices](flows/system-notices.md) |
| `terminateUser` | `onCall` | [functions/src/index.ts](../../functions/src/index.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `timeClosingOverdueJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `timeReviewDailyJob` | `onSchedule` | [functions/src/system-notice-jobs.ts](../../functions/src/system-notice-jobs.ts) | [dp-time-recording](flows/dp-time-recording.md) |
| `uberExpenseCandidateWritten` | `onDocumentWritten` | [functions/src/uber-sftp/jobs.ts](../../functions/src/uber-sftp/jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `uberSftpDailySync` | `onSchedule` | [functions/src/uber-sftp/jobs.ts](../../functions/src/uber-sftp/jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `uberTransactionCandidateWritten` | `onDocumentWritten` | [functions/src/uber-sftp/jobs.ts](../../functions/src/uber-sftp/jobs.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `vacationWorkflowDailyAlerts` | `onSchedule` | [functions/src/vacation-alerts.ts](../../functions/src/vacation-alerts.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `weeklyMatrixRestockEmail` | `onSchedule` | [functions/src/weekly-matrix-restock-email.ts](../../functions/src/weekly-matrix-restock-email.ts) | [runtime-surfaces](runtime-surfaces.md) |
| `weeklyRevenueGoalsEmail` | `onSchedule` | [functions/src/weekly-revenue-goals-email.ts](../../functions/src/weekly-revenue-goals-email.ts) | [runtime-surfaces](runtime-surfaces.md) |
