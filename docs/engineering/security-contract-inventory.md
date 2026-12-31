# Inventário de contratos de segurança das APIs

Arquivo gerado. O baseline congela dívida estrutural e **não aprova** autenticação, autorização ou comportamento das rotas legadas.

- Arquivos de rota: **677**
- Totalmente contratados: **677**
- Legados congelados: **0**
- Exceções temporárias: **0**
- Violações: **0**

Qualquer arquivo de rota novo ou alterado precisa usar `secureRoute` em todos os métodos exportados ou possuir exceção temporária válida. Uma rota só deixa de ser legada quando seus métodos são efetivamente contratados.

| Rota | Métodos | Estado | Fonte |
| --- | --- | --- | --- |
| `/api/admin/fix-receipts` | POST ✓ | `CONTRACTED` | [src/app/api/admin/fix-receipts/route.ts](../../src/app/api/admin/fix-receipts/route.ts) |
| `/api/ai/analyze-consumption` | POST ✓ | `CONTRACTED` | [src/app/api/ai/analyze-consumption/route.ts](../../src/app/api/ai/analyze-consumption/route.ts) |
| `/api/ai/analyze-goals` | POST ✓ | `CONTRACTED` | [src/app/api/ai/analyze-goals/route.ts](../../src/app/api/ai/analyze-goals/route.ts) |
| `/api/app/version` | GET ✓ | `CONTRACTED` | [src/app/api/app/version/route.ts](../../src/app/api/app/version/route.ts) |
| `/api/assets` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/assets/route.ts](../../src/app/api/assets/route.ts) |
| `/api/assets/[assetId]` | GET ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/route.ts](../../src/app/api/assets/[assetId]/route.ts) |
| `/api/assets/[assetId]/acquisition` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/acquisition/route.ts](../../src/app/api/assets/[assetId]/acquisition/route.ts) |
| `/api/assets/[assetId]/audits` | POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/audits/route.ts](../../src/app/api/assets/[assetId]/audits/route.ts) |
| `/api/assets/[assetId]/audits/list` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/audits/list/route.ts](../../src/app/api/assets/[assetId]/audits/list/route.ts) |
| `/api/assets/[assetId]/audits/upload` | POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/audits/upload/route.ts](../../src/app/api/assets/[assetId]/audits/upload/route.ts) |
| `/api/assets/[assetId]/custody-transfers` | POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/custody-transfers/route.ts](../../src/app/api/assets/[assetId]/custody-transfers/route.ts) |
| `/api/assets/[assetId]/custody-transfers/[transferId]/term` | POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/custody-transfers/[transferId]/term/route.ts](../../src/app/api/assets/[assetId]/custody-transfers/[transferId]/term/route.ts) |
| `/api/assets/[assetId]/custody-transfers/[transferId]/term/file` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/custody-transfers/[transferId]/term/file/route.ts](../../src/app/api/assets/[assetId]/custody-transfers/[transferId]/term/file/route.ts) |
| `/api/assets/[assetId]/custody-transfers/list` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/custody-transfers/list/route.ts](../../src/app/api/assets/[assetId]/custody-transfers/list/route.ts) |
| `/api/assets/[assetId]/history` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/history/route.ts](../../src/app/api/assets/[assetId]/history/route.ts) |
| `/api/assets/[assetId]/history/corrections` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/history/corrections/route.ts](../../src/app/api/assets/[assetId]/history/corrections/route.ts) |
| `/api/assets/[assetId]/inbox-invoices/[messageId]/[fileId]` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/inbox-invoices/[messageId]/[fileId]/route.ts](../../src/app/api/assets/[assetId]/inbox-invoices/[messageId]/[fileId]/route.ts) |
| `/api/assets/[assetId]/maintenance-occurrences` | POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/maintenance-occurrences/route.ts](../../src/app/api/assets/[assetId]/maintenance-occurrences/route.ts) |
| `/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]` | POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/route.ts](../../src/app/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/route.ts) |
| `/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/order` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/order/route.ts](../../src/app/api/assets/[assetId]/maintenance-occurrences/[occurrenceId]/order/route.ts) |
| `/api/assets/[assetId]/maintenance-occurrences/list` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/maintenance-occurrences/list/route.ts](../../src/app/api/assets/[assetId]/maintenance-occurrences/list/route.ts) |
| `/api/assets/[assetId]/maintenance-plans` | POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/maintenance-plans/route.ts](../../src/app/api/assets/[assetId]/maintenance-plans/route.ts) |
| `/api/assets/[assetId]/maintenance-plans/list` | GET ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/maintenance-plans/list/route.ts](../../src/app/api/assets/[assetId]/maintenance-plans/list/route.ts) |
| `/api/assets/[assetId]/movements` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/assets/[assetId]/movements/route.ts](../../src/app/api/assets/[assetId]/movements/route.ts) |
| `/api/assets/barcode-labels` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/assets/barcode-labels/route.ts](../../src/app/api/assets/barcode-labels/route.ts) |
| `/api/assets/categories` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/assets/categories/route.ts](../../src/app/api/assets/categories/route.ts) |
| `/api/assets/lookup` | GET ✓ | `CONTRACTED` | [src/app/api/assets/lookup/route.ts](../../src/app/api/assets/lookup/route.ts) |
| `/api/assets/upload` | POST ✓ | `CONTRACTED` | [src/app/api/assets/upload/route.ts](../../src/app/api/assets/upload/route.ts) |
| `/api/audit/log` | POST ✓ | `CONTRACTED` | [src/app/api/audit/log/route.ts](../../src/app/api/audit/log/route.ts) |
| `/api/audit/logs` | GET ✓ | `CONTRACTED` | [src/app/api/audit/logs/route.ts](../../src/app/api/audit/logs/route.ts) |
| `/api/auth/cli-read` | DELETE ✓, POST ✓ | `CONTRACTED` | [src/app/api/auth/cli-read/route.ts](../../src/app/api/auth/cli-read/route.ts) |
| `/api/auth/first-access/[token]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/auth/first-access/[token]/route.ts](../../src/app/api/auth/first-access/[token]/route.ts) |
| `/api/auth/forgot-password` | POST ✓ | `CONTRACTED` | [src/app/api/auth/forgot-password/route.ts](../../src/app/api/auth/forgot-password/route.ts) |
| `/api/auth/last-login` | POST ✓ | `CONTRACTED` | [src/app/api/auth/last-login/route.ts](../../src/app/api/auth/last-login/route.ts) |
| `/api/auth/password-changed` | POST ✓ | `CONTRACTED` | [src/app/api/auth/password-changed/route.ts](../../src/app/api/auth/password-changed/route.ts) |
| `/api/auth/pdv-password` | POST ✓ | `CONTRACTED` | [src/app/api/auth/pdv-password/route.ts](../../src/app/api/auth/pdv-password/route.ts) |
| `/api/auth/view-as` | DELETE ✓, GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/auth/view-as/route.ts](../../src/app/api/auth/view-as/route.ts) |
| `/api/catalogo` | GET ✓ | `CONTRACTED` | [src/app/api/catalogo/route.ts](../../src/app/api/catalogo/route.ts) |
| `/api/client/bootstrap` | GET ✓ | `CONTRACTED` | [src/app/api/client/bootstrap/route.ts](../../src/app/api/client/bootstrap/route.ts) |
| `/api/collaborator/absence-requests` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/collaborator/absence-requests/route.ts](../../src/app/api/collaborator/absence-requests/route.ts) |
| `/api/collaborator/absence-requests/[requestId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/collaborator/absence-requests/[requestId]/route.ts](../../src/app/api/collaborator/absence-requests/[requestId]/route.ts) |
| `/api/collaborator/absence-requests/[requestId]/attachments/[fileId]` | DELETE ✓, GET ✓ | `CONTRACTED` | [src/app/api/collaborator/absence-requests/[requestId]/attachments/[fileId]/route.ts](../../src/app/api/collaborator/absence-requests/[requestId]/attachments/[fileId]/route.ts) |
| `/api/collaborator/absence-requests/[requestId]/notifications/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/collaborator/absence-requests/[requestId]/notifications/reconcile/route.ts](../../src/app/api/collaborator/absence-requests/[requestId]/notifications/reconcile/route.ts) |
| `/api/collaborator/absence-requests/options` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/absence-requests/options/route.ts](../../src/app/api/collaborator/absence-requests/options/route.ts) |
| `/api/collaborator/absence-requests/preparations` | POST ✓ | `CONTRACTED` | [src/app/api/collaborator/absence-requests/preparations/route.ts](../../src/app/api/collaborator/absence-requests/preparations/route.ts) |
| `/api/collaborator/absence-requests/preview` | POST ✓ | `CONTRACTED` | [src/app/api/collaborator/absence-requests/preview/route.ts](../../src/app/api/collaborator/absence-requests/preview/route.ts) |
| `/api/collaborator/dashboard` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/dashboard/route.ts](../../src/app/api/collaborator/dashboard/route.ts) |
| `/api/collaborator/documents` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/documents/route.ts](../../src/app/api/collaborator/documents/route.ts) |
| `/api/collaborator/documents/access` | POST ✓ | `CONTRACTED` | [src/app/api/collaborator/documents/access/route.ts](../../src/app/api/collaborator/documents/access/route.ts) |
| `/api/collaborator/payroll/conversations` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/collaborator/payroll/conversations/route.ts](../../src/app/api/collaborator/payroll/conversations/route.ts) |
| `/api/collaborator/payroll/payments` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/payroll/payments/route.ts](../../src/app/api/collaborator/payroll/payments/route.ts) |
| `/api/collaborator/payroll/previews` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/payroll/previews/route.ts](../../src/app/api/collaborator/payroll/previews/route.ts) |
| `/api/collaborator/payroll/signature` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/collaborator/payroll/signature/route.ts](../../src/app/api/collaborator/payroll/signature/route.ts) |
| `/api/collaborator/requests` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/collaborator/requests/route.ts](../../src/app/api/collaborator/requests/route.ts) |
| `/api/collaborator/requests/[requestId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/collaborator/requests/[requestId]/route.ts](../../src/app/api/collaborator/requests/[requestId]/route.ts) |
| `/api/collaborator/requests/[requestId]/document` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/requests/[requestId]/document/route.ts](../../src/app/api/collaborator/requests/[requestId]/document/route.ts) |
| `/api/collaborator/requests/[requestId]/signature` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/collaborator/requests/[requestId]/signature/route.ts](../../src/app/api/collaborator/requests/[requestId]/signature/route.ts) |
| `/api/collaborator/requests/shift-swaps` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/collaborator/requests/shift-swaps/route.ts](../../src/app/api/collaborator/requests/shift-swaps/route.ts) |
| `/api/collaborator/requests/shift-swaps/[requestId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/collaborator/requests/shift-swaps/[requestId]/route.ts](../../src/app/api/collaborator/requests/shift-swaps/[requestId]/route.ts) |
| `/api/collaborator/requests/shift-swaps/options` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/requests/shift-swaps/options/route.ts](../../src/app/api/collaborator/requests/shift-swaps/options/route.ts) |
| `/api/collaborator/schedule` | GET ✓ | `CONTRACTED` | [src/app/api/collaborator/schedule/route.ts](../../src/app/api/collaborator/schedule/route.ts) |
| `/api/companies` | POST ✓ | `CONTRACTED` | [src/app/api/companies/route.ts](../../src/app/api/companies/route.ts) |
| `/api/companies/[id]` | PUT ✓ | `CONTRACTED` | [src/app/api/companies/[id]/route.ts](../../src/app/api/companies/[id]/route.ts) |
| `/api/companies/[id]/consultation-history` | GET ✓ | `CONTRACTED` | [src/app/api/companies/[id]/consultation-history/route.ts](../../src/app/api/companies/[id]/consultation-history/route.ts) |
| `/api/companies/cnpj/[cnpj]` | GET ✓ | `CONTRACTED` | [src/app/api/companies/cnpj/[cnpj]/route.ts](../../src/app/api/companies/cnpj/[cnpj]/route.ts) |
| `/api/companies/cnpj/[cnpj]/refresh` | POST ✓ | `CONTRACTED` | [src/app/api/companies/cnpj/[cnpj]/refresh/route.ts](../../src/app/api/companies/cnpj/[cnpj]/refresh/route.ts) |
| `/api/companies/document-signatories` | GET ✓ | `CONTRACTED` | [src/app/api/companies/document-signatories/route.ts](../../src/app/api/companies/document-signatories/route.ts) |
| `/api/dashboard/layouts` | DELETE ✓, GET ✓, PATCH ✓, PUT ✓ | `CONTRACTED` | [src/app/api/dashboard/layouts/route.ts](../../src/app/api/dashboard/layouts/route.ts) |
| `/api/dev/transport-voucher-templates/[kind]` | GET ✓ | `CONTRACTED` | [src/app/api/dev/transport-voucher-templates/[kind]/route.ts](../../src/app/api/dev/transport-voucher-templates/[kind]/route.ts) |
| `/api/documents/archive/generated` | GET ✓ | `CONTRACTED` | [src/app/api/documents/archive/generated/route.ts](../../src/app/api/documents/archive/generated/route.ts) |
| `/api/documents/archive/sources/[source]` | GET ✓ | `CONTRACTED` | [src/app/api/documents/archive/sources/[source]/route.ts](../../src/app/api/documents/archive/sources/[source]/route.ts) |
| `/api/documents/archive/sources/[source]/file` | GET ✓ | `CONTRACTED` | [src/app/api/documents/archive/sources/[source]/file/route.ts](../../src/app/api/documents/archive/sources/[source]/file/route.ts) |
| `/api/documents/collective-agreements` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/collective-agreements/route.ts](../../src/app/api/documents/collective-agreements/route.ts) |
| `/api/documents/collective-agreements/[id]` | PATCH ✓ | `CONTRACTED` | [src/app/api/documents/collective-agreements/[id]/route.ts](../../src/app/api/documents/collective-agreements/[id]/route.ts) |
| `/api/documents/company` | DELETE ✓, GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/company/route.ts](../../src/app/api/documents/company/route.ts) |
| `/api/documents/company/access` | POST ✓ | `CONTRACTED` | [src/app/api/documents/company/access/route.ts](../../src/app/api/documents/company/access/route.ts) |
| `/api/documents/company/analyze` | POST ✓ | `CONTRACTED` | [src/app/api/documents/company/analyze/route.ts](../../src/app/api/documents/company/analyze/route.ts) |
| `/api/documents/company/folder` | POST ✓ | `CONTRACTED` | [src/app/api/documents/company/folder/route.ts](../../src/app/api/documents/company/folder/route.ts) |
| `/api/documents/company/intake` | PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/company/intake/route.ts](../../src/app/api/documents/company/intake/route.ts) |
| `/api/documents/company/units` | GET ✓ | `CONTRACTED` | [src/app/api/documents/company/units/route.ts](../../src/app/api/documents/company/units/route.ts) |
| `/api/documents/editor` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/route.ts](../../src/app/api/documents/editor/route.ts) |
| `/api/documents/editor/[id]` | GET ✓ | `CONTRACTED` | [src/app/api/documents/editor/[id]/route.ts](../../src/app/api/documents/editor/[id]/route.ts) |
| `/api/documents/editor/[id]/content` | PUT ✓ | `CONTRACTED` | [src/app/api/documents/editor/[id]/content/route.ts](../../src/app/api/documents/editor/[id]/content/route.ts) |
| `/api/documents/editor/[id]/file` | GET ✓ | `CONTRACTED` | [src/app/api/documents/editor/[id]/file/route.ts](../../src/app/api/documents/editor/[id]/file/route.ts) |
| `/api/documents/editor/[id]/finalize` | POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/[id]/finalize/route.ts](../../src/app/api/documents/editor/[id]/finalize/route.ts) |
| `/api/documents/editor/[id]/preview` | POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/[id]/preview/route.ts](../../src/app/api/documents/editor/[id]/preview/route.ts) |
| `/api/documents/editor/templates` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/templates/route.ts](../../src/app/api/documents/editor/templates/route.ts) |
| `/api/documents/editor/templates/[tid]` | GET ✓ | `CONTRACTED` | [src/app/api/documents/editor/templates/[tid]/route.ts](../../src/app/api/documents/editor/templates/[tid]/route.ts) |
| `/api/documents/editor/templates/[tid]/archive` | POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/templates/[tid]/archive/route.ts](../../src/app/api/documents/editor/templates/[tid]/archive/route.ts) |
| `/api/documents/editor/templates/[tid]/content` | PUT ✓ | `CONTRACTED` | [src/app/api/documents/editor/templates/[tid]/content/route.ts](../../src/app/api/documents/editor/templates/[tid]/content/route.ts) |
| `/api/documents/editor/templates/[tid]/preview` | POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/templates/[tid]/preview/route.ts](../../src/app/api/documents/editor/templates/[tid]/preview/route.ts) |
| `/api/documents/editor/templates/[tid]/publish` | POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/templates/[tid]/publish/route.ts](../../src/app/api/documents/editor/templates/[tid]/publish/route.ts) |
| `/api/documents/editor/templates/[tid]/use` | POST ✓ | `CONTRACTED` | [src/app/api/documents/editor/templates/[tid]/use/route.ts](../../src/app/api/documents/editor/templates/[tid]/use/route.ts) |
| `/api/documents/generate` | POST ✓ | `CONTRACTED` | [src/app/api/documents/generate/route.ts](../../src/app/api/documents/generate/route.ts) |
| `/api/documents/generated` | GET ✓ | `CONTRACTED` | [src/app/api/documents/generated/route.ts](../../src/app/api/documents/generated/route.ts) |
| `/api/documents/generated/[id]` | DELETE ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/generated/[id]/route.ts](../../src/app/api/documents/generated/[id]/route.ts) |
| `/api/documents/generated/[id]/audit` | GET ✓ | `CONTRACTED` | [src/app/api/documents/generated/[id]/audit/route.ts](../../src/app/api/documents/generated/[id]/audit/route.ts) |
| `/api/documents/generated/[id]/file` | GET ✓ | `CONTRACTED` | [src/app/api/documents/generated/[id]/file/route.ts](../../src/app/api/documents/generated/[id]/file/route.ts) |
| `/api/documents/generated/[id]/payment` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/generated/[id]/payment/route.ts](../../src/app/api/documents/generated/[id]/payment/route.ts) |
| `/api/documents/generated/[id]/signature` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/generated/[id]/signature/route.ts](../../src/app/api/documents/generated/[id]/signature/route.ts) |
| `/api/documents/generator/parties` | GET ✓ | `CONTRACTED` | [src/app/api/documents/generator/parties/route.ts](../../src/app/api/documents/generator/parties/route.ts) |
| `/api/documents/generator/templates` | GET ✓ | `CONTRACTED` | [src/app/api/documents/generator/templates/route.ts](../../src/app/api/documents/generator/templates/route.ts) |
| `/api/documents/history` | GET ✓ | `CONTRACTED` | [src/app/api/documents/history/route.ts](../../src/app/api/documents/history/route.ts) |
| `/api/documents/templates` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/templates/route.ts](../../src/app/api/documents/templates/route.ts) |
| `/api/documents/templates/[id]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/route.ts](../../src/app/api/documents/templates/[id]/route.ts) |
| `/api/documents/templates/[id]/ai-plan` | GET ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/ai-plan/route.ts](../../src/app/api/documents/templates/[id]/ai-plan/route.ts) |
| `/api/documents/templates/[id]/editable-version` | POST ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/editable-version/route.ts](../../src/app/api/documents/templates/[id]/editable-version/route.ts) |
| `/api/documents/templates/[id]/editor` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/editor/route.ts](../../src/app/api/documents/templates/[id]/editor/route.ts) |
| `/api/documents/templates/[id]/file` | POST ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/file/route.ts](../../src/app/api/documents/templates/[id]/file/route.ts) |
| `/api/documents/templates/[id]/integrity` | POST ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/integrity/route.ts](../../src/app/api/documents/templates/[id]/integrity/route.ts) |
| `/api/documents/templates/[id]/preview` | GET ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/preview/route.ts](../../src/app/api/documents/templates/[id]/preview/route.ts) |
| `/api/documents/templates/[id]/source` | GET ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/source/route.ts](../../src/app/api/documents/templates/[id]/source/route.ts) |
| `/api/documents/templates/[id]/text` | GET ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/text/route.ts](../../src/app/api/documents/templates/[id]/text/route.ts) |
| `/api/documents/templates/[id]/workflow` | PATCH ✓ | `CONTRACTED` | [src/app/api/documents/templates/[id]/workflow/route.ts](../../src/app/api/documents/templates/[id]/workflow/route.ts) |
| `/api/documents/work-items` | GET ✓ | `CONTRACTED` | [src/app/api/documents/work-items/route.ts](../../src/app/api/documents/work-items/route.ts) |
| `/api/dp/absence-availability/[requestId]/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/dp/absence-availability/[requestId]/reconcile/route.ts](../../src/app/api/dp/absence-availability/[requestId]/reconcile/route.ts) |
| `/api/dp/absence-coverage/[requestId]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/absence-coverage/[requestId]/route.ts](../../src/app/api/dp/absence-coverage/[requestId]/route.ts) |
| `/api/dp/absence-coverage/[requestId]/candidates` | GET ✓ | `CONTRACTED` | [src/app/api/dp/absence-coverage/[requestId]/candidates/route.ts](../../src/app/api/dp/absence-coverage/[requestId]/candidates/route.ts) |
| `/api/dp/absence-operational/[requestId]/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/dp/absence-operational/[requestId]/reconcile/route.ts](../../src/app/api/dp/absence-operational/[requestId]/reconcile/route.ts) |
| `/api/dp/absence-retention` | GET ✓ | `CONTRACTED` | [src/app/api/dp/absence-retention/route.ts](../../src/app/api/dp/absence-retention/route.ts) |
| `/api/dp/absence-retention/[caseId]/decision` | POST ✓ | `CONTRACTED` | [src/app/api/dp/absence-retention/[caseId]/decision/route.ts](../../src/app/api/dp/absence-retention/[caseId]/decision/route.ts) |
| `/api/dp/absence-retention/[caseId]/execute` | POST ✓ | `CONTRACTED` | [src/app/api/dp/absence-retention/[caseId]/execute/route.ts](../../src/app/api/dp/absence-retention/[caseId]/execute/route.ts) |
| `/api/dp/bootstrap` | GET ✓ | `CONTRACTED` | [src/app/api/dp/bootstrap/route.ts](../../src/app/api/dp/bootstrap/route.ts) |
| `/api/dp/collaborators/[userId]/employment-reference` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/dp/collaborators/[userId]/employment-reference/route.ts](../../src/app/api/dp/collaborators/[userId]/employment-reference/route.ts) |
| `/api/dp/diarists` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/diarists/route.ts](../../src/app/api/dp/diarists/route.ts) |
| `/api/dp/mobile-schedule` | GET ✓ | `CONTRACTED` | [src/app/api/dp/mobile-schedule/route.ts](../../src/app/api/dp/mobile-schedule/route.ts) |
| `/api/dp/natasha/availability` | GET ✓ | `CONTRACTED` | [src/app/api/dp/natasha/availability/route.ts](../../src/app/api/dp/natasha/availability/route.ts) |
| `/api/dp/natasha/journeys` | GET ✓ | `CONTRACTED` | [src/app/api/dp/natasha/journeys/route.ts](../../src/app/api/dp/natasha/journeys/route.ts) |
| `/api/dp/natasha/shift-definitions` | GET ✓ | `CONTRACTED` | [src/app/api/dp/natasha/shift-definitions/route.ts](../../src/app/api/dp/natasha/shift-definitions/route.ts) |
| `/api/dp/natasha/team` | GET ✓ | `CONTRACTED` | [src/app/api/dp/natasha/team/route.ts](../../src/app/api/dp/natasha/team/route.ts) |
| `/api/dp/payroll-contacts` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/dp/payroll-contacts/route.ts](../../src/app/api/dp/payroll-contacts/route.ts) |
| `/api/dp/payroll-contacts/options` | GET ✓ | `CONTRACTED` | [src/app/api/dp/payroll-contacts/options/route.ts](../../src/app/api/dp/payroll-contacts/options/route.ts) |
| `/api/dp/payroll-cycles` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/route.ts](../../src/app/api/dp/payroll-cycles/route.ts) |
| `/api/dp/payroll-cycles/context` | GET ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/context/route.ts](../../src/app/api/dp/payroll-cycles/context/route.ts) |
| `/api/dp/payroll-cycles/conversations` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/conversations/route.ts](../../src/app/api/dp/payroll-cycles/conversations/route.ts) |
| `/api/dp/payroll-cycles/corrections` | POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/corrections/route.ts](../../src/app/api/dp/payroll-cycles/corrections/route.ts) |
| `/api/dp/payroll-cycles/finance` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/finance/route.ts](../../src/app/api/dp/payroll-cycles/finance/route.ts) |
| `/api/dp/payroll-cycles/finance/release` | POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/finance/release/route.ts](../../src/app/api/dp/payroll-cycles/finance/release/route.ts) |
| `/api/dp/payroll-cycles/portal` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/portal/route.ts](../../src/app/api/dp/payroll-cycles/portal/route.ts) |
| `/api/dp/payroll-cycles/previews` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/previews/route.ts](../../src/app/api/dp/payroll-cycles/previews/route.ts) |
| `/api/dp/payroll-cycles/receipt-request` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/receipt-request/route.ts](../../src/app/api/dp/payroll-cycles/receipt-request/route.ts) |
| `/api/dp/payroll-cycles/receipts` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/receipts/route.ts](../../src/app/api/dp/payroll-cycles/receipts/route.ts) |
| `/api/dp/payroll-cycles/receipts/corrections` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/receipts/corrections/route.ts](../../src/app/api/dp/payroll-cycles/receipts/corrections/route.ts) |
| `/api/dp/payroll-cycles/rubrics` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/rubrics/route.ts](../../src/app/api/dp/payroll-cycles/rubrics/route.ts) |
| `/api/dp/payroll-cycles/send` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/send/route.ts](../../src/app/api/dp/payroll-cycles/send/route.ts) |
| `/api/dp/payroll-cycles/statement` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/statement/route.ts](../../src/app/api/dp/payroll-cycles/statement/route.ts) |
| `/api/dp/payroll-cycles/statement/analysis` | GET ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/statement/analysis/route.ts](../../src/app/api/dp/payroll-cycles/statement/analysis/route.ts) |
| `/api/dp/payroll-cycles/statement/candidates` | GET ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/statement/candidates/route.ts](../../src/app/api/dp/payroll-cycles/statement/candidates/route.ts) |
| `/api/dp/payroll-cycles/statement/sources` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/payroll-cycles/statement/sources/route.ts](../../src/app/api/dp/payroll-cycles/statement/sources/route.ts) |
| `/api/dp/responsibility-coverages` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/dp/responsibility-coverages/route.ts](../../src/app/api/dp/responsibility-coverages/route.ts) |
| `/api/dp/responsibility-coverages/candidates` | GET ✓ | `CONTRACTED` | [src/app/api/dp/responsibility-coverages/candidates/route.ts](../../src/app/api/dp/responsibility-coverages/candidates/route.ts) |
| `/api/dp/responsibility-tasks` | GET ✓ | `CONTRACTED` | [src/app/api/dp/responsibility-tasks/route.ts](../../src/app/api/dp/responsibility-tasks/route.ts) |
| `/api/dp/responsibility-tasks/[taskId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/dp/responsibility-tasks/[taskId]/route.ts](../../src/app/api/dp/responsibility-tasks/[taskId]/route.ts) |
| `/api/dp/schedules/[scheduleId]` | DELETE ✓, GET ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/route.ts](../../src/app/api/dp/schedules/[scheduleId]/route.ts) |
| `/api/dp/schedules/[scheduleId]/absences` | GET ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/absences/route.ts](../../src/app/api/dp/schedules/[scheduleId]/absences/route.ts) |
| `/api/dp/schedules/[scheduleId]/coverage-demands/[date]` | PATCH ✓, PUT ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/coverage-demands/[date]/route.ts](../../src/app/api/dp/schedules/[scheduleId]/coverage-demands/[date]/route.ts) |
| `/api/dp/schedules/[scheduleId]/day-offs` | DELETE ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/day-offs/route.ts](../../src/app/api/dp/schedules/[scheduleId]/day-offs/route.ts) |
| `/api/dp/schedules/[scheduleId]/day-offs/local` | DELETE ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/day-offs/local/route.ts](../../src/app/api/dp/schedules/[scheduleId]/day-offs/local/route.ts) |
| `/api/dp/schedules/[scheduleId]/diarist-coverages` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/diarist-coverages/route.ts](../../src/app/api/dp/schedules/[scheduleId]/diarist-coverages/route.ts) |
| `/api/dp/schedules/[scheduleId]/draft-shifts` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/draft-shifts/route.ts](../../src/app/api/dp/schedules/[scheduleId]/draft-shifts/route.ts) |
| `/api/dp/schedules/[scheduleId]/draft-shifts/day-off` | PATCH ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/draft-shifts/day-off/route.ts](../../src/app/api/dp/schedules/[scheduleId]/draft-shifts/day-off/route.ts) |
| `/api/dp/schedules/[scheduleId]/external-candidates` | GET ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/external-candidates/route.ts](../../src/app/api/dp/schedules/[scheduleId]/external-candidates/route.ts) |
| `/api/dp/schedules/[scheduleId]/journey-validation` | GET ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/journey-validation/route.ts](../../src/app/api/dp/schedules/[scheduleId]/journey-validation/route.ts) |
| `/api/dp/schedules/[scheduleId]/publish` | POST ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/publish/route.ts](../../src/app/api/dp/schedules/[scheduleId]/publish/route.ts) |
| `/api/dp/schedules/[scheduleId]/shifts` | GET ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/shifts/route.ts](../../src/app/api/dp/schedules/[scheduleId]/shifts/route.ts) |
| `/api/dp/schedules/[scheduleId]/shifts/[shiftId]` | DELETE ✓, PATCH ✓, PUT ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/shifts/[shiftId]/route.ts](../../src/app/api/dp/schedules/[scheduleId]/shifts/[shiftId]/route.ts) |
| `/api/dp/schedules/[scheduleId]/shifts/bulk` | POST ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/shifts/bulk/route.ts](../../src/app/api/dp/schedules/[scheduleId]/shifts/bulk/route.ts) |
| `/api/dp/schedules/[scheduleId]/vacations` | GET ✓ | `CONTRACTED` | [src/app/api/dp/schedules/[scheduleId]/vacations/route.ts](../../src/app/api/dp/schedules/[scheduleId]/vacations/route.ts) |
| `/api/dp/schedules/manual-journey` | POST ✓ | `CONTRACTED` | [src/app/api/dp/schedules/manual-journey/route.ts](../../src/app/api/dp/schedules/manual-journey/route.ts) |
| `/api/dp/service-providers` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/service-providers/route.ts](../../src/app/api/dp/service-providers/route.ts) |
| `/api/dp/service-providers/closures` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/service-providers/closures/route.ts](../../src/app/api/dp/service-providers/closures/route.ts) |
| `/api/dp/shift-swaps` | GET ✓ | `CONTRACTED` | [src/app/api/dp/shift-swaps/route.ts](../../src/app/api/dp/shift-swaps/route.ts) |
| `/api/dp/time-recording/adjustments` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/adjustments/route.ts](../../src/app/api/dp/time-recording/adjustments/route.ts) |
| `/api/dp/time-recording/adjustments/[adjustmentId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/adjustments/[adjustmentId]/route.ts](../../src/app/api/dp/time-recording/adjustments/[adjustmentId]/route.ts) |
| `/api/dp/time-recording/adjustments/[adjustmentId]/day` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/adjustments/[adjustmentId]/day/route.ts](../../src/app/api/dp/time-recording/adjustments/[adjustmentId]/day/route.ts) |
| `/api/dp/time-recording/adjustments/review` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/adjustments/review/route.ts](../../src/app/api/dp/time-recording/adjustments/review/route.ts) |
| `/api/dp/time-recording/aej` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/aej/route.ts](../../src/app/api/dp/time-recording/aej/route.ts) |
| `/api/dp/time-recording/afd` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/afd/route.ts](../../src/app/api/dp/time-recording/afd/route.ts) |
| `/api/dp/time-recording/availability` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/availability/route.ts](../../src/app/api/dp/time-recording/availability/route.ts) |
| `/api/dp/time-recording/closing-packages` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/closing-packages/route.ts](../../src/app/api/dp/time-recording/closing-packages/route.ts) |
| `/api/dp/time-recording/closing-packages/accountant` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/closing-packages/accountant/route.ts](../../src/app/api/dp/time-recording/closing-packages/accountant/route.ts) |
| `/api/dp/time-recording/closing-packages/files` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/closing-packages/files/route.ts](../../src/app/api/dp/time-recording/closing-packages/files/route.ts) |
| `/api/dp/time-recording/closing-progress` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/closing-progress/route.ts](../../src/app/api/dp/time-recording/closing-progress/route.ts) |
| `/api/dp/time-recording/closures` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/closures/route.ts](../../src/app/api/dp/time-recording/closures/route.ts) |
| `/api/dp/time-recording/closures/[competence]` | PATCH ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/closures/[competence]/route.ts](../../src/app/api/dp/time-recording/closures/[competence]/route.ts) |
| `/api/dp/time-recording/day-corrections` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/day-corrections/route.ts](../../src/app/api/dp/time-recording/day-corrections/route.ts) |
| `/api/dp/time-recording/employees/[employeeUid]` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/employees/[employeeUid]/route.ts](../../src/app/api/dp/time-recording/employees/[employeeUid]/route.ts) |
| `/api/dp/time-recording/employees/[employeeUid]/review-requests` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/employees/[employeeUid]/review-requests/route.ts](../../src/app/api/dp/time-recording/employees/[employeeUid]/review-requests/route.ts) |
| `/api/dp/time-recording/fiscal-options` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/fiscal-options/route.ts](../../src/app/api/dp/time-recording/fiscal-options/route.ts) |
| `/api/dp/time-recording/journey-location` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/journey-location/route.ts](../../src/app/api/dp/time-recording/journey-location/route.ts) |
| `/api/dp/time-recording/journey-location/lease` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/journey-location/lease/route.ts](../../src/app/api/dp/time-recording/journey-location/lease/route.ts) |
| `/api/dp/time-recording/location-access` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/location-access/route.ts](../../src/app/api/dp/time-recording/location-access/route.ts) |
| `/api/dp/time-recording/location-policies/[unitId]` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/location-policies/[unitId]/route.ts](../../src/app/api/dp/time-recording/location-policies/[unitId]/route.ts) |
| `/api/dp/time-recording/markings` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/markings/route.ts](../../src/app/api/dp/time-recording/markings/route.ts) |
| `/api/dp/time-recording/markings/[receiptId]/classification` | PATCH ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/markings/[receiptId]/classification/route.ts](../../src/app/api/dp/time-recording/markings/[receiptId]/classification/route.ts) |
| `/api/dp/time-recording/mirrors` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/mirrors/route.ts](../../src/app/api/dp/time-recording/mirrors/route.ts) |
| `/api/dp/time-recording/mirrors/pdf` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/mirrors/pdf/route.ts](../../src/app/api/dp/time-recording/mirrors/pdf/route.ts) |
| `/api/dp/time-recording/month` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/month/route.ts](../../src/app/api/dp/time-recording/month/route.ts) |
| `/api/dp/time-recording/month-view` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/month-view/route.ts](../../src/app/api/dp/time-recording/month-view/route.ts) |
| `/api/dp/time-recording/offline-cycles` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/offline-cycles/route.ts](../../src/app/api/dp/time-recording/offline-cycles/route.ts) |
| `/api/dp/time-recording/offline-permits` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/offline-permits/route.ts](../../src/app/api/dp/time-recording/offline-permits/route.ts) |
| `/api/dp/time-recording/options` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/options/route.ts](../../src/app/api/dp/time-recording/options/route.ts) |
| `/api/dp/time-recording/payroll-finance` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/payroll-finance/route.ts](../../src/app/api/dp/time-recording/payroll-finance/route.ts) |
| `/api/dp/time-recording/payslip-reconciliation` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/payslip-reconciliation/route.ts](../../src/app/api/dp/time-recording/payslip-reconciliation/route.ts) |
| `/api/dp/time-recording/pending-days` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/pending-days/route.ts](../../src/app/api/dp/time-recording/pending-days/route.ts) |
| `/api/dp/time-recording/pending-receipts` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/pending-receipts/route.ts](../../src/app/api/dp/time-recording/pending-receipts/route.ts) |
| `/api/dp/time-recording/receipts/[receiptId]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/receipts/[receiptId]/route.ts](../../src/app/api/dp/time-recording/receipts/[receiptId]/route.ts) |
| `/api/dp/time-recording/receipts/export` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/receipts/export/route.ts](../../src/app/api/dp/time-recording/receipts/export/route.ts) |
| `/api/dp/time-recording/review-requests/[requestId]` | POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/review-requests/[requestId]/route.ts](../../src/app/api/dp/time-recording/review-requests/[requestId]/route.ts) |
| `/api/dp/time-recording/signer-status` | GET ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/signer-status/route.ts](../../src/app/api/dp/time-recording/signer-status/route.ts) |
| `/api/dp/time-recording/time-bank` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time-recording/time-bank/route.ts](../../src/app/api/dp/time-recording/time-bank/route.ts) |
| `/api/dp/time/absence-types` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time/absence-types/route.ts](../../src/app/api/dp/time/absence-types/route.ts) |
| `/api/dp/time/absence-types/[id]` | DELETE ✓, GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/time/absence-types/[id]/route.ts](../../src/app/api/dp/time/absence-types/[id]/route.ts) |
| `/api/dp/time/journeys` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time/journeys/route.ts](../../src/app/api/dp/time/journeys/route.ts) |
| `/api/dp/time/journeys/[id]` | DELETE ✓, GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/time/journeys/[id]/route.ts](../../src/app/api/dp/time/journeys/[id]/route.ts) |
| `/api/dp/time/overtime-policies` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time/overtime-policies/route.ts](../../src/app/api/dp/time/overtime-policies/route.ts) |
| `/api/dp/time/overtime-policies/[id]` | DELETE ✓, GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/time/overtime-policies/[id]/route.ts](../../src/app/api/dp/time/overtime-policies/[id]/route.ts) |
| `/api/dp/time/shifts` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/time/shifts/route.ts](../../src/app/api/dp/time/shifts/route.ts) |
| `/api/dp/time/shifts/[id]` | DELETE ✓, GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/time/shifts/[id]/route.ts](../../src/app/api/dp/time/shifts/[id]/route.ts) |
| `/api/dp/unit-groups` | POST ✓ | `CONTRACTED` | [src/app/api/dp/unit-groups/route.ts](../../src/app/api/dp/unit-groups/route.ts) |
| `/api/dp/unit-groups/[groupId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/unit-groups/[groupId]/route.ts](../../src/app/api/dp/unit-groups/[groupId]/route.ts) |
| `/api/dp/unit-organizations` | POST ✓ | `CONTRACTED` | [src/app/api/dp/unit-organizations/route.ts](../../src/app/api/dp/unit-organizations/route.ts) |
| `/api/dp/unit-organizations/[organizationId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/unit-organizations/[organizationId]/route.ts](../../src/app/api/dp/unit-organizations/[organizationId]/route.ts) |
| `/api/dp/units` | POST ✓ | `CONTRACTED` | [src/app/api/dp/units/route.ts](../../src/app/api/dp/units/route.ts) |
| `/api/dp/units/[unitId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/units/[unitId]/route.ts](../../src/app/api/dp/units/[unitId]/route.ts) |
| `/api/dp/units/[unitId]/time-zone` | PATCH ✓ | `CONTRACTED` | [src/app/api/dp/units/[unitId]/time-zone/route.ts](../../src/app/api/dp/units/[unitId]/time-zone/route.ts) |
| `/api/dp/vacations` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/dp/vacations/route.ts](../../src/app/api/dp/vacations/route.ts) |
| `/api/dp/vacations/[vacationId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/dp/vacations/[vacationId]/route.ts](../../src/app/api/dp/vacations/[vacationId]/route.ts) |
| `/api/dp/vacations/[vacationId]/assets/[kind]` | GET ✓ | `CONTRACTED` | [src/app/api/dp/vacations/[vacationId]/assets/[kind]/route.ts](../../src/app/api/dp/vacations/[vacationId]/assets/[kind]/route.ts) |
| `/api/dp/vacations/[vacationId]/events` | GET ✓ | `CONTRACTED` | [src/app/api/dp/vacations/[vacationId]/events/route.ts](../../src/app/api/dp/vacations/[vacationId]/events/route.ts) |
| `/api/dp/vacations/[vacationId]/notice` | GET ✓ | `CONTRACTED` | [src/app/api/dp/vacations/[vacationId]/notice/route.ts](../../src/app/api/dp/vacations/[vacationId]/notice/route.ts) |
| `/api/dp/vacations/[vacationId]/receipt-documents` | POST ✓ | `CONTRACTED` | [src/app/api/dp/vacations/[vacationId]/receipt-documents/route.ts](../../src/app/api/dp/vacations/[vacationId]/receipt-documents/route.ts) |
| `/api/dp/vacations/[vacationId]/receipt-documents/[documentId]` | GET ✓ | `CONTRACTED` | [src/app/api/dp/vacations/[vacationId]/receipt-documents/[documentId]/route.ts](../../src/app/api/dp/vacations/[vacationId]/receipt-documents/[documentId]/route.ts) |
| `/api/financial/accounts` | DELETE ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/accounts/route.ts](../../src/app/api/financial/accounts/route.ts) |
| `/api/financial/acquirer-fees` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/acquirer-fees/route.ts](../../src/app/api/financial/acquirer-fees/route.ts) |
| `/api/financial/agent` | POST ✓ | `CONTRACTED` | [src/app/api/financial/agent/route.ts](../../src/app/api/financial/agent/route.ts) |
| `/api/financial/analysis-routines` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/analysis-routines/route.ts](../../src/app/api/financial/analysis-routines/route.ts) |
| `/api/financial/analysis-routines/scheduler` | POST ✓ | `CONTRACTED` | [src/app/api/financial/analysis-routines/scheduler/route.ts](../../src/app/api/financial/analysis-routines/scheduler/route.ts) |
| `/api/financial/beneficiaries` | GET ✓ | `CONTRACTED` | [src/app/api/financial/beneficiaries/route.ts](../../src/app/api/financial/beneficiaries/route.ts) |
| `/api/financial/beneficiaries/entities/[entityId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/financial/beneficiaries/entities/[entityId]/route.ts](../../src/app/api/financial/beneficiaries/entities/[entityId]/route.ts) |
| `/api/financial/bootstrap` | POST ✓ | `CONTRACTED` | [src/app/api/financial/bootstrap/route.ts](../../src/app/api/financial/bootstrap/route.ts) |
| `/api/financial/budget-inputs` | GET ✓ | `CONTRACTED` | [src/app/api/financial/budget-inputs/route.ts](../../src/app/api/financial/budget-inputs/route.ts) |
| `/api/financial/budget-projects` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/budget-projects/route.ts](../../src/app/api/financial/budget-projects/route.ts) |
| `/api/financial/budget-projects/[id]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/financial/budget-projects/[id]/route.ts](../../src/app/api/financial/budget-projects/[id]/route.ts) |
| `/api/financial/budget-projects/[id]/candidates` | GET ✓ | `CONTRACTED` | [src/app/api/financial/budget-projects/[id]/candidates/route.ts](../../src/app/api/financial/budget-projects/[id]/candidates/route.ts) |
| `/api/financial/budget-projects/[id]/expenses` | DELETE ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/budget-projects/[id]/expenses/route.ts](../../src/app/api/financial/budget-projects/[id]/expenses/route.ts) |
| `/api/financial/budget-projects/[id]/stages` | POST ✓ | `CONTRACTED` | [src/app/api/financial/budget-projects/[id]/stages/route.ts](../../src/app/api/financial/budget-projects/[id]/stages/route.ts) |
| `/api/financial/budget-rules` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/budget-rules/route.ts](../../src/app/api/financial/budget-rules/route.ts) |
| `/api/financial/budget-rules/[id]` | PATCH ✓ | `CONTRACTED` | [src/app/api/financial/budget-rules/[id]/route.ts](../../src/app/api/financial/budget-rules/[id]/route.ts) |
| `/api/financial/budget-rules/generate` | POST ✓ | `CONTRACTED` | [src/app/api/financial/budget-rules/generate/route.ts](../../src/app/api/financial/budget-rules/generate/route.ts) |
| `/api/financial/budget-rules/preview` | POST ✓ | `CONTRACTED` | [src/app/api/financial/budget-rules/preview/route.ts](../../src/app/api/financial/budget-rules/preview/route.ts) |
| `/api/financial/budgets` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/budgets/route.ts](../../src/app/api/financial/budgets/route.ts) |
| `/api/financial/budgets/[id]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/financial/budgets/[id]/route.ts](../../src/app/api/financial/budgets/[id]/route.ts) |
| `/api/financial/budgets/[id]/coverage` | POST ✓ | `CONTRACTED` | [src/app/api/financial/budgets/[id]/coverage/route.ts](../../src/app/api/financial/budgets/[id]/coverage/route.ts) |
| `/api/financial/budgets/cash-projections` | GET ✓ | `CONTRACTED` | [src/app/api/financial/budgets/cash-projections/route.ts](../../src/app/api/financial/budgets/cash-projections/route.ts) |
| `/api/financial/budgets/centers` | GET ✓ | `CONTRACTED` | [src/app/api/financial/budgets/centers/route.ts](../../src/app/api/financial/budgets/centers/route.ts) |
| `/api/financial/budgets/forecast-conversion` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/budgets/forecast-conversion/route.ts](../../src/app/api/financial/budgets/forecast-conversion/route.ts) |
| `/api/financial/budgets/person-references` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/budgets/person-references/route.ts](../../src/app/api/financial/budgets/person-references/route.ts) |
| `/api/financial/card-statements/[statementId]/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/financial/card-statements/[statementId]/reconcile/route.ts](../../src/app/api/financial/card-statements/[statementId]/reconcile/route.ts) |
| `/api/financial/card-statements/import` | POST ✓ | `CONTRACTED` | [src/app/api/financial/card-statements/import/route.ts](../../src/app/api/financial/card-statements/import/route.ts) |
| `/api/financial/card-statements/import-preview` | POST ✓ | `CONTRACTED` | [src/app/api/financial/card-statements/import-preview/route.ts](../../src/app/api/financial/card-statements/import-preview/route.ts) |
| `/api/financial/cash-audit/catalog` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-audit/catalog/route.ts](../../src/app/api/financial/cash-audit/catalog/route.ts) |
| `/api/financial/cash-audit/config` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/financial/cash-audit/config/route.ts](../../src/app/api/financial/cash-audit/config/route.ts) |
| `/api/financial/cash-audit/sagas/[sourceId]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-audit/sagas/[sourceId]/route.ts](../../src/app/api/financial/cash-audit/sagas/[sourceId]/route.ts) |
| `/api/financial/cash-audit/windows` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-audit/windows/route.ts](../../src/app/api/financial/cash-audit/windows/route.ts) |
| `/api/financial/cash-audit/windows/[runId]` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-audit/windows/[runId]/route.ts](../../src/app/api/financial/cash-audit/windows/[runId]/route.ts) |
| `/api/financial/cash-closures` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/route.ts](../../src/app/api/financial/cash-closures/route.ts) |
| `/api/financial/cash-closures/[closureId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/route.ts](../../src/app/api/financial/cash-closures/[closureId]/route.ts) |
| `/api/financial/cash-closures/[closureId]/audit` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/audit/route.ts](../../src/app/api/financial/cash-closures/[closureId]/audit/route.ts) |
| `/api/financial/cash-closures/[closureId]/daily-conference` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/daily-conference/route.ts](../../src/app/api/financial/cash-closures/[closureId]/daily-conference/route.ts) |
| `/api/financial/cash-closures/[closureId]/expected-adjustment` | DELETE ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/expected-adjustment/route.ts](../../src/app/api/financial/cash-closures/[closureId]/expected-adjustment/route.ts) |
| `/api/financial/cash-closures/[closureId]/finalize` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/finalize/route.ts](../../src/app/api/financial/cash-closures/[closureId]/finalize/route.ts) |
| `/api/financial/cash-closures/[closureId]/native-conference` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/native-conference/route.ts](../../src/app/api/financial/cash-closures/[closureId]/native-conference/route.ts) |
| `/api/financial/cash-closures/[closureId]/reopen` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/reopen/route.ts](../../src/app/api/financial/cash-closures/[closureId]/reopen/route.ts) |
| `/api/financial/cash-closures/[closureId]/repair-import` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/repair-import/route.ts](../../src/app/api/financial/cash-closures/[closureId]/repair-import/route.ts) |
| `/api/financial/cash-closures/[closureId]/split-deposit` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/split-deposit/route.ts](../../src/app/api/financial/cash-closures/[closureId]/split-deposit/route.ts) |
| `/api/financial/cash-closures/[closureId]/supplies` | PATCH ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/supplies/route.ts](../../src/app/api/financial/cash-closures/[closureId]/supplies/route.ts) |
| `/api/financial/cash-closures/[closureId]/withdrawals` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/[closureId]/withdrawals/route.ts](../../src/app/api/financial/cash-closures/[closureId]/withdrawals/route.ts) |
| `/api/financial/cash-closures/months` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/months/route.ts](../../src/app/api/financial/cash-closures/months/route.ts) |
| `/api/financial/cash-closures/overview` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/overview/route.ts](../../src/app/api/financial/cash-closures/overview/route.ts) |
| `/api/financial/cash-closures/stone-counts` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/stone-counts/route.ts](../../src/app/api/financial/cash-closures/stone-counts/route.ts) |
| `/api/financial/cash-closures/sync` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-closures/sync/route.ts](../../src/app/api/financial/cash-closures/sync/route.ts) |
| `/api/financial/cash-counting-sessions` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/route.ts](../../src/app/api/financial/cash-counting-sessions/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]/cancel` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/cancel/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/cancel/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]/coins/exchange` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/coins/exchange/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/coins/exchange/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]/denominations` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/denominations/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/denominations/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]/draft-position` | PATCH ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/draft-position/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/draft-position/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]/finish` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/finish/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/finish/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]/operators` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/operators/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/operators/route.ts) |
| `/api/financial/cash-counting-sessions/[sessionId]/operators/[id]/correction` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-counting-sessions/[sessionId]/operators/[id]/correction/route.ts](../../src/app/api/financial/cash-counting-sessions/[sessionId]/operators/[id]/correction/route.ts) |
| `/api/financial/cash-deposits` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/route.ts](../../src/app/api/financial/cash-deposits/route.ts) |
| `/api/financial/cash-deposits/[batchId]` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/[batchId]/route.ts](../../src/app/api/financial/cash-deposits/[batchId]/route.ts) |
| `/api/financial/cash-deposits/[batchId]/assemble` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/[batchId]/assemble/route.ts](../../src/app/api/financial/cash-deposits/[batchId]/assemble/route.ts) |
| `/api/financial/cash-deposits/[batchId]/cancel` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/[batchId]/cancel/route.ts](../../src/app/api/financial/cash-deposits/[batchId]/cancel/route.ts) |
| `/api/financial/cash-deposits/[batchId]/coins` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/[batchId]/coins/route.ts](../../src/app/api/financial/cash-deposits/[batchId]/coins/route.ts) |
| `/api/financial/cash-deposits/[batchId]/issue` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/[batchId]/issue/route.ts](../../src/app/api/financial/cash-deposits/[batchId]/issue/route.ts) |
| `/api/financial/cash-deposits/[batchId]/pdf` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/[batchId]/pdf/route.ts](../../src/app/api/financial/cash-deposits/[batchId]/pdf/route.ts) |
| `/api/financial/cash-deposits/[batchId]/refresh` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/[batchId]/refresh/route.ts](../../src/app/api/financial/cash-deposits/[batchId]/refresh/route.ts) |
| `/api/financial/cash-deposits/adjustments/allocate` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/adjustments/allocate/route.ts](../../src/app/api/financial/cash-deposits/adjustments/allocate/route.ts) |
| `/api/financial/cash-deposits/coins/exchange` | POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/coins/exchange/route.ts](../../src/app/api/financial/cash-deposits/coins/exchange/route.ts) |
| `/api/financial/cash-deposits/inter/webhook` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/inter/webhook/route.ts](../../src/app/api/financial/cash-deposits/inter/webhook/route.ts) |
| `/api/financial/cash-deposits/reports` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/reports/route.ts](../../src/app/api/financial/cash-deposits/reports/route.ts) |
| `/api/financial/cash-deposits/reports/export` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-deposits/reports/export/route.ts](../../src/app/api/financial/cash-deposits/reports/export/route.ts) |
| `/api/financial/cash-flow-study` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cash-flow-study/route.ts](../../src/app/api/financial/cash-flow-study/route.ts) |
| `/api/financial/cli-provisions` | GET ✓ | `CONTRACTED` | [src/app/api/financial/cli-provisions/route.ts](../../src/app/api/financial/cli-provisions/route.ts) |
| `/api/financial/data` | GET ✓ | `CONTRACTED` | [src/app/api/financial/data/route.ts](../../src/app/api/financial/data/route.ts) |
| `/api/financial/document-counterparties` | GET ✓ | `CONTRACTED` | [src/app/api/financial/document-counterparties/route.ts](../../src/app/api/financial/document-counterparties/route.ts) |
| `/api/financial/dre/cmv-closure` | POST ✓ | `CONTRACTED` | [src/app/api/financial/dre/cmv-closure/route.ts](../../src/app/api/financial/dre/cmv-closure/route.ts) |
| `/api/financial/dre/export` | POST ✓ | `CONTRACTED` | [src/app/api/financial/dre/export/route.ts](../../src/app/api/financial/dre/export/route.ts) |
| `/api/financial/dre/source-data` | GET ✓ | `CONTRACTED` | [src/app/api/financial/dre/source-data/route.ts](../../src/app/api/financial/dre/source-data/route.ts) |
| `/api/financial/dre/stock-cmv` | GET ✓ | `CONTRACTED` | [src/app/api/financial/dre/stock-cmv/route.ts](../../src/app/api/financial/dre/stock-cmv/route.ts) |
| `/api/financial/expenses/[expenseId]/adjustments/[adjustmentId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/adjustments/[adjustmentId]/route.ts](../../src/app/api/financial/expenses/[expenseId]/adjustments/[adjustmentId]/route.ts) |
| `/api/financial/expenses/[expenseId]/boleto` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/boleto/route.ts](../../src/app/api/financial/expenses/[expenseId]/boleto/route.ts) |
| `/api/financial/expenses/[expenseId]/boleto/payment` | POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/boleto/payment/route.ts](../../src/app/api/financial/expenses/[expenseId]/boleto/payment/route.ts) |
| `/api/financial/expenses/[expenseId]/consultancy-pix` | POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/consultancy-pix/route.ts](../../src/app/api/financial/expenses/[expenseId]/consultancy-pix/route.ts) |
| `/api/financial/expenses/[expenseId]/invoice-files` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/invoice-files/route.ts](../../src/app/api/financial/expenses/[expenseId]/invoice-files/route.ts) |
| `/api/financial/expenses/[expenseId]/invoice-files/[messageId]/[fileId]` | GET ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/invoice-files/[messageId]/[fileId]/route.ts](../../src/app/api/financial/expenses/[expenseId]/invoice-files/[messageId]/[fileId]/route.ts) |
| `/api/financial/expenses/[expenseId]/payments` | POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/payments/route.ts](../../src/app/api/financial/expenses/[expenseId]/payments/route.ts) |
| `/api/financial/expenses/[expenseId]/reconcile-provision` | POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/reconcile-provision/route.ts](../../src/app/api/financial/expenses/[expenseId]/reconcile-provision/route.ts) |
| `/api/financial/expenses/[expenseId]/settlement` | GET ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/settlement/route.ts](../../src/app/api/financial/expenses/[expenseId]/settlement/route.ts) |
| `/api/financial/expenses/[expenseId]/supplier-pix` | POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/[expenseId]/supplier-pix/route.ts](../../src/app/api/financial/expenses/[expenseId]/supplier-pix/route.ts) |
| `/api/financial/expenses/cli-create` | PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/expenses/cli-create/route.ts](../../src/app/api/financial/expenses/cli-create/route.ts) |
| `/api/financial/expenses/provision-series` | PATCH ✓ | `CONTRACTED` | [src/app/api/financial/expenses/provision-series/route.ts](../../src/app/api/financial/expenses/provision-series/route.ts) |
| `/api/financial/import-sessions/[sessionId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/financial/import-sessions/[sessionId]/route.ts](../../src/app/api/financial/import-sessions/[sessionId]/route.ts) |
| `/api/financial/inbox` | GET ✓ | `CONTRACTED` | [src/app/api/financial/inbox/route.ts](../../src/app/api/financial/inbox/route.ts) |
| `/api/financial/inbox/[id]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/route.ts](../../src/app/api/financial/inbox/[id]/route.ts) |
| `/api/financial/inbox/[id]/analyze` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/analyze/route.ts](../../src/app/api/financial/inbox/[id]/analyze/route.ts) |
| `/api/financial/inbox/[id]/case` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/case/route.ts](../../src/app/api/financial/inbox/[id]/case/route.ts) |
| `/api/financial/inbox/[id]/expense` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/expense/route.ts](../../src/app/api/financial/inbox/[id]/expense/route.ts) |
| `/api/financial/inbox/[id]/files/[fileId]` | GET ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/files/[fileId]/route.ts](../../src/app/api/financial/inbox/[id]/files/[fileId]/route.ts) |
| `/api/financial/inbox/[id]/files/[fileId]/destination` | DELETE ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/files/[fileId]/destination/route.ts](../../src/app/api/financial/inbox/[id]/files/[fileId]/destination/route.ts) |
| `/api/financial/inbox/[id]/files/[fileId]/naming` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/files/[fileId]/naming/route.ts](../../src/app/api/financial/inbox/[id]/files/[fileId]/naming/route.ts) |
| `/api/financial/inbox/[id]/link` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/link/route.ts](../../src/app/api/financial/inbox/[id]/link/route.ts) |
| `/api/financial/inbox/[id]/payment` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/payment/route.ts](../../src/app/api/financial/inbox/[id]/payment/route.ts) |
| `/api/financial/inbox/[id]/pepper-review` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/pepper-review/route.ts](../../src/app/api/financial/inbox/[id]/pepper-review/route.ts) |
| `/api/financial/inbox/[id]/pix-payment` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/pix-payment/route.ts](../../src/app/api/financial/inbox/[id]/pix-payment/route.ts) |
| `/api/financial/inbox/[id]/restore` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/[id]/restore/route.ts](../../src/app/api/financial/inbox/[id]/restore/route.ts) |
| `/api/financial/inbox/bulk-review` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/bulk-review/route.ts](../../src/app/api/financial/inbox/bulk-review/route.ts) |
| `/api/financial/inbox/mobile-upload` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/mobile-upload/route.ts](../../src/app/api/financial/inbox/mobile-upload/route.ts) |
| `/api/financial/inbox/mobile-upload/cancel` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/mobile-upload/cancel/route.ts](../../src/app/api/financial/inbox/mobile-upload/cancel/route.ts) |
| `/api/financial/inbox/mobile-upload/reanalyze` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inbox/mobile-upload/reanalyze/route.ts](../../src/app/api/financial/inbox/mobile-upload/reanalyze/route.ts) |
| `/api/financial/inbox/mobile-upload/status` | GET ✓ | `CONTRACTED` | [src/app/api/financial/inbox/mobile-upload/status/route.ts](../../src/app/api/financial/inbox/mobile-upload/status/route.ts) |
| `/api/financial/inbox/settings` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/financial/inbox/settings/route.ts](../../src/app/api/financial/inbox/settings/route.ts) |
| `/api/financial/inter-credit-decisions` | POST ✓ | `CONTRACTED` | [src/app/api/financial/inter-credit-decisions/route.ts](../../src/app/api/financial/inter-credit-decisions/route.ts) |
| `/api/financial/management-analysis` | POST ✓ | `CONTRACTED` | [src/app/api/financial/management-analysis/route.ts](../../src/app/api/financial/management-analysis/route.ts) |
| `/api/financial/month-closing` | GET ✓ | `CONTRACTED` | [src/app/api/financial/month-closing/route.ts](../../src/app/api/financial/month-closing/route.ts) |
| `/api/financial/payment-requests` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/route.ts](../../src/app/api/financial/payment-requests/route.ts) |
| `/api/financial/payment-requests/[id]/authorize` | POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/authorize/route.ts](../../src/app/api/financial/payment-requests/[id]/authorize/route.ts) |
| `/api/financial/payment-requests/[id]/cancel-and-replace` | POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/cancel-and-replace/route.ts](../../src/app/api/financial/payment-requests/[id]/cancel-and-replace/route.ts) |
| `/api/financial/payment-requests/[id]/proof` | GET ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/proof/route.ts](../../src/app/api/financial/payment-requests/[id]/proof/route.ts) |
| `/api/financial/payment-requests/[id]/recover` | POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/recover/route.ts](../../src/app/api/financial/payment-requests/[id]/recover/route.ts) |
| `/api/financial/payment-requests/[id]/refresh` | POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/refresh/route.ts](../../src/app/api/financial/payment-requests/[id]/refresh/route.ts) |
| `/api/financial/payment-requests/[id]/replacement-preflight` | GET ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/replacement-preflight/route.ts](../../src/app/api/financial/payment-requests/[id]/replacement-preflight/route.ts) |
| `/api/financial/payment-requests/[id]/submit` | POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/submit/route.ts](../../src/app/api/financial/payment-requests/[id]/submit/route.ts) |
| `/api/financial/payment-requests/[id]/supplier-pix-bank-check` | POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/[id]/supplier-pix-bank-check/route.ts](../../src/app/api/financial/payment-requests/[id]/supplier-pix-bank-check/route.ts) |
| `/api/financial/payment-requests/adopt-inter` | POST ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/adopt-inter/route.ts](../../src/app/api/financial/payment-requests/adopt-inter/route.ts) |
| `/api/financial/payment-requests/history` | GET ✓ | `CONTRACTED` | [src/app/api/financial/payment-requests/history/route.ts](../../src/app/api/financial/payment-requests/history/route.ts) |
| `/api/financial/pdv-stone-review` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/pdv-stone-review/route.ts](../../src/app/api/financial/pdv-stone-review/route.ts) |
| `/api/financial/pdv-stone-review/unlinked-resolution` | POST ✓ | `CONTRACTED` | [src/app/api/financial/pdv-stone-review/unlinked-resolution/route.ts](../../src/app/api/financial/pdv-stone-review/unlinked-resolution/route.ts) |
| `/api/financial/stone-agenda` | GET ✓ | `CONTRACTED` | [src/app/api/financial/stone-agenda/route.ts](../../src/app/api/financial/stone-agenda/route.ts) |
| `/api/financial/stone-anticipations` | GET ✓ | `CONTRACTED` | [src/app/api/financial/stone-anticipations/route.ts](../../src/app/api/financial/stone-anticipations/route.ts) |
| `/api/financial/stone-fee-expenses` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/stone-fee-expenses/route.ts](../../src/app/api/financial/stone-fee-expenses/route.ts) |
| `/api/financial/stone-fees` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/stone-fees/route.ts](../../src/app/api/financial/stone-fees/route.ts) |
| `/api/financial/stone-future-receivables` | POST ✓ | `CONTRACTED` | [src/app/api/financial/stone-future-receivables/route.ts](../../src/app/api/financial/stone-future-receivables/route.ts) |
| `/api/financial/stone-mappings` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/stone-mappings/route.ts](../../src/app/api/financial/stone-mappings/route.ts) |
| `/api/financial/stone-portfolio` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/financial/stone-portfolio/route.ts](../../src/app/api/financial/stone-portfolio/route.ts) |
| `/api/financial/stone-portfolio-cron` | POST ✓ | `CONTRACTED` | [src/app/api/financial/stone-portfolio-cron/route.ts](../../src/app/api/financial/stone-portfolio-cron/route.ts) |
| `/api/financial/stone-receipts/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/financial/stone-receipts/reconcile/route.ts](../../src/app/api/financial/stone-receipts/reconcile/route.ts) |
| `/api/financial/stone-wallet-position` | GET ✓ | `CONTRACTED` | [src/app/api/financial/stone-wallet-position/route.ts](../../src/app/api/financial/stone-wallet-position/route.ts) |
| `/api/forms/analytics/admin/aggregates/recompute` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/admin/aggregates/recompute/route.ts](../../src/app/api/forms/analytics/admin/aggregates/recompute/route.ts) |
| `/api/forms/analytics/admin/privacy/anonymize-due` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts](../../src/app/api/forms/analytics/admin/privacy/anonymize-due/route.ts) |
| `/api/forms/analytics/admin/privacy/backfill` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/admin/privacy/backfill/route.ts](../../src/app/api/forms/analytics/admin/privacy/backfill/route.ts) |
| `/api/forms/analytics/admin/reprocess/execute` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/admin/reprocess/execute/route.ts](../../src/app/api/forms/analytics/admin/reprocess/execute/route.ts) |
| `/api/forms/analytics/admin/reprocess/simulate` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/admin/reprocess/simulate/route.ts](../../src/app/api/forms/analytics/admin/reprocess/simulate/route.ts) |
| `/api/forms/analytics/criteria` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/criteria/route.ts](../../src/app/api/forms/analytics/criteria/route.ts) |
| `/api/forms/analytics/criteria/[criterionId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/analytics/criteria/[criterionId]/route.ts](../../src/app/api/forms/analytics/criteria/[criterionId]/route.ts) |
| `/api/forms/analytics/domains` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/domains/route.ts](../../src/app/api/forms/analytics/domains/route.ts) |
| `/api/forms/analytics/domains/[domainId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/analytics/domains/[domainId]/route.ts](../../src/app/api/forms/analytics/domains/[domainId]/route.ts) |
| `/api/forms/analytics/jobs/anonymize-due` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/jobs/anonymize-due/route.ts](../../src/app/api/forms/analytics/jobs/anonymize-due/route.ts) |
| `/api/forms/analytics/jobs/recompute-daily` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/jobs/recompute-daily/route.ts](../../src/app/api/forms/analytics/jobs/recompute-daily/route.ts) |
| `/api/forms/analytics/occurrences` | GET ✓ | `CONTRACTED` | [src/app/api/forms/analytics/occurrences/route.ts](../../src/app/api/forms/analytics/occurrences/route.ts) |
| `/api/forms/analytics/occurrences/[occurrenceId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/analytics/occurrences/[occurrenceId]/route.ts](../../src/app/api/forms/analytics/occurrences/[occurrenceId]/route.ts) |
| `/api/forms/analytics/occurrences/[occurrenceId]/cancel` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/occurrences/[occurrenceId]/cancel/route.ts](../../src/app/api/forms/analytics/occurrences/[occurrenceId]/cancel/route.ts) |
| `/api/forms/analytics/occurrences/[occurrenceId]/reject-resolution` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/occurrences/[occurrenceId]/reject-resolution/route.ts](../../src/app/api/forms/analytics/occurrences/[occurrenceId]/reject-resolution/route.ts) |
| `/api/forms/analytics/occurrences/[occurrenceId]/resolve` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/occurrences/[occurrenceId]/resolve/route.ts](../../src/app/api/forms/analytics/occurrences/[occurrenceId]/resolve/route.ts) |
| `/api/forms/analytics/occurrences/[occurrenceId]/validate-resolution` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/occurrences/[occurrenceId]/validate-resolution/route.ts](../../src/app/api/forms/analytics/occurrences/[occurrenceId]/validate-resolution/route.ts) |
| `/api/forms/analytics/occurrences/export.csv` | GET ✓ | `CONTRACTED` | [src/app/api/forms/analytics/occurrences/export.csv/route.ts](../../src/app/api/forms/analytics/occurrences/export.csv/route.ts) |
| `/api/forms/analytics/results` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/results/route.ts](../../src/app/api/forms/analytics/results/route.ts) |
| `/api/forms/analytics/results/[resultId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/analytics/results/[resultId]/route.ts](../../src/app/api/forms/analytics/results/[resultId]/route.ts) |
| `/api/forms/analytics/retention-policies` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/retention-policies/route.ts](../../src/app/api/forms/analytics/retention-policies/route.ts) |
| `/api/forms/analytics/retention-policies/[policyId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/forms/analytics/retention-policies/[policyId]/route.ts](../../src/app/api/forms/analytics/retention-policies/[policyId]/route.ts) |
| `/api/forms/analytics/seed` | POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/seed/route.ts](../../src/app/api/forms/analytics/seed/route.ts) |
| `/api/forms/analytics/summary` | GET ✓ | `CONTRACTED` | [src/app/api/forms/analytics/summary/route.ts](../../src/app/api/forms/analytics/summary/route.ts) |
| `/api/forms/analytics/targets` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/analytics/targets/route.ts](../../src/app/api/forms/analytics/targets/route.ts) |
| `/api/forms/analytics/targets/[targetId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/analytics/targets/[targetId]/route.ts](../../src/app/api/forms/analytics/targets/[targetId]/route.ts) |
| `/api/forms/bootstrap` | GET ✓ | `CONTRACTED` | [src/app/api/forms/bootstrap/route.ts](../../src/app/api/forms/bootstrap/route.ts) |
| `/api/forms/events/trigger` | POST ✓ | `CONTRACTED` | [src/app/api/forms/events/trigger/route.ts](../../src/app/api/forms/events/trigger/route.ts) |
| `/api/forms/executions` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/executions/route.ts](../../src/app/api/forms/executions/route.ts) |
| `/api/forms/executions/[executionId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/executions/[executionId]/route.ts](../../src/app/api/forms/executions/[executionId]/route.ts) |
| `/api/forms/executions/[executionId]/claim` | POST ✓ | `CONTRACTED` | [src/app/api/forms/executions/[executionId]/claim/route.ts](../../src/app/api/forms/executions/[executionId]/claim/route.ts) |
| `/api/forms/models` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/models/route.ts](../../src/app/api/forms/models/route.ts) |
| `/api/forms/models/[modelId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/models/[modelId]/route.ts](../../src/app/api/forms/models/[modelId]/route.ts) |
| `/api/forms/navigation` | GET ✓ | `CONTRACTED` | [src/app/api/forms/navigation/route.ts](../../src/app/api/forms/navigation/route.ts) |
| `/api/forms/projects` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/projects/route.ts](../../src/app/api/forms/projects/route.ts) |
| `/api/forms/projects/[projectId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/projects/[projectId]/route.ts](../../src/app/api/forms/projects/[projectId]/route.ts) |
| `/api/forms/projects/ensure-units` | POST ✓ | `CONTRACTED` | [src/app/api/forms/projects/ensure-units/route.ts](../../src/app/api/forms/projects/ensure-units/route.ts) |
| `/api/forms/scheduler` | POST ✓ | `CONTRACTED` | [src/app/api/forms/scheduler/route.ts](../../src/app/api/forms/scheduler/route.ts) |
| `/api/forms/subtypes` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/subtypes/route.ts](../../src/app/api/forms/subtypes/route.ts) |
| `/api/forms/subtypes/[subtypeId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/subtypes/[subtypeId]/route.ts](../../src/app/api/forms/subtypes/[subtypeId]/route.ts) |
| `/api/forms/templates` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/templates/route.ts](../../src/app/api/forms/templates/route.ts) |
| `/api/forms/templates/[templateId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/templates/[templateId]/route.ts](../../src/app/api/forms/templates/[templateId]/route.ts) |
| `/api/forms/templates/[templateId]/application` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/templates/[templateId]/application/route.ts](../../src/app/api/forms/templates/[templateId]/application/route.ts) |
| `/api/forms/types` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/types/route.ts](../../src/app/api/forms/types/route.ts) |
| `/api/forms/types/[typeId]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/forms/types/[typeId]/route.ts](../../src/app/api/forms/types/[typeId]/route.ts) |
| `/api/forms/upload` | PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/forms/upload/route.ts](../../src/app/api/forms/upload/route.ts) |
| `/api/goals/employee-goals` | POST ✓ | `CONTRACTED` | [src/app/api/goals/employee-goals/route.ts](../../src/app/api/goals/employee-goals/route.ts) |
| `/api/goals/mobile` | GET ✓ | `CONTRACTED` | [src/app/api/goals/mobile/route.ts](../../src/app/api/goals/mobile/route.ts) |
| `/api/goals/periods/[periodId]/status` | POST ✓ | `CONTRACTED` | [src/app/api/goals/periods/[periodId]/status/route.ts](../../src/app/api/goals/periods/[periodId]/status/route.ts) |
| `/api/goals/schedule-shifts` | GET ✓ | `CONTRACTED` | [src/app/api/goals/schedule-shifts/route.ts](../../src/app/api/goals/schedule-shifts/route.ts) |
| `/api/hr/accountant/[token]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/accountant/[token]/route.ts](../../src/app/api/hr/accountant/[token]/route.ts) |
| `/api/hr/applications/[applicationId]/soft-sales-review` | PATCH ✓ | `CONTRACTED` | [src/app/api/hr/applications/[applicationId]/soft-sales-review/route.ts](../../src/app/api/hr/applications/[applicationId]/soft-sales-review/route.ts) |
| `/api/hr/apply` | POST ✓ | `CONTRACTED` | [src/app/api/hr/apply/route.ts](../../src/app/api/hr/apply/route.ts) |
| `/api/hr/aso-clinics` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/aso-clinics/route.ts](../../src/app/api/hr/aso-clinics/route.ts) |
| `/api/hr/aso/candidate/[token]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/aso/candidate/[token]/route.ts](../../src/app/api/hr/aso/candidate/[token]/route.ts) |
| `/api/hr/aso/clinic/[token]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/aso/clinic/[token]/route.ts](../../src/app/api/hr/aso/clinic/[token]/route.ts) |
| `/api/hr/bootstrap` | GET ✓ | `CONTRACTED` | [src/app/api/hr/bootstrap/route.ts](../../src/app/api/hr/bootstrap/route.ts) |
| `/api/hr/candidates` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/candidates/route.ts](../../src/app/api/hr/candidates/route.ts) |
| `/api/hr/candidates/[id]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/candidates/[id]/route.ts](../../src/app/api/hr/candidates/[id]/route.ts) |
| `/api/hr/candidates/[id]/profile` | GET ✓ | `CONTRACTED` | [src/app/api/hr/candidates/[id]/profile/route.ts](../../src/app/api/hr/candidates/[id]/profile/route.ts) |
| `/api/hr/collaborators/[userId]/pdv-access` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/collaborators/[userId]/pdv-access/route.ts](../../src/app/api/hr/collaborators/[userId]/pdv-access/route.ts) |
| `/api/hr/consents/image-voice/[employeeId]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/consents/image-voice/[employeeId]/route.ts](../../src/app/api/hr/consents/image-voice/[employeeId]/route.ts) |
| `/api/hr/departments` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/departments/route.ts](../../src/app/api/hr/departments/route.ts) |
| `/api/hr/departments/[departmentId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/hr/departments/[departmentId]/route.ts](../../src/app/api/hr/departments/[departmentId]/route.ts) |
| `/api/hr/employee-document-folder-profile` | GET ✓ | `CONTRACTED` | [src/app/api/hr/employee-document-folder-profile/route.ts](../../src/app/api/hr/employee-document-folder-profile/route.ts) |
| `/api/hr/employee-documents` | DELETE ✓, GET ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/route.ts](../../src/app/api/hr/employee-documents/route.ts) |
| `/api/hr/employee-documents/access` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/access/route.ts](../../src/app/api/hr/employee-documents/access/route.ts) |
| `/api/hr/employee-documents/analyze-upload` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/analyze-upload/route.ts](../../src/app/api/hr/employee-documents/analyze-upload/route.ts) |
| `/api/hr/employee-documents/batches` | GET ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/batches/route.ts](../../src/app/api/hr/employee-documents/batches/route.ts) |
| `/api/hr/employee-documents/classification` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/classification/route.ts](../../src/app/api/hr/employee-documents/classification/route.ts) |
| `/api/hr/employee-documents/cleanup` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/cleanup/route.ts](../../src/app/api/hr/employee-documents/cleanup/route.ts) |
| `/api/hr/employee-documents/confirm` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/confirm/route.ts](../../src/app/api/hr/employee-documents/confirm/route.ts) |
| `/api/hr/employee-documents/item` | PATCH ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/item/route.ts](../../src/app/api/hr/employee-documents/item/route.ts) |
| `/api/hr/employee-documents/organization` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/organization/route.ts](../../src/app/api/hr/employee-documents/organization/route.ts) |
| `/api/hr/employee-documents/publication` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/publication/route.ts](../../src/app/api/hr/employee-documents/publication/route.ts) |
| `/api/hr/employee-documents/publication-policy` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/publication-policy/route.ts](../../src/app/api/hr/employee-documents/publication-policy/route.ts) |
| `/api/hr/employee-documents/reanalyze` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/reanalyze/route.ts](../../src/app/api/hr/employee-documents/reanalyze/route.ts) |
| `/api/hr/employee-documents/status` | POST ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/status/route.ts](../../src/app/api/hr/employee-documents/status/route.ts) |
| `/api/hr/employee-documents/summary` | GET ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/summary/route.ts](../../src/app/api/hr/employee-documents/summary/route.ts) |
| `/api/hr/employee-documents/visibility` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/hr/employee-documents/visibility/route.ts](../../src/app/api/hr/employee-documents/visibility/route.ts) |
| `/api/hr/functions` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/functions/route.ts](../../src/app/api/hr/functions/route.ts) |
| `/api/hr/functions/[functionId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/hr/functions/[functionId]/route.ts](../../src/app/api/hr/functions/[functionId]/route.ts) |
| `/api/hr/functions/[functionId]/salary-history` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/functions/[functionId]/salary-history/route.ts](../../src/app/api/hr/functions/[functionId]/salary-history/route.ts) |
| `/api/hr/integration-templates` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/integration-templates/route.ts](../../src/app/api/hr/integration-templates/route.ts) |
| `/api/hr/integration-templates/[templateId]` | DELETE ✓, GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/integration-templates/[templateId]/route.ts](../../src/app/api/hr/integration-templates/[templateId]/route.ts) |
| `/api/hr/integration-templates/[templateId]/publish` | POST ✓ | `CONTRACTED` | [src/app/api/hr/integration-templates/[templateId]/publish/route.ts](../../src/app/api/hr/integration-templates/[templateId]/publish/route.ts) |
| `/api/hr/integration-templates/[templateId]/versions/[version]` | GET ✓ | `CONTRACTED` | [src/app/api/hr/integration-templates/[templateId]/versions/[version]/route.ts](../../src/app/api/hr/integration-templates/[templateId]/versions/[version]/route.ts) |
| `/api/hr/integrations/pdvlegal/catalog` | GET ✓ | `CONTRACTED` | [src/app/api/hr/integrations/pdvlegal/catalog/route.ts](../../src/app/api/hr/integrations/pdvlegal/catalog/route.ts) |
| `/api/hr/login-access` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/login-access/route.ts](../../src/app/api/hr/login-access/route.ts) |
| `/api/hr/login-access/audit` | GET ✓ | `CONTRACTED` | [src/app/api/hr/login-access/audit/route.ts](../../src/app/api/hr/login-access/audit/route.ts) |
| `/api/hr/navigation` | GET ✓ | `CONTRACTED` | [src/app/api/hr/navigation/route.ts](../../src/app/api/hr/navigation/route.ts) |
| `/api/hr/onboarding` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/route.ts](../../src/app/api/hr/onboarding/route.ts) |
| `/api/hr/onboarding/[id]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/route.ts](../../src/app/api/hr/onboarding/[id]/route.ts) |
| `/api/hr/onboarding/[id]/accountant-form` | POST ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/accountant-form/route.tsx](../../src/app/api/hr/onboarding/[id]/accountant-form/route.tsx) |
| `/api/hr/onboarding/[id]/accountant-workflow` | GET ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/accountant-workflow/route.ts](../../src/app/api/hr/onboarding/[id]/accountant-workflow/route.ts) |
| `/api/hr/onboarding/[id]/aso-guide` | POST ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/aso-guide/route.tsx](../../src/app/api/hr/onboarding/[id]/aso-guide/route.tsx) |
| `/api/hr/onboarding/[id]/aso-workflow` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/aso-workflow/route.ts](../../src/app/api/hr/onboarding/[id]/aso-workflow/route.ts) |
| `/api/hr/onboarding/[id]/integration` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/integration/route.ts](../../src/app/api/hr/onboarding/[id]/integration/route.ts) |
| `/api/hr/onboarding/[id]/pj-workflow` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/pj-workflow/route.ts](../../src/app/api/hr/onboarding/[id]/pj-workflow/route.ts) |
| `/api/hr/onboarding/[id]/probation` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/probation/route.ts](../../src/app/api/hr/onboarding/[id]/probation/route.ts) |
| `/api/hr/onboarding/[id]/signature-documents` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/signature-documents/route.ts](../../src/app/api/hr/onboarding/[id]/signature-documents/route.ts) |
| `/api/hr/onboarding/[id]/training` | PATCH ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/[id]/training/route.ts](../../src/app/api/hr/onboarding/[id]/training/route.ts) |
| `/api/hr/onboarding/access-catalog` | GET ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/access-catalog/route.ts](../../src/app/api/hr/onboarding/access-catalog/route.ts) |
| `/api/hr/onboarding/public/[token]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/onboarding/public/[token]/route.ts](../../src/app/api/hr/onboarding/public/[token]/route.ts) |
| `/api/hr/openings` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/openings/route.ts](../../src/app/api/hr/openings/route.ts) |
| `/api/hr/openings/[id]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/openings/[id]/route.ts](../../src/app/api/hr/openings/[id]/route.ts) |
| `/api/hr/openings/public` | GET ✓ | `CONTRACTED` | [src/app/api/hr/openings/public/route.ts](../../src/app/api/hr/openings/public/route.ts) |
| `/api/hr/probation/alerts` | POST ✓ | `CONTRACTED` | [src/app/api/hr/probation/alerts/route.ts](../../src/app/api/hr/probation/alerts/route.ts) |
| `/api/hr/public-stats` | GET ✓ | `CONTRACTED` | [src/app/api/hr/public-stats/route.ts](../../src/app/api/hr/public-stats/route.ts) |
| `/api/hr/recruitment/bank-decision` | POST ✓ | `CONTRACTED` | [src/app/api/hr/recruitment/bank-decision/route.ts](../../src/app/api/hr/recruitment/bank-decision/route.ts) |
| `/api/hr/recruitment/forms/talent-pool` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/recruitment/forms/talent-pool/route.ts](../../src/app/api/hr/recruitment/forms/talent-pool/route.ts) |
| `/api/hr/recruitment/forms/talent-pool/public` | GET ✓ | `CONTRACTED` | [src/app/api/hr/recruitment/forms/talent-pool/public/route.ts](../../src/app/api/hr/recruitment/forms/talent-pool/public/route.ts) |
| `/api/hr/roles` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/roles/route.ts](../../src/app/api/hr/roles/route.ts) |
| `/api/hr/roles/[roleId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/hr/roles/[roleId]/route.ts](../../src/app/api/hr/roles/[roleId]/route.ts) |
| `/api/hr/roles/[roleId]/sync-profile` | POST ✓ | `CONTRACTED` | [src/app/api/hr/roles/[roleId]/sync-profile/route.ts](../../src/app/api/hr/roles/[roleId]/sync-profile/route.ts) |
| `/api/hr/talent` | POST ✓ | `CONTRACTED` | [src/app/api/hr/talent/route.ts](../../src/app/api/hr/talent/route.ts) |
| `/api/hr/termination-accountant/[token]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/termination-accountant/[token]/route.ts](../../src/app/api/hr/termination-accountant/[token]/route.ts) |
| `/api/hr/termination-documents/[token]` | GET ✓ | `CONTRACTED` | [src/app/api/hr/termination-documents/[token]/route.ts](../../src/app/api/hr/termination-documents/[token]/route.ts) |
| `/api/hr/terminations` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/terminations/route.ts](../../src/app/api/hr/terminations/route.ts) |
| `/api/hr/terminations/[id]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/hr/terminations/[id]/route.ts](../../src/app/api/hr/terminations/[id]/route.ts) |
| `/api/hr/terminations/[id]/asset` | GET ✓ | `CONTRACTED` | [src/app/api/hr/terminations/[id]/asset/route.ts](../../src/app/api/hr/terminations/[id]/asset/route.ts) |
| `/api/hr/terminations/[id]/letter` | POST ✓ | `CONTRACTED` | [src/app/api/hr/terminations/[id]/letter/route.ts](../../src/app/api/hr/terminations/[id]/letter/route.ts) |
| `/api/hr/upload` | POST ✓ | `CONTRACTED` | [src/app/api/hr/upload/route.ts](../../src/app/api/hr/upload/route.ts) |
| `/api/hr/vacation-accountant/[token]` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/hr/vacation-accountant/[token]/route.ts](../../src/app/api/hr/vacation-accountant/[token]/route.ts) |
| `/api/integrations/bizneo/push-schedule` | POST ✓ | `CONTRACTED` | [src/app/api/integrations/bizneo/push-schedule/route.ts](../../src/app/api/integrations/bizneo/push-schedule/route.ts) |
| `/api/integrations/bizneo/shift-templates` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/bizneo/shift-templates/route.ts](../../src/app/api/integrations/bizneo/shift-templates/route.ts) |
| `/api/integrations/bizneo/sync-taxons` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/bizneo/sync-taxons/route.ts](../../src/app/api/integrations/bizneo/sync-taxons/route.ts) |
| `/api/integrations/bizneo/sync-users` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/bizneo/sync-users/route.ts](../../src/app/api/integrations/bizneo/sync-users/route.ts) |
| `/api/integrations/instagram/feed` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/feed/route.ts](../../src/app/api/integrations/instagram/feed/route.ts) |
| `/api/integrations/instagram/insights` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/insights/route.ts](../../src/app/api/integrations/instagram/insights/route.ts) |
| `/api/integrations/instagram/media` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/media/route.ts](../../src/app/api/integrations/instagram/media/route.ts) |
| `/api/integrations/instagram/media/[id]` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/media/[id]/route.ts](../../src/app/api/integrations/instagram/media/[id]/route.ts) |
| `/api/integrations/instagram/media/folders` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/media/folders/route.ts](../../src/app/api/integrations/instagram/media/folders/route.ts) |
| `/api/integrations/instagram/media/folders/[id]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/media/folders/[id]/route.ts](../../src/app/api/integrations/instagram/media/folders/[id]/route.ts) |
| `/api/integrations/instagram/media/move` | POST ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/media/move/route.ts](../../src/app/api/integrations/instagram/media/move/route.ts) |
| `/api/integrations/instagram/posts` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/posts/route.ts](../../src/app/api/integrations/instagram/posts/route.ts) |
| `/api/integrations/instagram/posts/[id]` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/posts/[id]/route.ts](../../src/app/api/integrations/instagram/posts/[id]/route.ts) |
| `/api/integrations/instagram/posts/[id]/actions` | POST ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/posts/[id]/actions/route.ts](../../src/app/api/integrations/instagram/posts/[id]/actions/route.ts) |
| `/api/integrations/instagram/posts/[id]/media` | POST ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/posts/[id]/media/route.ts](../../src/app/api/integrations/instagram/posts/[id]/media/route.ts) |
| `/api/integrations/instagram/posts/[id]/media/[mediaId]` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/posts/[id]/media/[mediaId]/route.ts](../../src/app/api/integrations/instagram/posts/[id]/media/[mediaId]/route.ts) |
| `/api/integrations/instagram/schedule` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/schedule/route.ts](../../src/app/api/integrations/instagram/schedule/route.ts) |
| `/api/integrations/instagram/schedule/[id]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/schedule/[id]/route.ts](../../src/app/api/integrations/instagram/schedule/[id]/route.ts) |
| `/api/integrations/instagram/schedule/[id]/media/[index]` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/instagram/schedule/[id]/media/[index]/route.ts](../../src/app/api/integrations/instagram/schedule/[id]/media/[index]/route.ts) |
| `/api/integrations/marketing/products` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/marketing/products/route.ts](../../src/app/api/integrations/marketing/products/route.ts) |
| `/api/integrations/pdvlegal/filiais` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/pdvlegal/filiais/route.ts](../../src/app/api/integrations/pdvlegal/filiais/route.ts) |
| `/api/integrations/pdvlegal/inspect` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/pdvlegal/inspect/route.ts](../../src/app/api/integrations/pdvlegal/inspect/route.ts) |
| `/api/integrations/pdvlegal/sync` | GET ✓ | `CONTRACTED` | [src/app/api/integrations/pdvlegal/sync/route.ts](../../src/app/api/integrations/pdvlegal/sync/route.ts) |
| `/api/jobs/acquirer-fees/auto` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/acquirer-fees/auto/route.ts](../../src/app/api/jobs/acquirer-fees/auto/route.ts) |
| `/api/jobs/assets/maintenance-materialize` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/assets/maintenance-materialize/route.ts](../../src/app/api/jobs/assets/maintenance-materialize/route.ts) |
| `/api/jobs/cash-audit` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/jobs/cash-audit/route.ts](../../src/app/api/jobs/cash-audit/route.ts) |
| `/api/jobs/cash-closures/daily-sync` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/cash-closures/daily-sync/route.ts](../../src/app/api/jobs/cash-closures/daily-sync/route.ts) |
| `/api/jobs/cash-deposits/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/cash-deposits/reconcile/route.ts](../../src/app/api/jobs/cash-deposits/reconcile/route.ts) |
| `/api/jobs/documents/retention-reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/documents/retention-reconcile/route.ts](../../src/app/api/jobs/documents/retention-reconcile/route.ts) |
| `/api/jobs/dp-payroll/conversations` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/dp-payroll/conversations/route.ts](../../src/app/api/jobs/dp-payroll/conversations/route.ts) |
| `/api/jobs/dp-payroll/reminders` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/dp-payroll/reminders/route.ts](../../src/app/api/jobs/dp-payroll/reminders/route.ts) |
| `/api/jobs/dp/absences/tacit-approval` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/dp/absences/tacit-approval/route.ts](../../src/app/api/jobs/dp/absences/tacit-approval/route.ts) |
| `/api/jobs/dp/time-closing/overdue` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/dp/time-closing/overdue/route.ts](../../src/app/api/jobs/dp/time-closing/overdue/route.ts) |
| `/api/jobs/dp/time-recording/automatic-absences` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/dp/time-recording/automatic-absences/route.ts](../../src/app/api/jobs/dp/time-recording/automatic-absences/route.ts) |
| `/api/jobs/dp/time-recording/review-requests` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/dp/time-recording/review-requests/route.ts](../../src/app/api/jobs/dp/time-recording/review-requests/route.ts) |
| `/api/jobs/financial-budgets/generate` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/financial-budgets/generate/route.ts](../../src/app/api/jobs/financial-budgets/generate/route.ts) |
| `/api/jobs/financial-inbox/maintenance` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/financial-inbox/maintenance/route.ts](../../src/app/api/jobs/financial-inbox/maintenance/route.ts) |
| `/api/jobs/financial-inbox/pepper` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/financial-inbox/pepper/route.ts](../../src/app/api/jobs/financial-inbox/pepper/route.ts) |
| `/api/jobs/hr/onboarding-document-discard` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/hr/onboarding-document-discard/route.ts](../../src/app/api/jobs/hr/onboarding-document-discard/route.ts) |
| `/api/jobs/inter/cobrancas/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/inter/cobrancas/reconcile/route.ts](../../src/app/api/jobs/inter/cobrancas/reconcile/route.ts) |
| `/api/jobs/inter/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/inter/reconcile/route.ts](../../src/app/api/jobs/inter/reconcile/route.ts) |
| `/api/jobs/inter/statements/sync` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/inter/statements/sync/route.ts](../../src/app/api/jobs/inter/statements/sync/route.ts) |
| `/api/jobs/rep-p/availability-events` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/rep-p/availability-events/route.ts](../../src/app/api/jobs/rep-p/availability-events/route.ts) |
| `/api/jobs/rep-p/receipts-retry` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/rep-p/receipts-retry/route.ts](../../src/app/api/jobs/rep-p/receipts-retry/route.ts) |
| `/api/jobs/stone-pix/request` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/stone-pix/request/route.ts](../../src/app/api/jobs/stone-pix/request/route.ts) |
| `/api/jobs/stone-sales-review/reconcile` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/stone-sales-review/reconcile/route.ts](../../src/app/api/jobs/stone-sales-review/reconcile/route.ts) |
| `/api/jobs/system-notices/daily` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/system-notices/daily/route.ts](../../src/app/api/jobs/system-notices/daily/route.ts) |
| `/api/jobs/users/operational-follow-up` | POST ✓ | `CONTRACTED` | [src/app/api/jobs/users/operational-follow-up/route.ts](../../src/app/api/jobs/users/operational-follow-up/route.ts) |
| `/api/mercadorias` | GET ✓ | `CONTRACTED` | [src/app/api/mercadorias/route.ts](../../src/app/api/mercadorias/route.ts) |
| `/api/mercadorias/export` | GET ✓ | `CONTRACTED` | [src/app/api/mercadorias/export/route.ts](../../src/app/api/mercadorias/export/route.ts) |
| `/api/mobile/app-attestation` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/mobile/app-attestation/route.ts](../../src/app/api/mobile/app-attestation/route.ts) |
| `/api/mobile/auth/google-migration` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/mobile/auth/google-migration/route.ts](../../src/app/api/mobile/auth/google-migration/route.ts) |
| `/api/mobile/corporate-device` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/mobile/corporate-device/route.ts](../../src/app/api/mobile/corporate-device/route.ts) |
| `/api/mobile/payments` | GET ✓ | `CONTRACTED` | [src/app/api/mobile/payments/route.ts](../../src/app/api/mobile/payments/route.ts) |
| `/api/mobile/payments/[id]` | GET ✓ | `CONTRACTED` | [src/app/api/mobile/payments/[id]/route.ts](../../src/app/api/mobile/payments/[id]/route.ts) |
| `/api/mobile/payments/[id]/authorize` | POST ✓ | `CONTRACTED` | [src/app/api/mobile/payments/[id]/authorize/route.ts](../../src/app/api/mobile/payments/[id]/authorize/route.ts) |
| `/api/mobile/payments/[id]/bank-check` | GET ✓ | `CONTRACTED` | [src/app/api/mobile/payments/[id]/bank-check/route.ts](../../src/app/api/mobile/payments/[id]/bank-check/route.ts) |
| `/api/mobile/payments/[id]/document` | GET ✓ | `CONTRACTED` | [src/app/api/mobile/payments/[id]/document/route.ts](../../src/app/api/mobile/payments/[id]/document/route.ts) |
| `/api/mobile/payments/[id]/submit` | POST ✓ | `CONTRACTED` | [src/app/api/mobile/payments/[id]/submit/route.ts](../../src/app/api/mobile/payments/[id]/submit/route.ts) |
| `/api/mobile/pepper/reviews` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/mobile/pepper/reviews/route.ts](../../src/app/api/mobile/pepper/reviews/route.ts) |
| `/api/mobile/profile` | GET ✓ | `CONTRACTED` | [src/app/api/mobile/profile/route.ts](../../src/app/api/mobile/profile/route.ts) |
| `/api/mobile/profile/photo` | POST ✓ | `CONTRACTED` | [src/app/api/mobile/profile/photo/route.ts](../../src/app/api/mobile/profile/photo/route.ts) |
| `/api/mobile/push/devices` | DELETE ✓, POST ✓ | `CONTRACTED` | [src/app/api/mobile/push/devices/route.ts](../../src/app/api/mobile/push/devices/route.ts) |
| `/api/observability/client-errors` | POST ✓ | `CONTRACTED` | [src/app/api/observability/client-errors/route.ts](../../src/app/api/observability/client-errors/route.ts) |
| `/api/privacy/incidents` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/privacy/incidents/route.ts](../../src/app/api/privacy/incidents/route.ts) |
| `/api/privacy/incidents/[id]` | PATCH ✓ | `CONTRACTED` | [src/app/api/privacy/incidents/[id]/route.ts](../../src/app/api/privacy/incidents/[id]/route.ts) |
| `/api/privacy/person-inventory` | GET ✓ | `CONTRACTED` | [src/app/api/privacy/person-inventory/route.ts](../../src/app/api/privacy/person-inventory/route.ts) |
| `/api/privacy/requests` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/privacy/requests/route.ts](../../src/app/api/privacy/requests/route.ts) |
| `/api/privacy/requests/[id]` | PATCH ✓ | `CONTRACTED` | [src/app/api/privacy/requests/[id]/route.ts](../../src/app/api/privacy/requests/[id]/route.ts) |
| `/api/processes` | GET ✓ | `CONTRACTED` | [src/app/api/processes/route.ts](../../src/app/api/processes/route.ts) |
| `/api/products` | POST ✓ | `CONTRACTED` | [src/app/api/products/route.ts](../../src/app/api/products/route.ts) |
| `/api/products/[id]` | PUT ✓ | `CONTRACTED` | [src/app/api/products/[id]/route.ts](../../src/app/api/products/[id]/route.ts) |
| `/api/products/barcode/[codigo]` | GET ✓ | `CONTRACTED` | [src/app/api/products/barcode/[codigo]/route.ts](../../src/app/api/products/barcode/[codigo]/route.ts) |
| `/api/products/barcode/[codigo]/sources` | GET ✓ | `CONTRACTED` | [src/app/api/products/barcode/[codigo]/sources/route.ts](../../src/app/api/products/barcode/[codigo]/sources/route.ts) |
| `/api/profile-compliance` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/profile-compliance/route.ts](../../src/app/api/profile-compliance/route.ts) |
| `/api/profile-compliance/overview` | GET ✓ | `CONTRACTED` | [src/app/api/profile-compliance/overview/route.ts](../../src/app/api/profile-compliance/overview/route.ts) |
| `/api/public/bio` | GET ✓ | `CONTRACTED` | [src/app/api/public/bio/route.ts](../../src/app/api/public/bio/route.ts) |
| `/api/public/bio/analytics` | POST ✓ | `CONTRACTED` | [src/app/api/public/bio/analytics/route.ts](../../src/app/api/public/bio/analytics/route.ts) |
| `/api/public/bio/media/[id]` | GET ✓ | `CONTRACTED` | [src/app/api/public/bio/media/[id]/route.ts](../../src/app/api/public/bio/media/[id]/route.ts) |
| `/api/purchasing/[...path]` | DELETE ✓, GET ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/purchasing/[...path]/route.ts](../../src/app/api/purchasing/[...path]/route.ts) |
| `/api/purchasing/local-purchases/confirm` | POST ✓ | `CONTRACTED` | [src/app/api/purchasing/local-purchases/confirm/route.ts](../../src/app/api/purchasing/local-purchases/confirm/route.ts) |
| `/api/purchasing/local-purchases/context` | GET ✓ | `CONTRACTED` | [src/app/api/purchasing/local-purchases/context/route.ts](../../src/app/api/purchasing/local-purchases/context/route.ts) |
| `/api/purchasing/local-purchases/link-withdrawal` | POST ✓ | `CONTRACTED` | [src/app/api/purchasing/local-purchases/link-withdrawal/route.ts](../../src/app/api/purchasing/local-purchases/link-withdrawal/route.ts) |
| `/api/purchasing/local-purchases/list` | GET ✓ | `CONTRACTED` | [src/app/api/purchasing/local-purchases/list/route.ts](../../src/app/api/purchasing/local-purchases/list/route.ts) |
| `/api/purchasing/local-purchases/reverse` | POST ✓ | `CONTRACTED` | [src/app/api/purchasing/local-purchases/reverse/route.ts](../../src/app/api/purchasing/local-purchases/reverse/route.ts) |
| `/api/purchasing/local-purchases/withdrawals` | GET ✓ | `CONTRACTED` | [src/app/api/purchasing/local-purchases/withdrawals/route.ts](../../src/app/api/purchasing/local-purchases/withdrawals/route.ts) |
| `/api/purchasing/pending-by-destination` | GET ✓ | `CONTRACTED` | [src/app/api/purchasing/pending-by-destination/route.ts](../../src/app/api/purchasing/pending-by-destination/route.ts) |
| `/api/purchasing/pending-by-destination/ignore` | POST ✓ | `CONTRACTED` | [src/app/api/purchasing/pending-by-destination/ignore/route.ts](../../src/app/api/purchasing/pending-by-destination/ignore/route.ts) |
| `/api/registry/[...path]` | DELETE ✓, GET ✓, PATCH ✓, POST ✓ | `CONTRACTED` | [src/app/api/registry/[...path]/route.ts](../../src/app/api/registry/[...path]/route.ts) |
| `/api/registry/cnpj/[cnpj]` | GET ✓ | `CONTRACTED` | [src/app/api/registry/cnpj/[cnpj]/route.ts](../../src/app/api/registry/cnpj/[cnpj]/route.ts) |
| `/api/registry/supplier-groups` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/registry/supplier-groups/route.ts](../../src/app/api/registry/supplier-groups/route.ts) |
| `/api/rh/employee-profile/[employeeId]` | GET ✓ | `CONTRACTED` | [src/app/api/rh/employee-profile/[employeeId]/route.ts](../../src/app/api/rh/employee-profile/[employeeId]/route.ts) |
| `/api/rh/employee-profile/[employeeId]/image-voice-consent` | POST ✓ | `CONTRACTED` | [src/app/api/rh/employee-profile/[employeeId]/image-voice-consent/route.ts](../../src/app/api/rh/employee-profile/[employeeId]/image-voice-consent/route.ts) |
| `/api/rh/employee-profile/[employeeId]/salary-history` | GET ✓ | `CONTRACTED` | [src/app/api/rh/employee-profile/[employeeId]/salary-history/route.ts](../../src/app/api/rh/employee-profile/[employeeId]/salary-history/route.ts) |
| `/api/rh/field-map` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/rh/field-map/route.ts](../../src/app/api/rh/field-map/route.ts) |
| `/api/rh/field-visibility` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/rh/field-visibility/route.ts](../../src/app/api/rh/field-visibility/route.ts) |
| `/api/service-portal/activate` | POST ✓ | `CONTRACTED` | [src/app/api/service-portal/activate/route.ts](../../src/app/api/service-portal/activate/route.ts) |
| `/api/service-portal/closures` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/service-portal/closures/route.ts](../../src/app/api/service-portal/closures/route.ts) |
| `/api/service-portal/login` | POST ✓ | `CONTRACTED` | [src/app/api/service-portal/login/route.ts](../../src/app/api/service-portal/login/route.ts) |
| `/api/service-portal/logout` | POST ✓ | `CONTRACTED` | [src/app/api/service-portal/logout/route.ts](../../src/app/api/service-portal/logout/route.ts) |
| `/api/service-portal/payroll` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/service-portal/payroll/route.ts](../../src/app/api/service-portal/payroll/route.ts) |
| `/api/service-portal/payroll/upload` | POST ✓ | `CONTRACTED` | [src/app/api/service-portal/payroll/upload/route.ts](../../src/app/api/service-portal/payroll/upload/route.ts) |
| `/api/service-portal/session` | GET ✓ | `CONTRACTED` | [src/app/api/service-portal/session/route.ts](../../src/app/api/service-portal/session/route.ts) |
| `/api/settings/ai-management` | GET ✓ | `CONTRACTED` | [src/app/api/settings/ai-management/route.ts](../../src/app/api/settings/ai-management/route.ts) |
| `/api/settings/inter-notification-recipient` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/settings/inter-notification-recipient/route.ts](../../src/app/api/settings/inter-notification-recipient/route.ts) |
| `/api/settings/public-bio` | GET ✓, PUT ✓ | `CONTRACTED` | [src/app/api/settings/public-bio/route.ts](../../src/app/api/settings/public-bio/route.ts) |
| `/api/settings/public-bio/media` | POST ✓ | `CONTRACTED` | [src/app/api/settings/public-bio/media/route.ts](../../src/app/api/settings/public-bio/media/route.ts) |
| `/api/settings/public-bio/media/[id]` | GET ✓ | `CONTRACTED` | [src/app/api/settings/public-bio/media/[id]/route.ts](../../src/app/api/settings/public-bio/media/[id]/route.ts) |
| `/api/signage/app/downloads` | POST ✓ | `CONTRACTED` | [src/app/api/signage/app/downloads/route.ts](../../src/app/api/signage/app/downloads/route.ts) |
| `/api/signage/asset/[...assetPath]` | GET ✓ | `CONTRACTED` | [src/app/api/signage/asset/[...assetPath]/route.ts](../../src/app/api/signage/asset/[...assetPath]/route.ts) |
| `/api/signage/heartbeat` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/signage/heartbeat/route.ts](../../src/app/api/signage/heartbeat/route.ts) |
| `/api/signage/media` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/signage/media/route.ts](../../src/app/api/signage/media/route.ts) |
| `/api/signage/media/[mediaId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/signage/media/[mediaId]/route.ts](../../src/app/api/signage/media/[mediaId]/route.ts) |
| `/api/signage/media/folders` | POST ✓ | `CONTRACTED` | [src/app/api/signage/media/folders/route.ts](../../src/app/api/signage/media/folders/route.ts) |
| `/api/signage/media/folders/[folderId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/signage/media/folders/[folderId]/route.ts](../../src/app/api/signage/media/folders/[folderId]/route.ts) |
| `/api/signage/media/import` | POST ✓ | `CONTRACTED` | [src/app/api/signage/media/import/route.ts](../../src/app/api/signage/media/import/route.ts) |
| `/api/signage/mobile` | GET ✓ | `CONTRACTED` | [src/app/api/signage/mobile/route.ts](../../src/app/api/signage/mobile/route.ts) |
| `/api/signage/mobile/screens` | POST ✓ | `CONTRACTED` | [src/app/api/signage/mobile/screens/route.ts](../../src/app/api/signage/mobile/screens/route.ts) |
| `/api/signage/pair` | POST ✓ | `CONTRACTED` | [src/app/api/signage/pair/route.ts](../../src/app/api/signage/pair/route.ts) |
| `/api/signage/pair/qr` | GET ✓ | `CONTRACTED` | [src/app/api/signage/pair/qr/route.ts](../../src/app/api/signage/pair/qr/route.ts) |
| `/api/signage/public/[kioskId]` | GET ✓ | `CONTRACTED` | [src/app/api/signage/public/[kioskId]/route.ts](../../src/app/api/signage/public/[kioskId]/route.ts) |
| `/api/signage/publish` | POST ✓ | `CONTRACTED` | [src/app/api/signage/publish/route.ts](../../src/app/api/signage/publish/route.ts) |
| `/api/signage/screens` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/signage/screens/route.ts](../../src/app/api/signage/screens/route.ts) |
| `/api/signage/screens/[screenId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/signage/screens/[screenId]/route.ts](../../src/app/api/signage/screens/[screenId]/route.ts) |
| `/api/signage/slides` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/signage/slides/route.ts](../../src/app/api/signage/slides/route.ts) |
| `/api/signage/slides/[slideId]` | DELETE ✓, PUT ✓ | `CONTRACTED` | [src/app/api/signage/slides/[slideId]/route.ts](../../src/app/api/signage/slides/[slideId]/route.ts) |
| `/api/signage/upload` | POST ✓ | `CONTRACTED` | [src/app/api/signage/upload/route.ts](../../src/app/api/signage/upload/route.ts) |
| `/api/stock/count-sessions` | GET ✓ | `CONTRACTED` | [src/app/api/stock/count-sessions/route.ts](../../src/app/api/stock/count-sessions/route.ts) |
| `/api/stock/item-requests` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/stock/item-requests/route.ts](../../src/app/api/stock/item-requests/route.ts) |
| `/api/stock/item-requests/[requestId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/stock/item-requests/[requestId]/route.ts](../../src/app/api/stock/item-requests/[requestId]/route.ts) |
| `/api/stock/mobile-count` | GET ✓ | `CONTRACTED` | [src/app/api/stock/mobile-count/route.ts](../../src/app/api/stock/mobile-count/route.ts) |
| `/api/stock/mobile-count/cancel` | POST ✓ | `CONTRACTED` | [src/app/api/stock/mobile-count/cancel/route.ts](../../src/app/api/stock/mobile-count/cancel/route.ts) |
| `/api/stock/mobile-count/photo` | GET ✓ | `CONTRACTED` | [src/app/api/stock/mobile-count/photo/route.ts](../../src/app/api/stock/mobile-count/photo/route.ts) |
| `/api/stock/mobile-count/save` | POST ✓ | `CONTRACTED` | [src/app/api/stock/mobile-count/save/route.ts](../../src/app/api/stock/mobile-count/save/route.ts) |
| `/api/stock/mobile-count/start` | POST ✓ | `CONTRACTED` | [src/app/api/stock/mobile-count/start/route.ts](../../src/app/api/stock/mobile-count/start/route.ts) |
| `/api/stock/mobile-reposition` | GET ✓ | `CONTRACTED` | [src/app/api/stock/mobile-reposition/route.ts](../../src/app/api/stock/mobile-reposition/route.ts) |
| `/api/stock/mobile-reposition/photo` | GET ✓ | `CONTRACTED` | [src/app/api/stock/mobile-reposition/photo/route.ts](../../src/app/api/stock/mobile-reposition/photo/route.ts) |
| `/api/stock/mobile-reposition/receive` | POST ✓ | `CONTRACTED` | [src/app/api/stock/mobile-reposition/receive/route.ts](../../src/app/api/stock/mobile-reposition/receive/route.ts) |
| `/api/stock/movement-history` | GET ✓ | `CONTRACTED` | [src/app/api/stock/movement-history/route.ts](../../src/app/api/stock/movement-history/route.ts) |
| `/api/stock/replenishment-policy` | GET ✓ | `CONTRACTED` | [src/app/api/stock/replenishment-policy/route.ts](../../src/app/api/stock/replenishment-policy/route.ts) |
| `/api/stock/reposition-activities` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/stock/reposition-activities/route.ts](../../src/app/api/stock/reposition-activities/route.ts) |
| `/api/stock/reposition-activities/[activityId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/stock/reposition-activities/[activityId]/route.ts](../../src/app/api/stock/reposition-activities/[activityId]/route.ts) |
| `/api/stock/reposition-activities/[activityId]/finalize` | POST ✓ | `CONTRACTED` | [src/app/api/stock/reposition-activities/[activityId]/finalize/route.ts](../../src/app/api/stock/reposition-activities/[activityId]/finalize/route.ts) |
| `/api/stock/reposition-activities/[activityId]/reopen-audit` | POST ✓ | `CONTRACTED` | [src/app/api/stock/reposition-activities/[activityId]/reopen-audit/route.ts](../../src/app/api/stock/reposition-activities/[activityId]/reopen-audit/route.ts) |
| `/api/stock/reposition-activities/[activityId]/reopen-dispatch` | POST ✓ | `CONTRACTED` | [src/app/api/stock/reposition-activities/[activityId]/reopen-dispatch/route.ts](../../src/app/api/stock/reposition-activities/[activityId]/reopen-dispatch/route.ts) |
| `/api/stock/reposition-activities/[activityId]/revert` | POST ✓ | `CONTRACTED` | [src/app/api/stock/reposition-activities/[activityId]/revert/route.ts](../../src/app/api/stock/reposition-activities/[activityId]/revert/route.ts) |
| `/api/stock/reposition-requests` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/stock/reposition-requests/route.ts](../../src/app/api/stock/reposition-requests/route.ts) |
| `/api/stock/reposition-requests/[requestId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/stock/reposition-requests/[requestId]/route.ts](../../src/app/api/stock/reposition-requests/[requestId]/route.ts) |
| `/api/stock/return-requests` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/stock/return-requests/route.ts](../../src/app/api/stock/return-requests/route.ts) |
| `/api/stock/return-requests/[requestId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/stock/return-requests/[requestId]/route.ts](../../src/app/api/stock/return-requests/[requestId]/route.ts) |
| `/api/system-notices` | GET ✓ | `CONTRACTED` | [src/app/api/system-notices/route.ts](../../src/app/api/system-notices/route.ts) |
| `/api/tasks` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/tasks/route.ts](../../src/app/api/tasks/route.ts) |
| `/api/tasks/[taskId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/tasks/[taskId]/route.ts](../../src/app/api/tasks/[taskId]/route.ts) |
| `/api/tasks/[taskId]/status` | PATCH ✓ | `CONTRACTED` | [src/app/api/tasks/[taskId]/status/route.ts](../../src/app/api/tasks/[taskId]/status/route.ts) |
| `/api/tasks/navigation` | GET ✓ | `CONTRACTED` | [src/app/api/tasks/navigation/route.ts](../../src/app/api/tasks/navigation/route.ts) |
| `/api/tasks/projects` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/tasks/projects/route.ts](../../src/app/api/tasks/projects/route.ts) |
| `/api/tasks/projects/[projectId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/tasks/projects/[projectId]/route.ts](../../src/app/api/tasks/projects/[projectId]/route.ts) |
| `/api/tasks/purchase-receipt-sync` | POST ✓ | `CONTRACTED` | [src/app/api/tasks/purchase-receipt-sync/route.ts](../../src/app/api/tasks/purchase-receipt-sync/route.ts) |
| `/api/tasks/statuses` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/tasks/statuses/route.ts](../../src/app/api/tasks/statuses/route.ts) |
| `/api/tasks/statuses/[statusId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/tasks/statuses/[statusId]/route.ts](../../src/app/api/tasks/statuses/[statusId]/route.ts) |
| `/api/tasks/subprojects` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/tasks/subprojects/route.ts](../../src/app/api/tasks/subprojects/route.ts) |
| `/api/tasks/subprojects/[subprojectId]` | DELETE ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/tasks/subprojects/[subprojectId]/route.ts](../../src/app/api/tasks/subprojects/[subprojectId]/route.ts) |
| `/api/treinamento/quiz/attempts` | POST ✓ | `CONTRACTED` | [src/app/api/treinamento/quiz/attempts/route.ts](../../src/app/api/treinamento/quiz/attempts/route.ts) |
| `/api/treinamento/quiz/attempts/[attemptId]/submit` | POST ✓ | `CONTRACTED` | [src/app/api/treinamento/quiz/attempts/[attemptId]/submit/route.ts](../../src/app/api/treinamento/quiz/attempts/[attemptId]/submit/route.ts) |
| `/api/treinamento/quiz/ranking` | GET ✓ | `CONTRACTED` | [src/app/api/treinamento/quiz/ranking/route.ts](../../src/app/api/treinamento/quiz/ranking/route.ts) |
| `/api/treinamento/quiz/sessions` | POST ✓ | `CONTRACTED` | [src/app/api/treinamento/quiz/sessions/route.ts](../../src/app/api/treinamento/quiz/sessions/route.ts) |
| `/api/uniforms` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/uniforms/route.ts](../../src/app/api/uniforms/route.ts) |
| `/api/uniforms/deliver` | POST ✓ | `CONTRACTED` | [src/app/api/uniforms/deliver/route.ts](../../src/app/api/uniforms/deliver/route.ts) |
| `/api/uniforms/exchange` | POST ✓ | `CONTRACTED` | [src/app/api/uniforms/exchange/route.ts](../../src/app/api/uniforms/exchange/route.ts) |
| `/api/uniforms/return` | POST ✓ | `CONTRACTED` | [src/app/api/uniforms/return/route.ts](../../src/app/api/uniforms/return/route.ts) |
| `/api/uniforms/terms/[id]` | GET ✓ | `CONTRACTED` | [src/app/api/uniforms/terms/[id]/route.ts](../../src/app/api/uniforms/terms/[id]/route.ts) |
| `/api/uploads/operations` | POST ✓ | `CONTRACTED` | [src/app/api/uploads/operations/route.ts](../../src/app/api/uploads/operations/route.ts) |
| `/api/user-notifications` | GET ✓, PATCH ✓ | `CONTRACTED` | [src/app/api/user-notifications/route.ts](../../src/app/api/user-notifications/route.ts) |
| `/api/users` | POST ✓ | `CONTRACTED` | [src/app/api/users/route.ts](../../src/app/api/users/route.ts) |
| `/api/users/[userId]` | PATCH ✓ | `CONTRACTED` | [src/app/api/users/[userId]/route.ts](../../src/app/api/users/[userId]/route.ts) |
| `/api/users/[userId]/assets` | GET ✓ | `CONTRACTED` | [src/app/api/users/[userId]/assets/route.ts](../../src/app/api/users/[userId]/assets/route.ts) |
| `/api/users/[userId]/contract-changes` | GET ✓ | `CONTRACTED` | [src/app/api/users/[userId]/contract-changes/route.ts](../../src/app/api/users/[userId]/contract-changes/route.ts) |
| `/api/users/[userId]/corporate-devices` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/users/[userId]/corporate-devices/route.ts](../../src/app/api/users/[userId]/corporate-devices/route.ts) |
| `/api/webhooks/autentique` | POST ✓ | `CONTRACTED` | [src/app/api/webhooks/autentique/route.ts](../../src/app/api/webhooks/autentique/route.ts) |
| `/api/webhooks/inter/banking` | POST ✓ | `CONTRACTED` | [src/app/api/webhooks/inter/banking/route.ts](../../src/app/api/webhooks/inter/banking/route.ts) |
| `/api/webhooks/inter/cobranca` | POST ✓ | `CONTRACTED` | [src/app/api/webhooks/inter/cobranca/route.ts](../../src/app/api/webhooks/inter/cobranca/route.ts) |
| `/api/webhooks/resend` | POST ✓ | `CONTRACTED` | [src/app/api/webhooks/resend/route.ts](../../src/app/api/webhooks/resend/route.ts) |
| `/api/webhooks/stone/conciliation` | GET ✓, POST ✓ | `CONTRACTED` | [src/app/api/webhooks/stone/conciliation/route.ts](../../src/app/api/webhooks/stone/conciliation/route.ts) |
