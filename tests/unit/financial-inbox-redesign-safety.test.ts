import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const page = readFileSync("src/features/financial/inbox/financial-inbox-page.tsx", "utf8");
const repository = readFileSync("src/features/financial/inbox/repository.server.ts", "utf8");
const bulkRoute = readFileSync("src/app/api/financial/inbox/bulk-review/route.ts", "utf8");
const listRoute = readFileSync("src/app/api/financial/inbox/route.ts", "utf8");
const linkRoute = readFileSync("src/app/api/financial/inbox/[id]/link/route.ts", "utf8");
const settingsRoute = readFileSync("src/app/api/financial/inbox/settings/route.ts", "utf8");
const workflow = readFileSync("src/features/financial/inbox/workflow.server.ts", "utf8");
const caseRoute = readFileSync("src/app/api/financial/inbox/[id]/case/route.ts", "utf8");
const expenseForm = readFileSync("src/features/financial/components/expenses/expense-form.tsx", "utf8");

test("preparação de pagamento declara que autorização, agendamento e execução são etapas posteriores", () => {
  assert.match(page, /Preparar não autoriza, agenda nem executa pagamento\./);
  assert.match(page, /Nenhum pagamento foi autorizado, agendado ou executado\./);
  assert.match(page, /A autorização no sistema e a aprovação no Banco Inter continuam sendo etapas separadas\./);
});

test("interface separa itens no banco de cobranças efetivamente conciliadas", () => {
  assert.match(page, /title="No banco"/);
  assert.match(page, /acompanhamento bancário/);
  assert.match(page, /Cobranças identificadas/);
  assert.match(page, /A conciliação só ocorre depois da liquidação encontrada no extrato\./);
});

test("interface separa a caixa operacional da auditoria de cobranças identificadas", () => {
  assert.match(page, /Caixa de cobranças/);
  assert.match(page, /Cobranças identificadas/);
  assert.match(page, /Para confirmar/);
  assert.match(page, /Vincular à despesa/);
  assert.match(page, /A despesa, o agendamento e o pagamento não serão alterados\./);
  assert.doesNotMatch(page, /const STAGE_OPTIONS/);
});

test("ruídos automáticos, descarte manual e arquivo têm filtros e ações distintos", () => {
  assert.match(page, /Ruídos automáticos/);
  assert.match(page, /Descartados manualmente/);
  assert.match(page, /value: "archive", label: "Arquivadas"/);
  assert.match(page, /status: "archived"/);
  assert.match(page, /status: "ignored"/);
  assert.match(page, /Arquivar retira da lista operacional, mas não exclui/);
  assert.match(page, /restoreArchived\(selected\)/);
  assert.match(page, /Selecionar todos desta página/);
  assert.match(page, /group\.messages\.every\(isFinancialInboxBulkDiscardEligible\)/);
  assert.match(page, /flatMap\(\(group\) => group\.messages\.map/);
  assert.match(page, /setSelectedIds\(new Set\(\)\);\s*setCursor/);
});

test("mostra o lançamento sugerido antes da decisão e explicita o vínculo com a previsão", () => {
  assert.ok(page.indexOf("1. Lançamento sugerido") < page.indexOf("2. Próxima decisão"));
  assert.match(page, /Previsão a vincular/);
  assert.match(page, /Vincular cobrança à previsão/);
  assert.match(page, /Vincular e atualizar informações/);
  assert.match(page, /O nome e a classificação oficial serão mantidos/);
  assert.match(page, /Uma única despesa de/);
});

test("agrupa mensagens da mesma obrigação sem perder a trilha individual", () => {
  assert.match(page, /groupFinancialInboxMessages/);
  assert.match(page, /E-mails desta cobrança/);
  assert.match(page, /arquivados ou descartados juntos/);
});

test("ações da cobrança têm ajuda contextual e não substituem despesa finalizada", () => {
  assert.match(page, /ExplainedAction/);
  assert.match(page, /Corrigir leitura da cobrança/);
  assert.match(page, /Revisar e atualizar despesa/);
  assert.match(page, /Tratar como nova cobrança/);
  assert.match(page, /Vincular a outra despesa/);
  assert.match(page, /O boleto é opcional para a conciliação/);
  assert.match(page, /Esta cobrança aponta para uma despesa/);
});

test("correção da leitura é allowlistada, auditada e não atualiza a despesa", () => {
  assert.match(caseRoute, /correctionSchema = z\.object/);
  assert.match(caseRoute, /export const PATCH = secureRoute/);
  assert.match(caseRoute, /financial\.inbox\.link/);
  assert.doesNotMatch(caseRoute, /collection\("expenses"\).*update/);
  assert.match(expenseForm, /\/case/);
  assert.match(expenseForm, /accounting\.accountPlanId/);
  assert.match(expenseForm, /accounting\.apportionments/);
});

test("vínculo com previsão preserva a nomenclatura oficial inclusive em telefonia", () => {
  assert.match(workflow, /const description = String\(provision\.description \|\| message\.subject\)\.trim\(\)/);
  assert.doesNotMatch(workflow, /buildFinancialDescription\("mobile_phone_bill"/);
  assert.match(workflow, /documentIdentity/);
  assert.match(workflow, /inboxMessageIds/);
  assert.match(workflow, /FieldValue\.arrayRemove\(id\)/);
  assert.match(workflow, /A cobrança principal não pode ser movida sem revisar toda a obrigação/);
  assert.match(workflow, /aliases: mergeExpenseAliases/);
  assert.doesNotMatch(workflow, /chooseExistingExpenseSuggestion[\s\S]{0,600}aliases/);
});

test("documento fiscal separa remetente, arrecadador, contribuinte e composição", () => {
  assert.match(page, /Remetente do e-mail:/);
  assert.match(page, /Beneficiário \/ arrecadador/);
  assert.match(page, /Contribuinte/);
  assert.match(page, /Composição da guia/);
});

test("descarte em lote é limitado, validado e auditado dentro de uma transação", () => {
  assert.match(bulkRoute, /z\.array\(z\.string\(\)\.min\(1\)\)\.min\(1\)\.max\(50\)/);
  assert.match(bulkRoute, /inbox\?\.discard/);
  assert.match(repository, /runTransaction\(async \(transaction\) =>/);
  assert.match(repository, /transaction\.getAll\(\.\.\.references\)/);
  assert.match(repository, /isFinancialInboxBulkDiscardEligible/);
  assert.match(repository, /transaction\.create\(eventReferences\[index\]/);
  assert.match(repository, /batchSize: ids\.length/);
});

test("links externos ficam limitados a provedores e rotas verificados", () => {
  assert.match(page, /trustedFinancialDocumentProvider/);
  assert.match(page, /Destino não verificado — abertura bloqueada/);
  assert.match(page, /Abrir documento externo verificado\?/);
  assert.match(page, /Essa validação não substitui a conferência do conteúdo/);
});

test("automação é opt-in, auditada e reutiliza a permissão de vinculação", () => {
  assert.match(page, /Vinculação automática por identidade documental/);
  assert.match(page, /mode: enabled \? "document_identity" : "manual"/);
  assert.match(settingsRoute, /inbox\?\.link/);
  assert.match(settingsRoute, /updateFinancialInboxAutomationSettings/);
  assert.doesNotMatch(settingsRoute, /error instanceof Error \? error\.message/);
});

test("listagem usa o contrato seguro de erros sem expor a falha interna do Firestore", () => {
  assert.match(listRoute, /secureRoute\(financialRoute\("inbox\.list"\)/);
  assert.match(readFileSync("src/lib/security/secure-route.server.ts", "utf8"), /return withApiErrorHandling/);
  assert.match(listRoute, /FINANCIAL_INBOX_LIST_FORBIDDEN/);
  assert.doesNotMatch(listRoute, /error instanceof Error \? error\.message/);
});

test("identificação valida entrada e autorização no servidor sem expor erro interno", () => {
  assert.match(linkRoute, /resolutionOnly: z\.boolean\(\)\.optional\(\)/);
  assert.match(linkRoute, /accountAllocations: z\.array/);
  assert.match(linkRoute, /provisionExpenseId: z\.string/);
  assert.match(linkRoute, /documentConfirmation: z\.object/);
  assert.match(linkRoute, /amountCents: z\.number\(\)\.int\(\)\.positive\(\)/);
  assert.match(linkRoute, /!input\.expenseId \|\| !input\.accountAllocations/);
  assert.match(linkRoute, /input\.resolutionOnly !== true \|\| Boolean\(input\.expenseId\)/);
  assert.match(linkRoute, /inbox\?\.link/);
  assert.match(linkRoute, /input\.resolutionOnly !== true/);
  assert.match(linkRoute, /export const POST = secureRoute/);
  assert.match(linkRoute, /unknownFields: "reject"/);
  assert.doesNotMatch(linkRoute, /error instanceof Error \? error\.message/);
});

test("conciliação da previsão pode substituir a apropriação contábil sem dividir a despesa", () => {
  assert.match(workflow, /validateInboxAccountAllocations/);
  assert.match(workflow, /account\.active === false/);
  assert.match(workflow, /account\.is_dre_account === false/);
  assert.match(workflow, /account\.isGroup === true/);
  assert.match(workflow, /A soma das apropriações deve ser igual ao valor da cobrança/);
  assert.match(workflow, /hasAccountAllocations: true/);
  assert.match(workflow, /accountAllocations: validatedAccountAllocations/);
  assert.match(workflow, /confirmFinancialInboxDocument/);
  assert.match(workflow, /supplierNamesAreCompatible/);
  assert.match(workflow, /barcodeHash: paymentBarcodeHash/);
});
