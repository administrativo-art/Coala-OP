import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import { financialExpenseCompetenceMonth, financialCompetenceMonthSchema } from "../../src/features/financial/lib/expense-accounting-contract";
import { cliExpenseCreateSchema, cliExpenseRateioSchema, type CliExpenseRateioInput } from "../../src/features/financial/expenses/cli-create-contract";
import { validBrazilianTaxId, normalizeBrazilianDocument, normalizeDeclaredPixKey } from "../../src/features/financial/beneficiaries/normalization";
import { entityPixProfileInputSchema } from "../../src/features/financial/beneficiaries/schemas";
import { firebaseClientConfig } from "../../src/lib/firebase-client-config";
import { interOverdueMinimumCents } from "../../src/features/financial/payment-requests/inter-overdue-quote";
import { validateOverdueSettlementCliRevision, validatePaymentCliAction, validatePaymentCliCancellation, validatePaymentCliPixAction, validatePaymentCliPixPreparation, validatePaymentCliPreparation } from "./payment-cli-contract";
import { paymentReadPath, pepperEvidenceRequest, summarizePaymentRead } from "./payment-cli-read-contract";
import { pepperEvidenceResponseSchema } from "../../src/features/financial/inbox/pepper-recurring-evidence-contract";
import { paymentLookupQuery, decodeFirestoreValue } from "./payment-cli-query-contract";
import { mainPaymentLookupQuery, summarizeMainPaymentLookup } from "./payment-cli-main-query-contract";
import { isCatalogLookupKind, mainCatalogReadRequest, readMainCatalog } from "./payment-cli-catalog-read";
import { PaymentCliError, paymentCliErrorMessage, paymentCliFetch, paymentCliJson } from "./payment-cli-transport";
import { readPublicPaymentFailure, readReplacementPreflight } from "./payment-cli-replacement-preflight";
import { catalogProductCreate } from "./payment-cli-catalog-product-create";
import { catalogProductRename } from "./payment-cli-catalog-product-rename";
import { loadCatalogCreateManifest } from "./payment-cli-catalog-product-journal";
import { runRepPSignerStatus } from "./payment-cli-rep-p-signer-status";
import { downloadExpenseInvoiceCli, listExpenseInvoiceCliRefs } from "./payment-cli-expense-invoices";
import { downloadPurchaseDocument, validatePurchaseDocumentDownload } from "./payment-cli-purchase-document";
import { startMemorySessionServer, tokenFromMemorySession } from "./payment-cli-memory-session";
import { readHiddenPassword, setTerminalEcho } from "./payment-cli-password";
import { authenticateGoogleSession, authenticateWithGoogle } from "./cli-google-login";
import { expenseBoletoSchema, validateExpenseBoleto } from "../../src/features/financial/payment-requests/expense-boleto";
import { assertConfirmedExistingExpense, confirmFinancialInboxDocument, supplierNamesAreCompatible } from "../../src/features/financial/inbox/confirmed-document";
import { forecastAllocationsMatchConfirmedAmount, parseConfirmedAccountAllocations } from "../../src/features/financial/inbox/account-allocation-confirmation";
import { inboxDareExpenseFingerprint, inboxDareExpenseSchema } from "../../src/features/financial/inbox/expense-create-contract";
import { existingExpenseBoletoConfirmationSchema } from "../../src/features/financial/inbox/existing-expense-boleto";
import type { FinancialInboxClassification } from "../../src/features/financial/inbox/types";
import type { ConfirmedInboxDocumentInput } from "../../src/features/financial/inbox/confirmed-document";
import {
  assertPurchaseSnapshot,
  purchaseCreatePayload,
  purchaseFiscalPatch,
  purchaseFiscalSchema,
  purchaseRegistrationSchema,
  supplierEntitySchema,
  type PurchaseRegistration,
} from "./payment-cli-purchase-contract";

const COALA_URL = "https://op.coalashakes.com";
const KEYCHAIN_HELPER = fileURLToPath(new URL("./coala-keychain.swift", import.meta.url));

function option(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index < 0 ? "" : String(process.argv[index + 1] ?? "").trim();
}

function requireOption(name: string) {
  const value = option(name);
  if (!value || value.startsWith("--")) throw new PaymentCliError(`Informe --${name}.`);
  return value;
}

function matchesConfirmedRateio(value: unknown, expected: CliExpenseRateioInput["apportionments"]) {
  return Array.isArray(value) && value.length === expected.length && expected.every(row => (
    value.some(saved => saved?.resultCenterId === row.resultCenterId && saved?.percentage === row.percentageBasisPoints / 100)
  ));
}

function documentConfirmationOptions(): ConfirmedInboxDocumentInput {
  const fiscalKind = option("fiscal-kind");
  if (fiscalKind && !["das", "dare", "darf", "dctfweb", "municipal_tax"].includes(fiscalKind)) throw new PaymentCliError("Natureza da guia inválida.");
  const fiscalIdentity = fiscalKind ? {
    documentKind: fiscalKind as "das" | "dare" | "darf" | "dctfweb" | "municipal_tax",
    collectorName: requireOption("collector-name"),
    taxpayerName: requireOption("taxpayer-name"),
    taxpayerTaxId: requireOption("taxpayer-tax-id").replace(/\D/g, ""),
  } : undefined;
  return {
    amountCents: Number(requireOption("amount-cents")),
    dueDate: requireOption("due-date"),
    competence: requireOption("competence"),
    barcode: requireOption("barcode").replace(/\D/g, ""),
    supplierName: requireOption("supplier-name"),
    supplierTaxId: option("supplier-tax-id").replace(/\D/g, "") || null,
    ...(fiscalIdentity ? { fiscalIdentity } : {}),
  };
}

function help() {
  stdout.write(`Uso:
  npx tsx scripts/financial/coala-authenticated-payment.mts login [--email EMAIL] [--google]
  npx tsx scripts/financial/coala-authenticated-payment.mts rep-p-signer-status --email EMAIL
  npx tsx scripts/financial/coala-authenticated-payment.mts session --email EMAIL --memory-session NOME [--minutes 30] [--google]
  npx tsx scripts/financial/coala-authenticated-payment.mts find --email EMAIL --query TEXTO --view work|identified [--cursor CURSOR]
  npx tsx scripts/financial/coala-authenticated-payment.mts inspect --email EMAIL --id INBOX_ID
  npx tsx scripts/financial/coala-authenticated-payment.mts analyze --email EMAIL --id INBOX_ID
  npx tsx scripts/financial/coala-authenticated-payment.mts pepper-review-approve --email EMAIL --id INBOX_ID --manifest JSON --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts recognize-expense-boleto --email EMAIL --id INBOX_ID --expense-id EXPENSE_ID --request-id REQUEST_ID --sha256 HASH [--installment-number N] [--confirm-inbox-treatment]
  npx tsx scripts/financial/coala-authenticated-payment.mts link-forecast --email EMAIL --id INBOX_ID --provision-id EXPENSE_ID --amount-cents CENTAVOS --due-date AAAA-MM-DD --competence AAAA-MM --barcode CODIGO_COMPLETO --supplier-name NOME [--supplier-tax-id CNPJ] [--fiscal-kind das|dare|darf|dctfweb|municipal_tax --collector-name NOME --taxpayer-name NOME --taxpayer-tax-id CNPJ] [--account-allocations-file JSON] --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts link-expense --email EMAIL --id INBOX_ID --expense-id EXPENSE_ID --account-plan-id CONTA --result-center-id CENTRO --amount-cents CENTAVOS --due-date AAAA-MM-DD --competence AAAA-MM --barcode CODIGO_COMPLETO --supplier-name NOME [--supplier-tax-id CNPJ] [--fiscal-kind das|dare|darf|dctfweb|municipal_tax --collector-name NOME --taxpayer-name NOME --taxpayer-tax-id CNPJ] [--apportionments-file JSON] --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts create-dare-expense --email EMAIL --id INBOX_ID --manifest JSON --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts expense-create --email EMAIL --manifest JSON --dry-run
  npx tsx scripts/financial/coala-authenticated-payment.mts expense-create --email EMAIL --manifest JSON --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts expense-rateio --email EMAIL --manifest JSON --dry-run|--confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts reconcile-vivo --email EMAIL --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts document --email EMAIL --collection expenses|bankPaymentRequests|transactions --id ID
  npx tsx scripts/financial/coala-authenticated-payment.mts expense-invoices --email EMAIL --expense-id ID
  npx tsx scripts/financial/coala-authenticated-payment.mts expense-invoice-download --email EMAIL --expense-id ID --message-id ID --file-id ID --output-dir DIRETORIO_PRIVADO
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-document-download --email EMAIL --id ORDER_ID --document-index N --expected-sha256 HASH --output-dir DIRETORIO_PRIVADO
  npx tsx scripts/financial/coala-authenticated-payment.mts lookup --email EMAIL --kind expense-amount|expense-supplier|expense-purchase-order|expense-due-date|expense-account|expense-account-center|expense-unit-month|expense-center-due-month --value VALOR
  npx tsx scripts/financial/coala-authenticated-payment.mts catalog-product-rename --email EMAIL --manifest ARQUIVO_PRIVADO --journal-dir DIRETORIO_PRIVADO --dry-run|--apply
  npx tsx scripts/financial/coala-authenticated-payment.mts catalog-product-create --email EMAIL --manifest ARQUIVO_PRIVADO --journal-dir DIRETORIO_PRIVADO --dry-run|--apply
  npx tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind entity-document|entity-name|purchase-supplier|purchase-supplier-name|purchase-invoice-key --value VALOR
  npx tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind catalog-product-barcode|catalog-product-brand|catalog-product-brands|catalog-product-name-prefix|catalog-product-legacy-name-prefix|catalog-product-base|catalog-product-id|catalog-base-name-prefix|catalog-base-id|catalog-category-id --value VALOR [--limit 10] [--cursor CURSOR]
  npx tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind catalog-purchase-history-product|catalog-purchase-history-base|catalog-purchase-order-id --value ID [--limit 10] [--cursor CURSOR]
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-items --email EMAIL --id ORDER_ID
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-options --email EMAIL
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-categories --email EMAIL
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-units --email EMAIL
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-catalog-search --email EMAIL --query TEXTO
  npx tsx scripts/financial/coala-authenticated-payment.mts supplier-create --email EMAIL --manifest JSON --confirm-financial-actions
  supplier-create sem CPF exige identityKind operator_declared_person no manifesto e --operator-declared-person; documento bruto inválido é rejeitado.
  npx tsx scripts/financial/coala-authenticated-payment.mts supplier-pix-profile --email EMAIL --supplier-entity-id ID --manifest JSON --operator-declared-person --confirm-financial-actions
  O manifesto do perfil inclui pixKey, pixKeyType phone|email|random, identityKind operator_declared_person, purpose occasional_work, declarationConfirmed true e expectedName. O CLI não imprime a chave.
  expense-create com operatorDeclaredPerson no manifesto exige --operator-declared-person; use declarationFingerprint e destinationHash do perfil.
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-create --email EMAIL --manifest JSON --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-fiscal-link --email EMAIL --id ORDER_ID --manifest JSON --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-confirm --email EMAIL --id ORDER_ID --invoice-access-key CHAVE_OU_--commercial-order NUMERO --expected-total-cents MERCADORIA_CENTAVOS --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-sync-expense --email EMAIL --id ORDER_ID --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts purchase-document-attach --email EMAIL --id ORDER_ID --receipt-id RECEIPT_ID --role danfe|boletos --file PDF --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts expense-boleto-attach --email EMAIL --expense-id EXPENSE_ID --installment-number N --file PDF --amount-cents CENTAVOS --due-date AAAA-MM-DD --competence-month AAAA-MM --beneficiary-document CNPJ --document-reference REFERENCIA --barcode CODIGO --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts expense-boleto-prepare --email EMAIL --expense-id EXPENSE_ID --installment-number N --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD --beneficiary-document CNPJ --barcode CODIGO --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts supplier-pix-prepare|supplier-pix-authorize|supplier-pix-send --email EMAIL --expense-id ID [--installment-number N] --supplier-entity-id ID --beneficiary-document CPF_OU_CNPJ --competence-month AAAA-MM --amount-cents CENTAVOS --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts supplier-pix-record-check --email EMAIL --id REQUEST_ID --confirm-inter-not-found
  Para PF declarada, substitua --beneficiary-document por --operator-declared-person --scheduled-for AAAA-MM-DD em cada etapa. Para Pix documental, --scheduled-for é opcional; pedidos legados sem data seguem imediatos.
  supplier-pix-prepare aceita --previous-paid-request-id ID e --preserve-boleto para cobrança histórica PJ; compra NF PJ/Pix PF exige --invoice-access-key CHAVE --indication-reason MOTIVO --indication-evidence EVIDENCIA.
  npx tsx scripts/financial/coala-authenticated-payment.mts requests --email EMAIL --amount-cents CENTAVOS
  npx tsx scripts/financial/coala-authenticated-payment.mts status --email EMAIL --id REQUEST_ID
  npx tsx scripts/financial/coala-authenticated-payment.mts refresh --email EMAIL --id REQUEST_ID
  npx tsx scripts/financial/coala-authenticated-payment.mts cancel-replace --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --current-scheduled-for AAAA-MM-DD --scheduled-for AAAA-MM-DD --beneficiary-document CNPJ --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts salary-pix-replace|salary-pix-authorize|salary-pix-send --email EMAIL --previous-id ORIGINAL --expense-id EXPENSE_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts inter-statement-review --email EMAIL [--conflict-counts]
  npx tsx scripts/financial/coala-authenticated-payment.mts pepper-recurring-evidence --email EMAIL --previous-id INBOX_ID --current-id INBOX_ID
  npx tsx scripts/financial/coala-authenticated-payment.mts inter-credit-list --email EMAIL --batch-id ID [--cursor CURSOR]
  npx tsx scripts/financial/coala-authenticated-payment.mts inter-credit-preview --email EMAIL --batch-id ID --statement-id ID
  npx tsx scripts/financial/coala-authenticated-payment.mts inter-credit-confirm --email EMAIL --batch-id ID --statement-id ID --preview HASH --reason MOTIVO --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts inter-credit-resume --email EMAIL --batch-id ID --confirm-financial-actions
  npx tsx scripts/financial/coala-authenticated-payment.mts replacement-preflight --email EMAIL --id REQUEST_ID --scheduled-for AAAA-MM-DD
  npx tsx scripts/financial/coala-authenticated-payment.mts prepare --email EMAIL --id INBOX_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD [--beneficiary-document CNPJ] --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO
  npx tsx scripts/financial/coala-authenticated-payment.mts authorize --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD [--beneficiary-document CPF_OU_CNPJ] --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO
  npx tsx scripts/financial/coala-authenticated-payment.mts send --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD [--beneficiary-document CPF_OU_CNPJ] --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO
  npx tsx scripts/financial/coala-authenticated-payment.mts retry-send --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD [--beneficiary-document CPF_OU_CNPJ] --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO
  npx tsx scripts/financial/coala-authenticated-payment.mts adjust-overdue --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --settlement-amount-cents CENTAVOS --late-charge-cents CENTAVOS --scheduled-for AAAA-MM-DD --beneficiary-document CNPJ --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO --source-attachment-id ANEXO_ID --source-attachment-sha256 SHA256
  npx tsx scripts/financial/coala-authenticated-payment.mts send-adjusted --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --settlement-amount-cents CENTAVOS --late-charge-cents CENTAVOS --scheduled-for AAAA-MM-DD --beneficiary-document CNPJ --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO --source-attachment-id ANEXO_ID --source-attachment-sha256 SHA256

O login por senha pede a senha diretamente no terminal e guarda a sessão renovável no Chaves do macOS.
Adicione --temporary-session aos demais comandos para pedir a senha no terminal e usar uma sessão apenas em memória, sem ler ou gravar o Chaves.
Para Google, faça login --email EMAIL --google. A pessoa autoriza no Google, e a CLI guarda sua sessão renovável no Chaves. Nos próximos comandos, use --email EMAIL para renovação automática.
As opções temporárias são session --email EMAIL --memory-session NOME --google ou --temporary-session --google. A sessão em memória dura até 60 minutos.
Use --memory-session NOME para reutilizar, sem novo prompt, uma sessão iniciada pelo comando session.
  npx tsx scripts/financial/coala-authenticated-payment.mts prepare-pix --email EMAIL --id INBOX_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD --expense-id EXPENSE_ID --pix-file ARQUIVO
  npx tsx scripts/financial/coala-authenticated-payment.mts authorize|send --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD --expense-id EXPENSE_ID --pix-payload-sha256 SHA256
prepare-pix aceita somente a guia do FGTS Digital (QR dinâmico da Caixa); o SHA-256 devolvido identifica a ordem em authorize e send.
--beneficiary-document só pode ser omitido em guia de arrecadação de órgão público (DARF, DAS), cujo valor é conferido pelo próprio código.
Autorizar no Coala e enviar ao Inter são comandos separados. A aprovação final no Inter continua separada.
`);
}

async function hiddenPassword() {
  return readHiddenPassword({ input: stdin, output: stdout, setEcho: setTerminalEcho });
}

async function loginEmail() {
  const supplied = option("email");
  if (supplied) return supplied.toLowerCase();
  if (!stdin.isTTY) throw new PaymentCliError("Informe --email ou execute login em um terminal interativo.");
  const reader = createInterface({ input: stdin, output: stdout });
  try {
    return (await reader.question("E-mail da conta Coala: ")).trim().toLowerCase();
  } finally {
    reader.close();
  }
}

function keychain(command: "read" | "write" | "replace", email: string, token?: string) {
  const result = spawnSync("/usr/bin/swift", [
    "-module-cache-path", join(tmpdir(), "coala-swift-module-cache"),
    KEYCHAIN_HELPER, command, email,
  ], {
    encoding: "utf8",
    input: command === "read" ? undefined : token,
    maxBuffer: 8192,
    timeout: 120_000,
  });
  if (result.status !== 0) {
    const status = result.stderr?.match(/\(código (-?\d+):/)?.[1];
    const diagnostic = status ? `O Chaves recusou a operação (código ${status}). Confira a autorização no macOS.` : undefined;
    const timeout = result.error && "code" in result.error && result.error.code === "ETIMEDOUT";
    throw new PaymentCliError(diagnostic || (timeout ? "O Chaves demorou a responder; confira se há uma janela de autorização do macOS aberta." : (command === "read"
      ? "Sessão não encontrada ou acesso negado pelo Chaves. Faça login novamente."
      : "Não foi possível guardar a sessão no Chaves do macOS.")));
  }
  return command === "read" || command === "replace" ? result.stdout.trim() : "";
}

async function firebasePost(url: string, body: string, contentType: string) {
  const response = await paymentCliFetch(url, { method: "POST", headers: { "Content-Type": contentType }, body });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    const message = payload?.error?.message;
    const code = typeof message === "string" ? message.split(" : ")[0] : undefined;
    const knownCodes = new Set([
      "INVALID_LOGIN_CREDENTIALS", "INVALID_PASSWORD", "EMAIL_NOT_FOUND", "USER_DISABLED",
      "TOO_MANY_ATTEMPTS_TRY_LATER", "OPERATION_NOT_ALLOWED", "API_KEY_INVALID",
      "INVALID_ID_TOKEN", "TOKEN_EXPIRED", "INVALID_REFRESH_TOKEN",
    ]);
    const reason = code && knownCodes.has(code) ? ` ${code}.` : "";
    throw new PaymentCliError(`Autenticação Firebase recusada (HTTP ${response.status}).${reason}`);
  }
  return paymentCliJson<Record<string, unknown>>(response);
}

async function coalaGet(token: string) {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/payment-requests`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
  });
  if (!response.ok) throw new PaymentCliError(`O Coala recusou a consulta autenticada (HTTP ${response.status}).`);
  const body = await paymentCliJson<{ requests?: Array<Record<string, unknown>> }>(response);
  if (!Array.isArray(body?.requests)) throw new PaymentCliError("O Coala não retornou uma lista válida de solicitações.");
  return body.requests;
}

async function coalaRead(token: string, path: string, extraHeaders?: Record<string, string>) {
  const response = await paymentCliFetch(`${COALA_URL}${path}`, {
    headers: { ...extraHeaders, Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new PaymentCliError(`O Coala recusou a consulta (HTTP ${response.status}). Nenhuma ação financeira foi feita.`);
  return paymentCliJson<Record<string, unknown>>(response);
}

async function coalaPost(token: string, id: string, action: "authorize" | "submit" | "refresh") {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/payment-requests/${encodeURIComponent(id)}/${action}`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
  });
  if (!response.ok) throw new PaymentCliError(`O Coala não confirmou ${action} (HTTP ${response.status}). O resultado pode ser incerto; consulte o status antes de tentar novamente.`);
  const body = await paymentCliJson<{ request?: Record<string, unknown> }>(response);
  if (body?.request?.id !== id) throw new PaymentCliError(`O Coala não confirmou a solicitação esperada após ${action}. Consulte o status; não repita o comando automaticamente.`);
  return body.request;
}

async function coalaCancelAndReplace(token: string, id: string, scheduledFor: string) {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/payment-requests/${encodeURIComponent(id)}/cancel-and-replace`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ scheduledFor, confirmed: true }),
    cache: "no-store",
  });
  if (!response.ok) throw new PaymentCliError(await readPublicPaymentFailure(response, "replacement"));
  const body = await paymentCliJson<{ request?: Record<string, unknown> }>(response);
  if (!body.request || body.request.supersedesPaymentRequestId !== id) {
    throw new PaymentCliError("O Coala não confirmou a versão substituta esperada. Consulte o status; não repita automaticamente.");
  }
  return body.request;
}

async function coalaAuthorizeOverdueRevision(token: string, id: string, input: Record<string, unknown>) {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/payment-requests/${encodeURIComponent(id)}/authorize`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  if (!response.ok) throw new PaymentCliError(`O Coala não confirmou a revisão do boleto vencido (HTTP ${response.status}). Consulte o status antes de tentar novamente.`);
  const body = await paymentCliJson<{ request?: Record<string, unknown> }>(response);
  if (body?.request?.id !== id) throw new PaymentCliError("O Coala não confirmou a solicitação revisada esperada. Consulte o status; não repita o comando automaticamente.");
  return body.request;
}

async function coalaPrepareInbox(token: string, id: string, input: {
  scheduledFor: string;
  beneficiaryDocument: string;
  barcode: string;
}) {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/payment`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      scheduledFor: input.scheduledFor,
      barcode: input.barcode,
      ...(input.beneficiaryDocument ? { beneficiaryDocument: input.beneficiaryDocument } : {}),
    }),
  });
  if (!response.ok) throw new PaymentCliError(`O Coala não confirmou a preparação (HTTP ${response.status}). O resultado pode ser incerto; consulte a cobrança antes de tentar novamente.`);
  const body = await paymentCliJson<{ request?: Record<string, unknown> }>(response);
  if (!body?.request || typeof body.request !== "object") {
    throw new PaymentCliError("O Coala não confirmou a solicitação esperada após preparar. Consulte a cobrança; não repita o comando automaticamente.");
  }
  return body.request;
}

async function coalaAttachExpenseBoleto(token: string, expenseId: string, input: ReturnType<typeof expenseBoletoSchema.parse>, filePath: string) {
  if (!filePath.toLowerCase().endsWith(".pdf")) throw new PaymentCliError("Informe um arquivo PDF de boleto.");
  const bytes = await readFile(filePath).catch(() => { throw new PaymentCliError("Não foi possível ler o PDF informado."); });
  if (!bytes.length || bytes.length > 10 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== "%PDF-") throw new PaymentCliError("Envie um PDF válido de até 10 MB.");
  const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
  const form = new FormData();
  form.set("file", new File([bytes], basename(filePath), { type: "application/pdf" }));
  for (const [key, value] of Object.entries(input)) form.set(key, String(value));
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/expenses/${encodeURIComponent(expenseId)}/boleto`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form,
  });
  if (!response.ok) throw new PaymentCliError(`O Coala recusou o vínculo do boleto (HTTP ${response.status}). Confira a despesa antes de tentar novamente.`);
  const result = await paymentCliJson<{ attached?: unknown; sha256?: unknown; filename?: unknown }>(response);
  if (result.attached !== true || result.sha256 !== expectedSha256) throw new PaymentCliError("O Coala não confirmou o mesmo PDF após o vínculo. Consulte a despesa; não repita automaticamente.");
  return result;
}

async function coalaPrepareExpenseBoleto(token: string, expenseId: string, installmentNumber: number, scheduledFor: string) {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/expenses/${encodeURIComponent(expenseId)}/boleto/payment`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ scheduledFor, installmentNumber, confirmed: true }),
  });
  if (!response.ok) throw new PaymentCliError(`O Coala recusou a preparação da parcela (HTTP ${response.status}). Consulte a despesa antes de tentar novamente.`);
  const body = await paymentCliJson<{ request?: Record<string, unknown> }>(response);
  if (!body.request) throw new PaymentCliError("O Coala não confirmou a solicitação da parcela. Consulte a despesa; não repita automaticamente.");
  return body.request;
}

async function jsonFile(path: string) {
  const raw = await readFile(path, "utf8").catch(() => { throw new PaymentCliError("Não foi possível ler o manifesto JSON."); });
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new PaymentCliError("O manifesto JSON é inválido.");
  }
}

function purchaseId(value: string, label = "compra") {
  if (!/^[a-zA-Z0-9_-]{1,170}$/.test(value)) throw new PaymentCliError(`ID de ${label} inválido.`);
  return value;
}

async function coalaPurchaseGet(token: string, path: string) {
  const response = await paymentCliFetch(`${COALA_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error",
  });
  if (!response.ok) throw new PaymentCliError(`O Coala recusou a conferência da compra (HTTP ${response.status}). Nenhuma nova ação foi feita.`);
  return paymentCliJson<Record<string, unknown>>(response);
}

async function coalaPurchaseWrite(token: string, path: string, method: "POST" | "PATCH", body?: Record<string, unknown>) {
  const response = await paymentCliFetch(`${COALA_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store", redirect: "error",
  });
  if (!response.ok) throw new PaymentCliError(`O Coala não confirmou a alteração da compra (HTTP ${response.status}). Confira o pedido antes de tentar novamente.`);
  return paymentCliJson<Record<string, unknown>>(response);
}

async function createPurchase(token: string, input: PurchaseRegistration) {
  const result = await coalaPurchaseWrite(token, "/api/purchasing/orders", "POST", purchaseCreatePayload(input));
  const id = typeof result.id === "string" ? purchaseId(result.id) : "";
  if (!id) throw new PaymentCliError("O Coala não confirmou o identificador da compra. Consulte pelo fornecedor antes de tentar novamente.");
  const order = await coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(id)}`);
  assertPurchaseSnapshot(order, input);
  if (order.status !== "created") throw new PaymentCliError("A compra criada não ficou em revisão. Não confirme sem conferir o pedido.");
  return { id, status: order.status };
}

async function linkPurchaseFiscal(token: string, id: string, expectedTotalCents: number, input: ReturnType<typeof purchaseFiscalSchema.parse>) {
  const before = await coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(id)}`);
  if (before.status !== "created" && before.status !== "confirmed") throw new PaymentCliError("A compra não está apta para vínculo fiscal.");
  const separateFreightCents = before.freightPaymentMode === "separate" ? Math.round(Number(before.deliveryFee ?? 0) * 100) : 0;
  if (Math.round(Number(before.totalEstimated) * 100) - separateFreightCents !== expectedTotalCents || expectedTotalCents !== input.totalCents) {
    throw new PaymentCliError("O total do pedido difere do total confirmado da nota.");
  }
  const issuers = await mainLookupDocs(token, "entity-document", input.supplierDocument);
  if (!issuers.some((entity) => entity.id === before.supplierId)) {
    throw new PaymentCliError("O emitente da nota diverge do fornecedor cadastrado do pedido.");
  }
  if (before.invoiceAccessKey) {
    if (before.invoiceAccessKey !== input.invoiceAccessKey || before.invoiceNumber !== input.invoiceNumber) {
      throw new PaymentCliError("O pedido já possui outra chave de NF-e.");
    }
    return { id, invoiceNumber: before.invoiceNumber, invoiceAccessKey: before.invoiceAccessKey };
  }
  await coalaPurchaseWrite(token, `/api/purchasing/orders/${encodeURIComponent(id)}`, "PATCH", purchaseFiscalPatch(input));
  const after = await coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(id)}`);
  if (after.invoiceAccessKey !== input.invoiceAccessKey || after.invoiceNumber !== input.invoiceNumber) {
    throw new PaymentCliError("O Coala não confirmou a mesma NF-e após o vínculo. Consulte o pedido; não repita automaticamente.");
  }
  return { id, invoiceNumber: after.invoiceNumber, invoiceAccessKey: after.invoiceAccessKey };
}

async function syncPurchaseExpense(token: string, id: string) {
  const order = await coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(id)}`);
  if (order.status !== "confirmed") throw new PaymentCliError("Confirme a compra antes de criar a despesa vinculada.");
  const result = await coalaPurchaseWrite(token, `/api/purchasing/orders/${encodeURIComponent(id)}/sync-expense`, "POST");
  const expenseId = typeof result.expenseId === "string" ? purchaseId(result.expenseId, "despesa") : "";
  if (!expenseId) throw new PaymentCliError("A sincronização não confirmou o identificador da despesa. Consulte pelo pedido; não repita automaticamente.");
  const expense = await coalaRead(token, paymentReadPath({ command: "document", collection: "expenses", id: expenseId }));
  const doc = expense.doc as Record<string, unknown> | undefined;
  const billing = doc?.billingIdentity as Record<string, unknown> | undefined;
  const fiscal = order.fiscal as Record<string, unknown> | undefined;
  const issuer = normalizeBrazilianDocument(String(fiscal?.issuerCnpj ?? fiscal?.supplierDocument ?? ""));
  const separateFreightCents = order.freightPaymentMode === "separate" ? Math.round(Number(order.deliveryFee ?? 0) * 100) : 0;
  const expectedGoodsCents = Math.round(Number(order.totalEstimated) * 100) - separateFreightCents;
  if (!doc || doc.purchaseOrderId !== id || doc.supplierId !== order.supplierId
    || doc.unitId !== order.destinationKioskId || !validBrazilianTaxId(billing?.supplierTaxId)
    || (issuer && normalizeBrazilianDocument(String(billing?.supplierTaxId)) !== issuer)
    || Math.round(Number(doc.totalValue) * 100) !== expectedGoodsCents
    || doc.paymentMethod !== (order.paymentCondition === "installments" ? "installments" : "single")) {
    throw new PaymentCliError("A despesa retornada diverge do fornecedor, unidade, valor ou forma de pagamento do pedido.");
  }
  return { expenseId, status: doc.status, installments: doc.installments };
}

async function confirmPurchase(token: string, id: string, invoiceAccessKey: string | null, expectedTotalCents: number, commercialOrder: string | null) {
  const order = await coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(id)}`);
  const itemsResponse = await paymentCliFetch(`${COALA_URL}/api/purchasing/orders/${encodeURIComponent(id)}/items`, {
    headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error",
  });
  if (!itemsResponse.ok) throw new PaymentCliError("Não foi possível conferir os itens da compra. Nenhuma confirmação foi feita.");
  const items = await paymentCliJson<Array<Record<string, unknown>>>(itemsResponse);
  const separateFreightCents = order.freightPaymentMode === "separate" ? Math.round(Number(order.deliveryFee ?? 0) * 100) : 0;
  if (order.status !== "created" || (invoiceAccessKey ? order.invoiceAccessKey !== invoiceAccessKey : !commercialOrder || order.externalOrderNumber !== commercialOrder)
    || items.length === 0
    || Math.round(Number(order.totalEstimated) * 100) - separateFreightCents !== expectedTotalCents
    || Math.round(items.reduce((sum, item) => sum + Number(item.totalOrdered ?? 0), 0) * 100) !== expectedTotalCents) {
    throw new PaymentCliError("A compra diverge da nota confirmada. Nenhuma confirmação foi feita.");
  }
  const result = await coalaPurchaseWrite(token, `/api/purchasing/orders/${encodeURIComponent(id)}/confirm`, "POST");
  const receiptId = typeof result.receiptId === "string" ? purchaseId(result.receiptId, "recebimento") : "";
  if (!receiptId) throw new PaymentCliError("A confirmação não retornou o recebimento esperado. Consulte o pedido; não confirme novamente.");
  const [confirmed, receipt] = await Promise.all([
    coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(id)}`),
    coalaPurchaseGet(token, `/api/purchasing/receipts/${encodeURIComponent(receiptId)}`),
  ]);
  if (confirmed.status !== "confirmed" || receipt.purchaseOrderId !== id || receipt.status !== "awaiting_delivery") {
    throw new PaymentCliError("A compra foi alterada, mas o estado do recebimento exige conferência manual. Não repita a confirmação.");
  }
  const expense = await syncPurchaseExpense(token, id);
  const taskResponse = await paymentCliFetch(`${COALA_URL}/api/tasks/purchase-receipt-sync`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      receiptId, purchaseOrderId: id, supplierId: String(confirmed.supplierId ?? ""),
      supplierName: String(confirmed.supplierName ?? ""), status: "awaiting_delivery",
      receiptMode: "future_delivery", expectedDate: String(confirmed.estimatedReceiptDate ?? confirmed.paymentDueDate ?? ""),
      notes: typeof confirmed.notes === "string" ? confirmed.notes : undefined,
    }),
  });
  return { id, status: confirmed.status, receiptId, receiptStatus: receipt.status, expenseId: expense.expenseId, taskSynced: taskResponse.ok };
}

async function attachPurchaseDocument(token: string, orderId: string, receiptId: string, role: "danfe" | "boletos", filePath: string) {
  const [order, receipt] = await Promise.all([
    coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(orderId)}`),
    coalaPurchaseGet(token, `/api/purchasing/receipts/${encodeURIComponent(receiptId)}`),
  ]);
  if (order.status !== "confirmed" || receipt.purchaseOrderId !== orderId || receipt.status !== "awaiting_delivery") {
    throw new PaymentCliError("O documento não corresponde a uma compra confirmada aguardando recebimento.");
  }
  const bytes = await readFile(filePath).catch(() => { throw new PaymentCliError("Não foi possível ler o PDF informado."); });
  if (!bytes.length || bytes.length > 10 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== "%PDF-") throw new PaymentCliError("Envie um PDF válido de até 10 MB.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const form = new FormData();
  form.set("kind", "purchase-receipt");
  form.set("targetId", receiptId);
  form.set("file", new File([bytes], basename(filePath), { type: "application/pdf" }));
  const upload = await paymentCliFetch(`${COALA_URL}/api/uploads/operations`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form,
  });
  if (!upload.ok) throw new PaymentCliError(`O Coala recusou o documento da compra (HTTP ${upload.status}). Confira o recebimento antes de tentar novamente.`);
  const stored = await paymentCliJson<{ url?: unknown; path?: unknown }>(upload);
  if (typeof stored.url !== "string" || typeof stored.path !== "string") throw new PaymentCliError("O upload não confirmou o documento esperado. Consulte o recebimento; não repita automaticamente.");
  const existing = Array.isArray(order.fiscalDocuments) ? order.fiscalDocuments.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const item = entry as Record<string, unknown>;
    return (item.role === "danfe" || item.role === "boletos") && typeof item.url === "string" && typeof item.path === "string"
      ? [{ role: item.role, url: item.url, path: item.path, filename: String(item.filename ?? "documento.pdf"), sha256: String(item.sha256 ?? "") }]
      : [];
  }) : [];
  const document = { role, url: stored.url, path: stored.path, filename: basename(filePath), sha256 };
  const fiscalDocuments = [...existing.filter((item) => item.role !== role), document];
  await coalaPurchaseWrite(token, `/api/purchasing/orders/${encodeURIComponent(orderId)}`, "PATCH", {
    fiscalDocuments,
    ...(role === "danfe" ? { documentUrl: stored.url } : { boletoDocumentUrl: stored.url }),
  });
  const after = await coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(orderId)}`);
  const confirmed = Array.isArray(after.fiscalDocuments) && after.fiscalDocuments.some((entry) =>
    entry && typeof entry === "object" && !Array.isArray(entry) && (entry as Record<string, unknown>).role === role
      && (entry as Record<string, unknown>).sha256 === sha256);
  if (!confirmed) throw new PaymentCliError("O PDF foi armazenado, mas o vínculo no pedido não foi confirmado. Confira antes de tentar novamente.");
  return { orderId, receiptId, role, sha256 };
}

async function mainLookupDocs(token: string, kind: string, value: string) {
  const structuredQuery = mainPaymentLookupQuery(kind, value);
  const response = await paymentCliFetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseClientConfig.projectId)}/databases/coala/documents:runQuery`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ structuredQuery }), redirect: "error", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new PaymentCliError(`Consulta limitada do cadastro principal recusada (HTTP ${response.status}). Nenhuma escrita foi feita.`);
  const rows = await paymentCliJson<Array<{ document?: { name: string; fields: Record<string, Record<string, unknown>> } }>>(response);
  return rows.flatMap((row) => row.document ? [{
    ...(decodeFirestoreValue({ mapValue: { fields: row.document.fields } }) as Record<string, unknown>),
    id: row.document.name.split("/").at(-1),
  }] : []);
}

async function createSupplier(token: string, input: ReturnType<typeof supplierEntitySchema.parse>) {
  const existing = input.document ? await mainLookupDocs(token, "entity-document", input.document) : [];
  if (existing.length) throw new PaymentCliError("Já existe cadastro com esse CPF/CNPJ. Use o cadastro encontrado; nenhuma criação foi feita.");
  const formattedDocument = !input.document ? "" : input.type === "pessoa_fisica"
    ? `${input.document.slice(0, 3)}.${input.document.slice(3, 6)}.${input.document.slice(6, 9)}-${input.document.slice(9)}`
    : `${input.document.slice(0, 2)}.${input.document.slice(2, 5)}.${input.document.slice(5, 8)}/${input.document.slice(8, 12)}-${input.document.slice(12)}`;
  const address = input.address
    ? { ...input.address, zipCode: `${input.address.zipCode.slice(0, 5)}-${input.address.zipCode.slice(5)}` }
    : undefined;
  const { identityKind: _identityKind, ...registryInput } = input;
  const result = await coalaPurchaseWrite(token, "/api/registry/entities", "POST", {
    ...registryInput,
    document: formattedDocument,
    ...(input.type === "pessoa_juridica" ? { cnpj: input.document, razao_social: input.name, nome_fantasia: input.fantasyName } : {}),
    ...(address ? { address } : {}),
    status: "active",
  });
  const id = typeof result.id === "string" ? purchaseId(result.id, "fornecedor") : "";
  if (!id) throw new PaymentCliError("O cadastro não retornou o fornecedor esperado. Consulte pelo CPF/CNPJ antes de tentar novamente.");
  const stored = await coalaPurchaseGet(token, `/api/registry/entities/${encodeURIComponent(id)}`);
  const storedDocument = String(stored.documentNormalized ?? stored.cnpj ?? stored.document ?? "").replace(/\D/g, "");
  if (storedDocument !== input.document || stored.name !== input.name || stored.type !== input.type) {
    throw new PaymentCliError("O Coala não confirmou o mesmo fornecedor após o cadastro. Consulte pelo CPF/CNPJ; não repita automaticamente.");
  }
  return { id, name: stored.name, fantasyName: stored.fantasyName, document: formattedDocument };
}

function normalizeSearch(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

async function purchaseCatalogSearch(token: string, query: string) {
  const needle = normalizeSearch(query.trim());
  if (needle.length < 3 || needle.length > 80) throw new PaymentCliError("Busca de catálogo exige de 3 a 80 caracteres.");
  const resources = ["products", "base-products", "operational-categories"] as const;
  const results = await Promise.all(resources.map(async (resource) => {
    const response = await paymentCliFetch(`${COALA_URL}/api/registry/${resource}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw new PaymentCliError(`O Coala recusou a leitura do catálogo ${resource} (HTTP ${response.status}).`);
    const rows = await paymentCliJson<Array<Record<string, unknown>>>(response);
    const keys = resource === "operational-categories"
      ? ["id", "name", "destination", "active"]
      : ["id", "baseProductId", "baseName", "name", "brand", "packageSize", "packageType", "unit", "multiplo_caixa", "rotulo_caixa", "operationalCategoryId", "operationalCategoryName", "isArchived"];
    return rows.filter((row) => normalizeSearch([row.name, row.baseName, row.brand, row.packageType].join(" ")).includes(needle))
      .slice(0, 25)
      .map((row) => Object.fromEntries(keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]])));
  }));
  return { products: results[0], baseProducts: results[1], operationalCategories: results[2], coverage: "Busca textual local sobre os catálogos devolvidos pelas APIs autenticadas; máximo de 25 correspondências por catálogo." };
}

async function coalaAnalyzeInbox(token: string, id: string) {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/analyze`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
  });
  if (!response.ok) throw new PaymentCliError(`O Coala recusou a análise (HTTP ${response.status}). Nenhuma conciliação foi feita.`);
  return paymentCliJson<Record<string, unknown>>(response);
}

async function coalaLinkInbox(token: string, id: string, input: Record<string, unknown>) {
  const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/link`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input), cache: "no-store",
  });
  if (!response.ok) throw new PaymentCliError(`O Coala recusou a conciliação (HTTP ${response.status}). Nenhuma ordem de pagamento foi enviada.`);
  return paymentCliJson<Record<string, unknown>>(response);
}

function inspectMessage(payload: Record<string, unknown>) {
  const message = payload.message;
  if (!message || typeof message !== "object" || Array.isArray(message)) throw new PaymentCliError("O Coala não retornou a cobrança esperada.");
  return message as Record<string, unknown>;
}

export function existingExpenseLinkInput(message: Record<string, unknown>): Record<string, unknown> | undefined {
  const suggestion = message.existingExpenseSuggestion;
  if (!suggestion || typeof suggestion !== "object" || Array.isArray(suggestion)) return undefined;
  const candidate = suggestion as Record<string, unknown>;
  if (candidate.status !== "suggested" || typeof candidate.expenseId !== "string" || !candidate.expenseId) return undefined;
  const installmentNumber = candidate.installmentNumber;
  return typeof installmentNumber === "number" && Number.isSafeInteger(installmentNumber) && installmentNumber > 0
    ? { expenseId: candidate.expenseId, installmentNumber }
    : { expenseId: candidate.expenseId };
}

async function linkInboxAfterAnalysis(token: string, id: string, message: Record<string, unknown>) {
  const input = existingExpenseLinkInput(message);
  if (!input) {
    throw new PaymentCliError(`A fatura ${id} não tem uma sugestão única de despesa para vínculo automático. Faça a conferência documental no Coala; nenhuma ordem de pagamento foi criada.`);
  }
  try {
    await coalaLinkInbox(token, id, input);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("(HTTP 409)")) throw error;
    const current = inspectMessage(await coalaRead(token, paymentReadPath({ command: "inspect", id })));
    if (current.linkedExpenseId) return current;
    throw new PaymentCliError(`A fatura ${id} mudou durante a conciliação e exige nova conferência no Coala. Nenhuma ordem de pagamento foi criada.`);
  }
  return inspectMessage(await coalaRead(token, paymentReadPath({ command: "inspect", id })));
}

async function reconcileVivo(token: string) {
  const items = [
    { id: "7c1c9815-0167-4132-a1c4-116c0ea8c20d", dueDate: "2026-10-25" },
    { id: "dd5b24aa-19f4-4550-a94a-83ab4e735232", dueDate: "2026-10-17" },
  ];
  const results: Array<Record<string, unknown>> = [];
  for (const item of items) {
    await coalaAnalyzeInbox(token, item.id);
    let message = inspectMessage(await coalaRead(token, paymentReadPath({ command: "inspect", id: item.id })));
    if (!message.linkedExpenseId) message = await linkInboxAfterAnalysis(token, item.id, message);
    if (!message.linkedExpenseId) throw new PaymentCliError(`A fatura ${item.id} não recebeu vínculo automático com a provisão.`);
    let request: Record<string, unknown> | undefined;
    if (message.paymentRequestId) {
      request = (await coalaGet(token)).find((row) => row.id === message.paymentRequestId);
      if (!request) throw new PaymentCliError(`A fatura ${item.id} já possui uma ordem ${String(message.paymentRequestId)}, mas ela não apareceu na consulta limitada. Nenhuma nova ordem foi criada.`);
    }
    const classification = message.classification && typeof message.classification === "object" && !Array.isArray(message.classification)
      ? message.classification as Record<string, unknown>
      : undefined;
    if (!request) {
      const barcode = String(classification?.barcode ?? "").replace(/\D/g, "");
      if (!barcode) throw new PaymentCliError(`A fatura ${item.id} foi conciliada, mas não tem linha digitável para preparar o pagamento.`);
      request = await coalaPrepareInbox(token, item.id, {
        scheduledFor: String(classification?.dueDate || item.dueDate),
        beneficiaryDocument: "02558157000405",
        barcode,
      });
    }
    if (request.status === "awaiting_financial_authorization") request = await coalaPost(token, String(request.id), "authorize");
    if (request.status === "ready_to_submit") request = await coalaPost(token, String(request.id), "submit");
    results.push({ id: item.id, expenseId: message.linkedExpenseId, paymentRequestId: request.id, status: request.status, interRequestId: request.interRequestId ?? null, bankStatus: request.bankStatus ?? null });
  }
  stdout.write(`${JSON.stringify({ results })}\n`);
}

async function login(email: string) {
  let credentials: Record<string, unknown>;
  if (process.argv.includes("--google")) {
    credentials = await authenticateGoogleSession(email);
  } else {
    let password = await hiddenPassword();
    try {
      credentials = await firebasePost(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`,
        JSON.stringify({ email, password, returnSecureToken: true }), "application/json",
      );
    } finally {
      password = "";
    }
  }
  if (String(credentials.email ?? "").toLowerCase() !== email.toLowerCase()
    || !credentials.idToken || !credentials.refreshToken) throw new PaymentCliError("O login não retornou a conta ou a sessão esperada.");
  await coalaGet(String(credentials.idToken));
  keychain("write", email, String(credentials.refreshToken));
  stdout.write("Login do Coala validado; sessão guardada no Chaves do macOS. Nenhuma senha foi gravada.\n");
}

export async function authenticateWithPassword(email: string, password: string) {
  const credentials = await firebasePost(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`,
    JSON.stringify({ email, password, returnSecureToken: true }), "application/json",
  );
  if (String(credentials.email ?? "").toLowerCase() !== email.toLowerCase()
    || !credentials.idToken) throw new PaymentCliError("O login não retornou a conta ou a sessão esperada.");
  return String(credentials.idToken);
}

async function temporaryToken(email: string) {
  if (process.argv.includes("--google")) return authenticateWithGoogle(email);
  let password = await hiddenPassword();
  try {
    return await authenticateWithPassword(email, password);
  } finally {
    password = "";
  }
}

async function renewedToken(email: string, retryIfChanged = true): Promise<string> {
  const refreshToken = keychain("read", email);
  let credentials: Record<string, unknown>;
  try {
    credentials = await firebasePost(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`,
      new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }).toString(),
      "application/x-www-form-urlencoded",
    );
  } catch (error) {
    if (retryIfChanged && keychain("read", email) !== refreshToken) return renewedToken(email, false);
    throw error;
  }
  if (!credentials.id_token || !credentials.refresh_token) throw new PaymentCliError("A renovação não retornou uma sessão válida.");
  if (String(credentials.user_id ?? "").trim() === "") throw new PaymentCliError("A renovação não retornou a identidade do usuário.");
  const account = await firebasePost(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseClientConfig.apiKey)}`,
    JSON.stringify({ idToken: credentials.id_token }),
    "application/json",
  ) as { users?: Array<{ email?: string }> };
  if (account.users?.[0]?.email?.toLowerCase() !== email) {
    throw new PaymentCliError("A sessão guardada não pertence ao e-mail informado. Faça login novamente.");
  }
  if (String(credentials.refresh_token) !== refreshToken) {
    const result = keychain("replace", email, JSON.stringify({ expected: refreshToken, replacement: credentials.refresh_token }));
    if (result === "changed" && retryIfChanged) return renewedToken(email, false);
    if (result !== "updated") throw new PaymentCliError("A sessão mudou durante a renovação. Execute o comando novamente.");
  }
  return String(credentials.id_token);
}

// Reuso interno por operações locais autorizadas; nunca imprimir o token retornado ao callback.
export async function withCoalaSession<T>(email: string, operation: (token: string) => Promise<T>): Promise<T> {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PaymentCliError("E-mail inválido.");
  return operation(await renewedToken(email.toLowerCase()));
}

async function commandToken(email: string) {
  const memorySession = option("memory-session");
  if (memorySession) {
    if (process.argv.includes("--temporary-session")) throw new PaymentCliError("Escolha sessão temporária ou sessão em memória, não ambas.");
    return tokenFromMemorySession(memorySession, email);
  }
  return process.argv.includes("--temporary-session") ? temporaryToken(email) : renewedToken(email);
}

async function serveMemorySession(email: string) {
  const name = requireOption("memory-session");
  const minutes = option("minutes") ? Number(option("minutes")) : 30;
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 60) throw new PaymentCliError("Informe --minutes entre 1 e 60.");
  const freshLogin = process.argv.includes("--google") || process.argv.includes("--temporary-session");
  const token = await (freshLogin ? temporaryToken(email) : renewedToken(email));
  await coalaGet(token);
  const session = await startMemorySessionServer({ name, email, token, ttlMs: minutes * 60_000 });
  stdout.write(`${JSON.stringify({ session: name, status: "ready", expiresAt: session.expiresAt })}\n`);
  const stop = () => void session.close();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  process.once("SIGHUP", stop);
  await session.closed;
  stdout.write(`${JSON.stringify({ session: name, status: "closed" })}\n`);
}

function printStatus(request: Record<string, unknown>) {
  const barcode = request.barcodeSnapshot as Record<string, unknown> | undefined;
  stdout.write(`${JSON.stringify({
    id: request.id, status: request.status, amount: request.amount,
    requestedSettlementAmount: request.requestedSettlementAmount ?? null,
    requestedLateChargeAmount: request.requestedLateChargeAmount ?? null,
    interMinimumAmountCents: interOverdueMinimumCents(request.lastError as { code?: string; details?: string } | null),
    submissionAttemptCount: request.submissionAttemptCount ?? null,
    sourceId: request.sourceId ?? null, expenseId: request.expenseId ?? null,
    scheduledFor: barcode?.scheduledFor ?? request.scheduledFor ?? null,
    barcodeLast8: typeof barcode?.code === "string" ? barcode.code.slice(-8) : null,
    interRequestId: request.interRequestId ?? null, bankStatus: request.bankStatus ?? null,
    bankScheduledFor: request.bankScheduledFor ?? null,
    bankPreflight: request.bankPreflight ?? null,
    ...(request.supplierPixBankCheck ? { supplierPixBankCheck: request.supplierPixBankCheck } : {}),
  })}\n`);
}

const salaryPixCommands = ["salary-pix-replace", "salary-pix-authorize", "salary-pix-send"];

async function runSalaryPixCommand(command: string, email: string) {
  const previousId = requireOption("previous-id");
  const expenseId = requireOption("expense-id");
  const scheduledFor = requireOption("scheduled-for");
  const amountCents = Number(requireOption("amount-cents"));
  if (!process.argv.includes("--confirm-financial-actions") || !Number.isSafeInteger(amountCents) || amountCents <= 0
    || !/^\d{4}-\d{2}-\d{2}$/.test(scheduledFor)) {
    throw new PaymentCliError("Confirme a ação e informe o valor em centavos e a data da nova ordem salarial.");
  }
  const token = await commandToken(email);
  const requests = await coalaGet(token);
  const previous = requests.find((item) => item.id === previousId);
  if (!previous || previous.sourceType !== "salary" || previous.expenseId !== expenseId
    || Math.round(Number(previous.amount) * 100) !== amountCents || !previous.interRequestId
    || !["AGENDAMENTO_CANCELADO", "CANCELADO"].includes(String(previous.bankStatus))) {
    throw new PaymentCliError("A ordem salarial original não corresponde aos dados confirmados ou o cancelamento ainda não foi observado.");
  }
  const matchesReplacement = (item: Record<string, unknown>) => item.sourceType === "salary"
    && item.supersedesPaymentRequestId === previousId && item.expenseId === expenseId
    && Math.round(Number(item.amount) * 100) === amountCents && item.scheduledFor === scheduledFor;
  if (command === "salary-pix-replace") {
    const created = await coalaCancelAndReplace(token, previousId, scheduledFor);
    if (!matchesReplacement(created)) throw new PaymentCliError("A ordem substituta não corresponde aos dados confirmados. Consulte o estado antes de repetir.");
    return printStatus(created);
  }
  const replacement = requests.find((item) => item.id === previous.supersededByPaymentRequestId && matchesReplacement(item));
  const authorize = command === "salary-pix-authorize";
  if (!replacement || replacement.status !== (authorize ? "awaiting_financial_authorization" : "ready_to_submit")) {
    throw new PaymentCliError("A ordem substituta não está no estado esperado para esta ação. Consulte o status.");
  }
  const result = await coalaPost(token, String(replacement.id), authorize ? "authorize" : "submit");
  if (!matchesReplacement(result) || (!authorize && !result.interRequestId)) {
    throw new PaymentCliError("O backend não confirmou a ação na ordem esperada. Consulte o status antes de repetir.");
  }
  return printStatus(result);
}

async function main() {
  const command = process.argv[2];
  if (!command || command === "--help" || command === "help") return help();
  if (![...salaryPixCommands, "inter-statement-review", "pepper-recurring-evidence", "rep-p-signer-status", "catalog-product-rename", "catalog-product-create", "login", "session", "find", "inspect", "analyze", "pepper-review-approve", "recognize-expense-boleto", "link-forecast", "link-expense", "create-dare-expense", "expense-create", "expense-rateio", "reconcile-vivo", "document", "expense-invoices", "expense-invoice-download", "purchase-document-download", "lookup", "main-lookup", "purchase-items", "purchase-options", "purchase-categories", "purchase-units", "purchase-catalog-search", "supplier-create", "supplier-pix-profile", "purchase-create", "purchase-fiscal-link", "purchase-sync-expense", "purchase-confirm", "purchase-document-attach", "expense-boleto-attach", "expense-boleto-prepare", "supplier-pix-prepare", "supplier-pix-authorize", "supplier-pix-send", "supplier-pix-record-check", "requests", "status", "refresh", "replacement-preflight", "inter-credit-list", "inter-credit-preview", "inter-credit-confirm", "inter-credit-resume", "cancel-replace", "prepare", "prepare-pix", "authorize", "send", "retry-send", "adjust-overdue", "send-adjusted"].includes(command)) throw new PaymentCliError("Comando desconhecido. Use --help.");
  if (process.argv.includes("--google") && command !== "login" && command !== "session" && !process.argv.includes("--temporary-session")) {
    throw new PaymentCliError("Para Google, use login --google para guardar a sessão ou --temporary-session --google para uma execução.");
  }
  const email = command === "login" ? await loginEmail() : requireOption("email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PaymentCliError("E-mail inválido.");
  if (command === "login") return login(email);
  if (command === "session") return serveMemorySession(email);
  if (salaryPixCommands.includes(command)) return runSalaryPixCommand(command, email);
  if (command === "pepper-recurring-evidence") {
    const { path, headers } = pepperEvidenceRequest(requireOption("previous-id"), requireOption("current-id"));
    const response = pepperEvidenceResponseSchema.safeParse(await coalaRead(await commandToken(email), path, headers));
    if (!response.success) throw new PaymentCliError("O Coala não retornou as evidências esperadas da Pepper.");
    process.stdout.write(JSON.stringify(response.data) + "\n");
    return;
  }
  if (command === "inter-statement-review") {
    const suffix = process.argv.includes("--conflict-counts") ? "&conflicts=counts" : "";
    const result = await coalaRead(await commandToken(email), "/api/financial/data?view=inter-statement-review" + suffix);
    const response = z.discriminatedUnion("available", [
      z.object({ available: z.literal(false) }).strict(),
      z.object({
        available: z.literal(true), status: z.enum(["partial", "updated"]), startedAt: z.string().datetime(),
        pending: z.number().int().nonnegative(), unsampled: z.number().int().nonnegative(),
        items: z.array(z.object({
          reference: z.number().int().min(1).max(64), detail: z.string().regex(/^[a-z_]{3,64}$/), repeated: z.boolean(),
          conflict: z.object({
            targets: z.number().int().min(2).max(8), existing: z.number().int().min(0).max(8),
            reversed: z.number().int().min(0).max(8), eligible: z.number().int().min(0).max(8),
          }).strict().refine(c => c.existing <= c.targets && c.reversed + c.eligible <= c.existing).nullable().optional(),
        }).strict()).max(64),
      }).strict(),
    ]).safeParse(result);
    if (!response.success) throw new PaymentCliError("Diagnóstico indisponível.");
    process.stdout.write(JSON.stringify(response.data) + "\n");
    return;
  }
  if (command === "inter-credit-resume") {
    if (!process.argv.includes("--confirm-financial-actions")) {
      throw new PaymentCliError("A retomada da conciliação exige --confirm-financial-actions.");
    }
    const batchId = requireOption("batch-id");
    if (!/^[a-zA-Z0-9_-]{1,200}$/.test(batchId)) throw new PaymentCliError("Identificador de malote inválido.");
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/cash-deposits/${batchId}/refresh`, {
      method: "POST", headers: { Authorization: `Bearer ${await commandToken(email)}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(285_000),
    });
    if (!response.ok) throw new PaymentCliError(`A retomada da conciliação está indisponível (HTTP ${response.status}).`);
    const result = await paymentCliJson<{ cobranca?: { status?: string; ledgerTransactionId?: string } }>(response);
    stdout.write(`${JSON.stringify({
      batchId, status: result.cobranca?.status ?? null, ledgerTransactionId: result.cobranca?.ledgerTransactionId ?? null,
    })}\n`);
    return;
  }
  if (["inter-credit-list", "inter-credit-preview", "inter-credit-confirm"].includes(command)) {
    const batchId = requireOption("batch-id");
    const action = command === "inter-credit-list" ? "list" : command === "inter-credit-preview" ? "preview" : "confirm";
    if (action === "confirm" && !process.argv.includes("--confirm-financial-actions")) {
      throw new PaymentCliError("A confirmação do par exige --confirm-financial-actions.");
    }
    const input = action === "list" ? { action, batchId, ...(option("cursor") ? { cursor: option("cursor") } : {}) }
      : { action, batchId, statementId: requireOption("statement-id"), ...(action === "confirm" ? {
        confirmed: true, preview: requireOption("preview"), reason: requireOption("reason"),
      } : {}) };
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/inter-credit-decisions`, {
      method: "POST", headers: { Authorization: `Bearer ${await commandToken(email)}`, "Content-Type": "application/json" },
      body: JSON.stringify(input), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(285_000),
    });
    if (!response.ok) {
      const body = await paymentCliJson<{ error?: { message?: string } }>(response).catch(() => null);
      const reason = typeof body?.error?.message === "string" ? body.error.message.slice(0, 300) : "";
      throw new PaymentCliError(`A confirmação de créditos Inter está indisponível (HTTP ${response.status}). ${reason}`.trim());
    }
    stdout.write(`${JSON.stringify(await paymentCliJson<Record<string, unknown>>(response))}\n`);
    return;
  }
  if (command === "replacement-preflight") {
    const result = await readReplacementPreflight(await commandToken(email), requireOption("id"), requireOption("scheduled-for"));
    stdout.write(`${JSON.stringify({ preflight: result })}\n`);
    return;
  }
  if (command === "catalog-product-rename") {
    const dryRun = process.argv.includes("--dry-run"), apply = process.argv.includes("--apply");
    if (dryRun === apply) throw new PaymentCliError("Escolha exatamente --dry-run ou --apply.");
    const result = await catalogProductRename(await loadCatalogCreateManifest(requireOption("manifest")), {
      mode: dryRun ? 'dry-run' : 'apply', journalDir: requireOption("journal-dir"), getToken: () => commandToken(email) });
    stdout.write(`${JSON.stringify(result)}\n`);
    if ('status' in result && result.status === 'review_required') process.exitCode = 2;
    return;
  }
  if (command === "catalog-product-create") {
    const dryRun = process.argv.includes("--dry-run"), apply = process.argv.includes("--apply");
    if (dryRun === apply) throw new PaymentCliError("Escolha exatamente --dry-run ou --apply.");
    const manifest = await loadCatalogCreateManifest(requireOption("manifest"));
    const result = await catalogProductCreate(manifest, { mode: dryRun ? 'dry-run' : 'apply', journalDir: requireOption("journal-dir"),
      projectId: firebaseClientConfig.projectId, getToken: () => commandToken(email) });
    stdout.write(`${JSON.stringify(result)}\n`);
    if ('status' in result && result.status === 'review_required') process.exitCode = 2;
    return;
  }
  if (command === "rep-p-signer-status") {
    stdout.write(`${JSON.stringify(await runRepPSignerStatus(email, commandToken))}\n`);
    return;
  }
  if (command === "expense-invoices") {
    const references = await listExpenseInvoiceCliRefs(await commandToken(email), requireOption("expense-id"));
    stdout.write(`${JSON.stringify({ expenseId: option("expense-id"), references })}\n`);
    return;
  }
  if (command === "purchase-document-download") {
    const input = { orderId: requireOption("id"), documentIndex: Number(requireOption("document-index")),
      expectedSha256: requireOption("expected-sha256"), outputDir: requireOption("output-dir"),
      projectId: firebaseClientConfig.projectId, storageBucket: firebaseClientConfig.storageBucket,
      workspaceId: process.env.NEXT_PUBLIC_WORKSPACE_ID ?? "coala" };
    validatePurchaseDocumentDownload(input);
    stdout.write(`${JSON.stringify(await downloadPurchaseDocument({ ...input, token: await commandToken(email) }))}\n`);
    return;
  }
  if (command === "expense-invoice-download") {
    const result = await downloadExpenseInvoiceCli({ token: await commandToken(email), expenseId: requireOption("expense-id"),
      messageId: requireOption("message-id"), fileId: requireOption("file-id"), outputDir: requireOption("output-dir") });
    stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === "expense-create") {
    const dryRun = process.argv.includes("--dry-run");
    if (!dryRun && !process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme a criação da despesa com --confirm-financial-actions.");
    const parsed = cliExpenseCreateSchema.safeParse(await jsonFile(requireOption("manifest")));
    if (!parsed.success) throw new PaymentCliError("Manifesto inválido: parcelas sequenciais, valores exatos e classificação obrigatórios.");
    const input = parsed.data;
    if (Boolean(input.operatorDeclaredPerson) !== process.argv.includes("--operator-declared-person")) {
      throw new PaymentCliError("Despesa de pessoa sem CPF exige manifesto e opção --operator-declared-person explícitos.");
    }
    const expenseId = `expense_cli_${createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 40)}`;
    const token = await commandToken(email);
    const preview = await paymentCliFetch(`${COALA_URL}/api/financial/expenses/cli-create`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, dryRun: true }), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!preview.ok) throw new PaymentCliError(`O Coala não concluiu o preflight (HTTP ${preview.status}). Nenhuma despesa foi criada.`);
    const preflight = await paymentCliJson<{ expenseId?: string; preflightToken?: string; likelyDuplicates?: string[]; canCreate?: boolean }>(preview);
    if (preflight.expenseId !== expenseId || !/^[a-f0-9]{64}$/.test(preflight.preflightToken ?? "")
      || !Array.isArray(preflight.likelyDuplicates)) throw new PaymentCliError("Preflight inconsistente; confira a despesa.");
    stdout.write(`${JSON.stringify({ preflight: true, expenseId, ...preflight })}\n`);
    if (dryRun) return;
    if (!preflight.canCreate) throw new PaymentCliError(input.forecast
      ? "A série já possui lançamento para essa competência. Confira os candidatos da prévia."
      : "Despesa equivalente identificada; confira o preflight e registre overrideDuplicate com justificativa apenas se legítima.");
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/expenses/cli-create`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, preflightToken: preflight.preflightToken }), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`O Coala não confirmou a criação (HTTP ${response.status}). Consulte a despesa antes de repetir.`);
    const result = await paymentCliJson<{ expenseId?: string; duplicate?: boolean }>(response);
    if (result.expenseId !== expenseId) throw new PaymentCliError("O Coala devolveu outra despesa. Confira antes de continuar.");
    const saved = (await coalaRead(token, paymentReadPath({ command: "document", collection: "expenses", id: expenseId }))).doc as Record<string, unknown> | undefined;
    const installments = saved?.installments as Array<Record<string, unknown>> | undefined;
    if (!saved || saved.supplierId !== input.supplierEntityId || saved.unitId !== input.unitId
      || saved.description !== input.description || financialExpenseCompetenceMonth(saved) !== input.competenceMonth
      || saved.accountPlan !== input.accountPlanId || saved.referenceResultCenterId !== input.referenceResultCenterId
      || Math.round(Number(saved.totalValue) * 100) !== input.totalCents
      || (input.forecast && (saved.provisionType !== "forecast" || saved.status !== "provisioned"
        || saved.provisionSeriesKey !== input.forecast.seriesKey))
      || (input.apportionments && (saved.isApportioned !== true || !matchesConfirmedRateio(saved.apportionments, input.apportionments)))
      || !Array.isArray(installments) || installments.length !== input.installments.length
      || installments.some((item, index) => item.number !== input.installments[index].number
        || Math.round(Number(item.value) * 100) !== input.installments[index].amountCents
        || !item.dueDate || Number.isNaN(new Date(String(item.dueDate)).getTime())
        || new Date(String(item.dueDate)).toISOString().slice(0, 10) !== input.installments[index].dueDate)) {
      throw new PaymentCliError("A despesa gravada diverge do manifesto. Confira antes de continuar.");
    }
    stdout.write(`${JSON.stringify({ expenseId, duplicate: result.duplicate === true, totalCents: input.totalCents,
      installmentCount: installments.length, ...(input.forecast ? { provisionType: saved.provisionType, status: saved.status } : {}) })}\n`);
    return;
  }
  if (command === "expense-rateio") {
    const dryRun = process.argv.includes("--dry-run");
    if (!dryRun && !process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme o rateio com --confirm-financial-actions.");
    const parsed = cliExpenseRateioSchema.safeParse(await jsonFile(requireOption("manifest")));
    if (!parsed.success) throw new PaymentCliError("Manifesto inválido: confirme a despesa e o rateio em centésimos de percentual.");
    const input = parsed.data;
    const token = await commandToken(email);
    const patch = (payload: Record<string, unknown>) => paymentCliFetch(`${COALA_URL}/api/financial/expenses/cli-create`, {
      method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, ...payload }),
    });
    const preview = await patch({ dryRun: true });
    if (!preview.ok) throw new PaymentCliError(`O Coala recusou a prévia do rateio (HTTP ${preview.status}).`);
    const { expenseId, preflightToken, changed, apportionments } = await paymentCliJson<{
      expenseId?: string; preflightToken?: string; changed?: boolean; apportionments?: unknown;
    }>(preview);
    if (expenseId !== input.expenseId || !/^[a-f0-9]{64}$/.test(preflightToken ?? "")
      || typeof changed !== "boolean" || !matchesConfirmedRateio(apportionments, input.apportionments)) {
      throw new PaymentCliError("A prévia do Coala diverge do manifesto.");
    }
    if (dryRun) {
      stdout.write(`${JSON.stringify({ expenseId, changed, apportionments })}\n`);
      return;
    }
    const response = await patch({ preflightToken });
    if (!response.ok) throw new PaymentCliError(`O Coala não confirmou o rateio (HTTP ${response.status}). Consulte a despesa antes de repetir.`);
    const result = await paymentCliJson<{ expenseId?: string; changed?: boolean; apportionments?: unknown }>(response);
    const saved = (await coalaRead(token, paymentReadPath({ command: "document", collection: "expenses", id: input.expenseId }))).doc as Record<string, unknown> | undefined;
    if (result.expenseId !== input.expenseId || typeof result.changed !== "boolean" || !saved || saved.isApportioned !== true
      || saved.referenceResultCenterId !== input.referenceResultCenterId || !matchesConfirmedRateio(saved.apportionments, input.apportionments)) {
      throw new PaymentCliError("O rateio gravado diverge do valor confirmado. Confira a despesa.");
    }
    stdout.write(`${JSON.stringify({ expenseId: input.expenseId, changed: result.changed, apportionments: saved.apportionments })}\n`);
    return;
  }
  if (command === "reconcile-vivo") {
    if (!process.argv.includes("--confirm-financial-actions")) {
      throw new PaymentCliError("reconcile-vivo analisa, vincula, autoriza e envia pagamentos. Repita com --confirm-financial-actions somente após conferir as duas cobranças.");
    }
    return reconcileVivo(await commandToken(email));
  }
  if (command === "supplier-pix-record-check") {
    if (!process.argv.includes("--confirm-inter-not-found")) {
      throw new PaymentCliError("Use --confirm-inter-not-found após consultar as aprovações e o extrato da conta pagadora no Inter.");
    }
    const id = requireOption("id");
    if (!/^[a-zA-Z0-9_-]{1,250}$/.test(id)) throw new PaymentCliError("ID de solicitação inválido.");
    const token = await commandToken(email);
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/payment-requests/${encodeURIComponent(id)}/supplier-pix-bank-check`, {
      method: "POST", headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new PaymentCliError(`O Coala não confirmou o registro da conferência (HTTP ${response.status}).`);
    const { check } = await paymentCliJson<{ check?: Record<string, unknown> }>(response);
    if (check?.outcome !== "not_found_in_app" || typeof check.checkedAt !== "string") {
      throw new PaymentCliError("O Coala não retornou o registro esperado. Consulte a solicitação.");
    }
    stdout.write(`${JSON.stringify({ id, check })}\n`);
    return;
  }
  if (command === "supplier-pix-prepare" || command === "supplier-pix-authorize" || command === "supplier-pix-send") {
    if (!process.argv.includes("--confirm-financial-actions")) {
      throw new PaymentCliError("Confirme esta etapa com --confirm-financial-actions.");
    }
    const expenseId = requireOption("expense-id");
    const supplierEntityId = requireOption("supplier-entity-id");
    const idPattern = /^[a-zA-Z0-9_-]{1,150}$/;
    const amountCents = Number(requireOption("amount-cents"));
    const installmentNumber = option("installment-number") ? Number(requireOption("installment-number")) : undefined;
    const competenceMonth = requireOption("competence-month");
    const declared = process.argv.includes("--operator-declared-person");
    const beneficiaryDocument = declared ? "" : normalizeBrazilianDocument(requireOption("beneficiary-document"));
    const scheduledFor = option("scheduled-for") || undefined;
    if (declared && (option("beneficiary-document") || installmentNumber != null || !scheduledFor
      || !/^\d{4}-\d{2}-\d{2}$/.test(scheduledFor))) {
      throw new PaymentCliError("Pessoa declarada exige --operator-declared-person, --scheduled-for e Pix único sem CPF.");
    }
    if (![expenseId, supplierEntityId].every((id) => idPattern.test(id))
      || !Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 100_000_000
      || (installmentNumber != null && (!Number.isSafeInteger(installmentNumber) || installmentNumber < 1 || installmentNumber > 1000))
      || !financialCompetenceMonthSchema.safeParse(competenceMonth).success || (!declared && !validBrazilianTaxId(beneficiaryDocument))) {
      throw new PaymentCliError("ID, valor, CPF/CNPJ ou competência inválidos.");
    }
    const token = await commandToken(email);
    const expense = (await coalaRead(token, paymentReadPath({ command: "document", collection: "expenses", id: expenseId }))).doc as Record<string, unknown> | undefined;
    const supplierIdentity = expense?.supplierIdentity as Record<string, unknown> | undefined;
    const declaredProfile = declared ? await coalaPurchaseGet(token,
      `/api/financial/beneficiaries/entities/${encodeURIComponent(supplierEntityId)}`) : null;
    const profile = declaredProfile?.profile as Record<string, unknown> | undefined;
    if (declared && (supplierIdentity?.identityKind !== "operator_declared_person"
      || (supplierIdentity?.personRef as Record<string, unknown> | undefined)?.namespace !== "main.entities"
      || (supplierIdentity?.personRef as Record<string, unknown> | undefined)?.id !== supplierEntityId
      || !profile || profile.identityKind !== "operator_declared_person"
      || profile.declarationFingerprint !== supplierIdentity.declarationFingerprint
      || profile.destinationHash !== supplierIdentity.destinationHash)) {
      throw new PaymentCliError("A declaração ou o destino da pessoa divergem da despesa.");
    }
    const billingIdentity = expense?.billingIdentity as Record<string, unknown> | undefined;
    const expenseInstallments = Array.isArray(expense?.installments) ? expense.installments as Array<Record<string, unknown>> : [];
    const installmentExpense = expense?.paymentMethod === "installments" && expenseInstallments.length > 1;
    const targetInstallment = installmentExpense ? expenseInstallments.find(item => item.number === installmentNumber) : undefined;
    if ((installmentExpense && !targetInstallment) || (!installmentExpense && installmentNumber != null)) {
      throw new PaymentCliError("Informe --installment-number de uma parcela existente para a despesa parcelada.");
    }
    let document = String(billingIdentity?.supplierTaxId ?? "").replace(/\D/g, "");
    const purchaseOrderId = typeof expense?.purchaseOrderId === "string" ? expense.purchaseOrderId : "";
    const purchaseOrder = purchaseOrderId ? await coalaPurchaseGet(token, `/api/purchasing/orders/${encodeURIComponent(purchaseId(purchaseOrderId))}`) : null;
    const purchaseFiscal = purchaseOrder?.fiscal as Record<string, unknown> | undefined;
    const fiscalDocument = normalizeBrazilianDocument(String(purchaseFiscal?.issuerCnpj ?? purchaseFiscal?.supplierDocument ?? ""));
    if (!document && purchaseOrder && fiscalDocument) document = fiscalDocument;
    const indicated = Boolean(purchaseOrder && document && document !== beneficiaryDocument);
    if (declared && (purchaseOrder || purchaseOrderId || expense?.originModule === "purchasing"
      || expense?.paymentMethod !== "single" || expense?.provisionType !== "actual"
      || expense?.supplierId !== supplierEntityId || document)) {
      throw new PaymentCliError("Pessoa declarada só pode receber Pix de despesa manual efetiva e única.");
    }
    const indication = indicated && command === "supplier-pix-prepare" ? {
      confirmed: true as const, reason: option("indication-reason"), evidence: option("indication-evidence"),
      invoiceAccessKey: option("invoice-access-key").replace(/\D/g, ""),
    } : undefined;
    if (indicated && (purchaseOrder?.status !== "confirmed" || purchaseOrder?.supplierId !== expense?.supplierId
      || purchaseOrder?.destinationKioskId !== expense?.unitId || fiscalDocument !== document
      || purchaseOrder?.invoiceAccessKey !== (indication?.invoiceAccessKey ?? (expense?.purchasePixIndication as Record<string, unknown> | undefined)?.invoiceAccessKey)
      || (command === "supplier-pix-prepare" && (!indication || indication.reason.length < 10 || indication.evidence.length < 10)))) {
      throw new PaymentCliError("A indicação do recebedor exige compra confirmada, NF da empresa, unidade e motivo/evidência.");
    }
    const previousPaidRequestId = option("previous-paid-request-id");
    const confirmation = command === "supplier-pix-prepare" && previousPaidRequestId && idPattern.test(previousPaidRequestId)
      ? { beneficiaryDocument, competenceMonth, previousPaidRequestId,
          allowExistingBoleto: process.argv.includes("--preserve-boleto") }
      : undefined;
    if ((previousPaidRequestId && !confirmation) || (process.argv.includes("--preserve-boleto") && !confirmation)
      || (confirmation && beneficiaryDocument.length !== 14)) {
      throw new PaymentCliError("A confirmação só é aceita no preparo e exige um ID válido de pagamento conciliado.");
    }
    const legacyForecast = confirmation && !expense?.workspaceId && expense?.provisionType === "forecast"
      && expense.sourceType === "recurring_expense_forecast" && typeof expense.unitId === "string";
    const confirmedForecast = confirmation && (legacyForecast || expense?.workspaceId === "coala")
      && expense?.provisionType === "forecast" && ["provisioned", "reconciled"].includes(String(expense.status));
    if (!expense || expense.id !== expenseId || (expense.workspaceId !== "coala" && !legacyForecast)
      || (!confirmedForecast && expense.status !== "pending")
      || financialExpenseCompetenceMonth(expense) !== competenceMonth
      || Math.round(Number(targetInstallment?.value ?? expense.totalValue) * 100) !== amountCents
      || (targetInstallment && (targetInstallment.status !== "pending" || Boolean(targetInstallment.paidAt)))
      || (!indicated && beneficiaryDocument.length === 11 && expense.supplierId !== supplierEntityId)
      || (beneficiaryDocument.length === 11 && (expense.provisionType === "forecast" || !expense.unitId || !expense.dueDate
        || !(expense.accountPlan || expense.accountId) || !(expense.referenceResultCenterId || expense.resultCenterId)))
      || (!confirmation && !indicated ? document !== beneficiaryDocument : Boolean(confirmation && document && document !== beneficiaryDocument))) {
      throw new PaymentCliError("A despesa, o valor, a competência, o vínculo ou o CPF/CNPJ divergem. Nenhuma ação foi realizada.");
    }
    const replacementOf = option("replacement-of");
    if (replacementOf && (!idPattern.test(replacementOf) || confirmation)) {
      throw new PaymentCliError("Informe o ID válido da ordem Pix anterior, sem reconfirmar a cobrança.");
    }
    const actualExpenseId = confirmedForecast ? `supplier_pix_actual_${expenseId}` : expenseId;
    const id = replacementOf ? `supplier_pix_retry_${createHash("sha256").update(replacementOf).digest("hex")}`
      : `expense_supplier_pix_${actualExpenseId}${installmentNumber == null ? "" : `_${installmentNumber}`}`;
    if (command === "supplier-pix-prepare") {
      const response = await paymentCliFetch(`${COALA_URL}/api/financial/expenses/${expenseId}/supplier-pix`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ supplierEntityId, amountCents, ...(installmentNumber == null ? {} : { installmentNumber }), ...(confirmation ? { confirmation } : {}),
          ...(scheduledFor ? { scheduledFor } : {}), ...(declared ? { operatorDeclaredPerson: true } : {}),
          ...(indication ? { purchaseBeneficiaryIndication: indication } : {}), ...(replacementOf ? { replacementOf } : {}) }), cache: "no-store",
      });
      if (!response.ok) {
        const error = await paymentCliJson<{ error?: { code?: string; message?: string } }>(response).catch(() => null);
        const message = error?.error?.code?.startsWith("EXPENSE_SUPPLIER_PIX_") ? error.error.message : null;
        throw new PaymentCliError(message || `O Coala não confirmou o preparo (HTTP ${response.status}). Consulte a despesa antes de repetir.`);
      }
      const body = await paymentCliJson<{ request?: Record<string, unknown> }>(response);
      if (body.request?.id !== id || (confirmation && body.request.expenseId !== actualExpenseId)) {
        throw new PaymentCliError("O Coala não confirmou a solicitação esperada. Consulte a despesa antes de repetir.");
      }
      stdout.write(`${JSON.stringify({ expenseId: actualExpenseId, id, status: body.request.status, amount: amountCents / 100 })}\n`);
      return;
    }
    const request = (await coalaGet(token)).find((item) => item.id === id);
    const snapshot = request?.beneficiarySnapshot as Record<string, unknown> | undefined;
    const savedIndication = request?.purchasePixIndication as Record<string, unknown> | undefined;
    const expectedStatus = command === "supplier-pix-authorize" ? "awaiting_financial_authorization" : "ready_to_submit";
    if (!request || request.status !== expectedStatus || request.sourceType !== "expense_supplier_pix"
      || (request.supersedesPaymentRequestId ?? "") !== replacementOf
      || request.sourceId !== expenseId || request.expenseId !== expenseId
      || (installmentExpense ? targetInstallment?.paymentRequestId !== id : expense.paymentRequestId !== id)
      || (request.installmentNumber ?? undefined) !== installmentNumber
      || Math.round(Number(request.amount) * 100) !== amountCents || snapshot?.sourceId !== supplierEntityId
      || (request.scheduledFor ?? null) !== (scheduledFor ?? null)
      || (declared ? (snapshot.identityKind !== "operator_declared_person" || snapshot.documentHash
        || snapshot.declarationFingerprint !== supplierIdentity?.declarationFingerprint
        || snapshot.destinationHash !== supplierIdentity?.destinationHash)
        : snapshot.documentHash !== createHash("sha256").update(beneficiaryDocument).digest("hex"))
      || (indicated && (savedIndication?.supplierEntityId !== expense.supplierId
        || savedIndication?.beneficiaryEntityId !== supplierEntityId
        || savedIndication?.supplierTaxId !== document || savedIndication?.unitId !== expense.unitId
        || savedIndication?.invoiceAccessKey !== purchaseOrder?.invoiceAccessKey))
      || (typeof snapshot.destinationHash !== "string" && snapshot.pixKeyType !== "cnpj")
      || request.submissionStartedAt || request.interRequestId || Number(request.submissionAttemptCount ?? 0) !== 0) {
      throw new PaymentCliError("A solicitação diverge, já foi enviada ou está em outra etapa. Nenhuma ação foi realizada.");
    }
    return printStatus(await coalaPost(token, id, command === "supplier-pix-authorize" ? "authorize" : "submit"));
  }
  if (command === "requests") {
    const cents = Number(requireOption("amount-cents"));
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new PaymentCliError("Valor inválido.");
    const rows = await coalaGet(await commandToken(email));
    const requests = rows.filter((row) => Math.round(Number(row.amount) * 100) === cents)
      .map((doc) => summarizePaymentRead("document", { doc }));
    stdout.write(`${JSON.stringify({ requests, scanned: rows.length, limit: 100,
      coverage: "Até 100 solicitações recentes pela API autorizada; ausência nesta lista não prova inexistência histórica." })}\n`);
    return;
  }
  if (command === "lookup") {
    const kind = requireOption("kind");
    const structuredQuery = paymentLookupQuery(kind, requireOption("value"));
    const token = await commandToken(email);
    // runQuery é uma leitura, apesar do verbo HTTP POST. Não usar credenciais Admin/IAM.
    const response = await paymentCliFetch(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseClientConfig.projectId)}/databases/coala-financeiro/documents:runQuery`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ structuredQuery }), redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`Consulta filtrada recusada pelas permissões do Firestore (HTTP ${response.status}). Nenhuma escrita foi feita.`);
    const rows = await paymentCliJson<Array<{ document?: { name: string; fields: Record<string, Record<string, unknown>> } }>>(response);
    const docs = rows.flatMap((row) => row.document ? [{
      ...(decodeFirestoreValue({ mapValue: { fields: row.document.fields } }) as Record<string, unknown>),
      id: row.document.name.split("/").at(-1),
    }] : []);
    const results = docs.slice(0, 25).map((doc) => summarizePaymentRead("document", { doc }));
    stdout.write(`${JSON.stringify({ results, truncated: docs.length > 25,
      coverage: "Busca exata filtrada, no máximo 25 resultados; não comprova ausência em outros campos, códigos equivalentes ou coleções." })}\n`);
    return;
  }
  if (command === "main-lookup") {
    const kind = requireOption("kind");
    const value = requireOption("value");
    if (isCatalogLookupKind(kind)) {
      const lookup = { projectId: firebaseClientConfig.projectId, kind, value,
        limit: option("limit") ? Number(option("limit")) : undefined, cursor: option("cursor") || undefined };
      mainCatalogReadRequest(lookup); // Validate before consulting the managed authentication session.
      stdout.write(`${JSON.stringify(await readMainCatalog({ ...lookup, token: await commandToken(email) }))}\n`);
      return;
    }
    if (option("limit") || option("cursor")) throw new PaymentCliError("--limit e --cursor estão disponíveis somente nas buscas catalog-*.");
    const token = await commandToken(email);
    const docs = await mainLookupDocs(token, kind, value);
    stdout.write(`${JSON.stringify({ results: docs.slice(0, 25).map(summarizeMainPaymentLookup), truncated: docs.length > 25,
      coverage: "Busca exata e limitada no cadastro principal; resultado vazio não comprova ausência por outro campo." })}\n`);
    return;
  }
  if (command === "purchase-items") {
    const id = requireOption("id");
    if (!/^[a-zA-Z0-9_-]{1,170}$/.test(id)) throw new PaymentCliError("ID de compra inválido.");
    const response = await paymentCliFetch(`${COALA_URL}/api/purchasing/orders/${encodeURIComponent(id)}/items`, {
      headers: { Authorization: `Bearer ${await commandToken(email)}` }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`O Coala recusou a leitura dos itens da compra (HTTP ${response.status}).`);
    const rows = await paymentCliJson<Array<Record<string, unknown>>>(response);
    const keys = ["id", "baseItemId", "productId", "itemName", "operationalCategoryId", "operationalCategoryName", "itemDestination", "unit", "purchaseUnitType", "purchaseUnitLabel", "quantityOrdered", "unitPriceOrdered", "discountOrdered", "totalOrdered", "entryType", "itemTreatment"];
    stdout.write(`${JSON.stringify({ items: rows.map((row) => Object.fromEntries(keys.filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]]))) })}\n`);
    return;
  }
  if (command === "purchase-options") {
    const response = await paymentCliFetch(`${COALA_URL}/api/purchasing/classification-options`, {
      headers: { Authorization: `Bearer ${await commandToken(email)}` }, cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`O Coala recusou as opções financeiras da compra (HTTP ${response.status}).`);
    const payload = await paymentCliJson<{ accountPlans?: Array<Record<string, unknown>>; resultCenters?: Array<Record<string, unknown>> }>(response);
    const compact = (rows: Array<Record<string, unknown>> | undefined) => (rows ?? []).map((row) => ({
      id: row.id, name: row.name, parentId: row.parentId ?? null, active: row.active ?? true,
    }));
    stdout.write(`${JSON.stringify({ accountPlans: compact(payload.accountPlans), resultCenters: compact(payload.resultCenters) })}\n`);
    return;
  }
  if (command === "purchase-categories") {
    const response = await paymentCliFetch(`${COALA_URL}/api/registry/operational-categories`, {
      headers: { Authorization: `Bearer ${await commandToken(email)}` }, cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw new PaymentCliError(`O Coala recusou as categorias operacionais (HTTP ${response.status}).`);
    const rows = await paymentCliJson<Array<Record<string, unknown>>>(response);
    stdout.write(`${JSON.stringify({ categories: rows.slice(0, 100).map((row) => ({ id: row.id, name: row.name, destination: row.destination, active: row.active ?? true })), truncated: rows.length > 100 })}\n`);
    return;
  }
  if (command === "purchase-units") {
    const response = await paymentCliFetch(`${COALA_URL}/api/client/bootstrap?collections=kiosks`, {
      headers: { Authorization: `Bearer ${await commandToken(email)}` }, cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw new PaymentCliError(`O Coala recusou as unidades acessíveis (HTTP ${response.status}).`);
    const payload = await paymentCliJson<{ kiosks?: Array<Record<string, unknown>> }>(response);
    stdout.write(`${JSON.stringify({ units: (payload.kiosks ?? []).slice(0, 100).map((row) => ({ id: row.id, name: row.name })), truncated: (payload.kiosks?.length ?? 0) > 100 })}\n`);
    return;
  }
  if (command === "purchase-catalog-search") {
    stdout.write(`${JSON.stringify(await purchaseCatalogSearch(await commandToken(email), requireOption("query")))}\n`);
    return;
  }
  if (command === "supplier-create") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente o cadastro do fornecedor com --confirm-financial-actions.");
    const parsed = supplierEntitySchema.safeParse(await jsonFile(requireOption("manifest")));
    if (!parsed.success) throw new PaymentCliError(`Manifesto do fornecedor inválido: ${parsed.error.issues[0]?.message ?? "revise os campos"}`);
    if ((parsed.data.identityKind === "operator_declared_person") !== process.argv.includes("--operator-declared-person")) {
      throw new PaymentCliError("Pessoa sem CPF exige manifesto e opção --operator-declared-person explícitos.");
    }
    stdout.write(`${JSON.stringify(await createSupplier(await commandToken(email), parsed.data))}\n`);
    return;
  }
  if (command === "supplier-pix-profile") {
    if (!process.argv.includes("--confirm-financial-actions") || !process.argv.includes("--operator-declared-person")) {
      throw new PaymentCliError("Confirme o perfil sem CPF com --operator-declared-person e --confirm-financial-actions.");
    }
    const entityId = requireOption("supplier-entity-id");
    const parsedProfile = entityPixProfileInputSchema.safeParse(await jsonFile(requireOption("manifest")));
    if (!/^[a-zA-Z0-9_-]{1,150}$/.test(entityId) || !parsedProfile.success
      || parsedProfile.data.identityKind !== "operator_declared_person"
      || !parsedProfile.data.pixKeyType || !["phone", "email", "random"].includes(parsedProfile.data.pixKeyType)
      || !normalizeDeclaredPixKey(parsedProfile.data.pixKey, parsedProfile.data.pixKeyType)) {
      throw new PaymentCliError("ID, tipo ou chave Pix declarada inválidos.");
    }
    const token = await commandToken(email);
    const saved = await coalaPurchaseWrite(token,
      `/api/financial/beneficiaries/entities/${encodeURIComponent(entityId)}`, "PATCH", parsedProfile.data);
    const profile = saved.profile as Record<string, unknown> | undefined;
    if (profile?.identityKind !== "operator_declared_person"
      || !/^[a-f0-9]{64}$/.test(String(profile.declarationFingerprint ?? ""))
      || !/^[a-f0-9]{64}$/.test(String(profile.destinationHash ?? ""))) {
      throw new PaymentCliError("O Coala não confirmou a declaração Pix; confira o cadastro antes de repetir.");
    }
    stdout.write(`${JSON.stringify({ entityId, identityKind: profile.identityKind,
      declarationFingerprint: profile.declarationFingerprint, destinationHash: profile.destinationHash,
      maskedPaymentDestination: profile.maskedPaymentDestination })}\n`);
    return;
  }
  if (command === "purchase-create") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente o cadastro da compra com --confirm-financial-actions.");
    const parsed = purchaseRegistrationSchema.safeParse(await jsonFile(requireOption("manifest")));
    if (!parsed.success) throw new PaymentCliError(`Manifesto da compra inválido: ${parsed.error.issues[0]?.message ?? "revise os campos"}`);
    stdout.write(`${JSON.stringify(await createPurchase(await commandToken(email), parsed.data))}\n`);
    return;
  }
  if (command === "purchase-fiscal-link") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente o vínculo da NF-e com --confirm-financial-actions.");
    const id = purchaseId(requireOption("id"));
    const expectedTotalCents = Number(requireOption("expected-total-cents"));
    const parsed = purchaseFiscalSchema.safeParse(await jsonFile(requireOption("manifest")));
    if (!Number.isSafeInteger(expectedTotalCents) || expectedTotalCents <= 0 || !parsed.success) throw new PaymentCliError("Dados confirmados da NF-e inválidos.");
    stdout.write(`${JSON.stringify(await linkPurchaseFiscal(await commandToken(email), id, expectedTotalCents, parsed.data))}\n`);
    return;
  }
  if (command === "purchase-confirm") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente a compra e a despesa com --confirm-financial-actions.");
    const id = purchaseId(requireOption("id"));
    const invoiceAccessKey = option("invoice-access-key").replace(/\D/g, "");
    const commercialOrder = option("commercial-order");
    const expectedTotalCents = Number(requireOption("expected-total-cents"));
    if ((invoiceAccessKey ? !/^\d{44}$/.test(invoiceAccessKey) || Boolean(commercialOrder) : !commercialOrder)
      || !Number.isSafeInteger(expectedTotalCents) || expectedTotalCents <= 0) throw new PaymentCliError("Informe chave fiscal ou pedido comercial e valor válido.");
    stdout.write(`${JSON.stringify(await confirmPurchase(await commandToken(email), id, invoiceAccessKey || null, expectedTotalCents, commercialOrder || null))}\n`);
    return;
  }
  if (command === "purchase-sync-expense") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente a criação da despesa com --confirm-financial-actions.");
    const id = purchaseId(requireOption("id"));
    stdout.write(`${JSON.stringify(await syncPurchaseExpense(await commandToken(email), id))}\n`);
    return;
  }
  if (command === "purchase-document-attach") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente o vínculo do documento com --confirm-financial-actions.");
    const id = purchaseId(requireOption("id"));
    const receiptId = purchaseId(requireOption("receipt-id"), "recebimento");
    const role = requireOption("role");
    if (role !== "danfe" && role !== "boletos") throw new PaymentCliError("Papel do documento inválido.");
    stdout.write(`${JSON.stringify(await attachPurchaseDocument(await commandToken(email), id, receiptId, role, requireOption("file")))}\n`);
    return;
  }
  if (command === "expense-boleto-attach") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente o vínculo do boleto com --confirm-financial-actions.");
    const expenseId = requireOption("expense-id");
    if (!/^[a-zA-Z0-9_-]{1,150}$/.test(expenseId)) throw new PaymentCliError("ID da despesa inválido.");
    const parsed = expenseBoletoSchema.safeParse({
      installmentNumber: requireOption("installment-number"), barcode: requireOption("barcode"),
      amountCents: requireOption("amount-cents"), dueDate: requireOption("due-date"),
      competenceMonth: requireOption("competence-month"), beneficiaryDocument: requireOption("beneficiary-document"),
      documentReference: requireOption("document-reference"), confirmed: true,
    });
    if (!parsed.success) throw new PaymentCliError("Os dados confirmados do boleto são inválidos.");
    try { validateExpenseBoleto(parsed.data); } catch { throw new PaymentCliError("A linha digitável diverge do valor ou vencimento confirmados."); }
    const result = await coalaAttachExpenseBoleto(await commandToken(email), expenseId, parsed.data, requireOption("file"));
    stdout.write(`${JSON.stringify({ attached: true, expenseId, installmentNumber: parsed.data.installmentNumber, sha256: result.sha256, filename: result.filename })}\n`);
    return;
  }
  if (command === "expense-boleto-prepare") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente a preparação com --confirm-financial-actions.");
    const expenseId = requireOption("expense-id");
    const installmentNumber = Number(requireOption("installment-number"));
    const amountCents = Number(requireOption("amount-cents"));
    const scheduledFor = requireOption("scheduled-for");
    const beneficiaryDocument = requireOption("beneficiary-document").replace(/\D/g, "");
    const barcode = requireOption("barcode").replace(/[.\s-]/g, "");
    if (!/^[a-zA-Z0-9_-]{1,150}$/.test(expenseId) || !Number.isSafeInteger(installmentNumber) || installmentNumber <= 0) throw new PaymentCliError("Despesa ou parcela inválida.");
    const request = await coalaPrepareExpenseBoleto(await commandToken(email), expenseId, installmentNumber, scheduledFor);
    if (request.installmentNumber !== installmentNumber) throw new PaymentCliError("O Coala confirmou outra parcela. Consulte a despesa; não repita automaticamente.");
    validatePaymentCliAction({ request, action: "authorize", amountCents, scheduledFor, beneficiaryDocument, expenseId, barcode });
    return printStatus(request);
  }
  if (command === "analyze") {
    const id = requireOption("id");
    if (!/^[a-zA-Z0-9_-]{8,170}$/.test(id)) throw new PaymentCliError("ID da cobrança inválido.");
    const result = await coalaAnalyzeInbox(await commandToken(email), id);
    stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command === "pepper-review-approve") {
    if (!process.argv.includes("--confirm-financial-actions")) {
      throw new PaymentCliError("Confirme a abertura da revisão individual com --confirm-financial-actions.");
    }
    const id = requireOption("id");
    if (!/^[A-Za-z0-9_-]{1,143}$/.test(id)) throw new PaymentCliError("ID da cobrança inválido.");
    const manifest = await jsonFile(requireOption("manifest"));
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/pepper-review`, {
      method: "POST", headers: { Authorization: `Bearer ${await commandToken(email)}`, "Content-Type": "application/json" },
      body: JSON.stringify(manifest), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok) {
      const payload = await paymentCliJson<{ error?: { message?: string } }>(response).catch(() => null);
      const detail = payload?.error?.message?.slice(0, 240);
      throw new PaymentCliError(`A revisão individual não foi confirmada (HTTP ${response.status}).${detail ? ` ${detail}` : ""}`);
    }
    const result = await paymentCliJson<{ id?: string; status?: string }>(response);
    if (result.id !== id || !["open", "pending", "answered", "prepared"].includes(result.status ?? "")) {
      throw new PaymentCliError("O Coala não confirmou a revisão esperada. Consulte a Caixa antes de tentar novamente.");
    }
    stdout.write(`${JSON.stringify({ id, status: result.status })}\n`);
    return;
  }
  if (command === "recognize-expense-boleto") {
    const id = requireOption("id");
    if (!/^[a-zA-Z0-9_-]{8,170}$/.test(id)) throw new PaymentCliError("ID da cobrança inválido.");
    const parsed = existingExpenseBoletoConfirmationSchema.safeParse({
      expenseId: requireOption("expense-id"),
      paymentRequestId: requireOption("request-id"),
      sha256: requireOption("sha256").toLowerCase(),
      installmentNumber: process.argv.includes("--installment-number") ? Number(requireOption("installment-number")) : null,
      dryRun: true,
    });
    if (!parsed.success) throw new PaymentCliError("Confira os identificadores, a parcela e o SHA-256 do PDF idêntico ao boleto arquivado na despesa.");
    const confirm = process.argv.includes("--confirm-inbox-treatment");
    if (confirm && process.argv.includes("--dry-run")) throw new PaymentCliError("Escolha prévia ou confirmação.");
    const token = await commandToken(email);
    const input = parsed.data;
    async function recognize(dryRun: boolean) {
      const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/link`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ existingExpenseBoleto: { ...input, dryRun } }), cache: "no-store",
      });
      const result = await paymentCliJson<Record<string, unknown>>(response);
      if (!response.ok) {
        const outcome = ["no_match", "ambiguous_evidence", "message_conflict", "document_conflict", "expense_conflict"]
          .includes(String(result.outcome)) ? String(result.outcome) : "refused";
        if (outcome === "no_match") throw new PaymentCliError("O PDF recebido precisa ter os mesmos bytes do boleto arquivado na despesa.");
        throw new PaymentCliError(`Tratamento recusado (${response.status}, ${outcome}). Confira a cobrança e a ordem atual.`);
      }
      if (!["matched", "already_applied"].includes(String(result.outcome))
        || result.expenseId !== input.expenseId || result.paymentRequestId !== input.paymentRequestId
        || result.installmentNumber !== input.installmentNumber || result.proof !== "pdf_sha256") {
        throw new PaymentCliError("A resposta diverge da despesa, parcela, pedido ou prova esperados.");
      }
      return result;
    }
    const preflight = await recognize(true);
    stdout.write(`${JSON.stringify({ id, dryRun: true, ...preflight })}\n`);
    if (!confirm) return;
    const result = await recognize(false);
    const saved = inspectMessage(await coalaRead(token, paymentReadPath({ command: "inspect", id })));
    const resolution = saved.resolution as Record<string, unknown> | null;
    if (saved.id !== id || saved.paymentRequestId !== input.paymentRequestId || saved.paymentRequestSourceType !== "expense_boleto"
      || resolution?.targetId !== input.expenseId || resolution?.installmentNumber !== input.installmentNumber) {
      throw new PaymentCliError("O vínculo precisa ser conferido na caixa. A ordem pode ter mudado durante a verificação.");
    }
    stdout.write(`${JSON.stringify({ id, outcome: result.outcome, status: saved.status, bankState: saved.bankState,
      financialState: resolution.financialState, paymentRequestId: saved.paymentRequestId })}\n`);
    return;
  }
  if (command === "link-forecast") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente o vínculo com --confirm-financial-actions.");
    const id = requireOption("id");
    const provisionId = requireOption("provision-id");
    if (!/^[a-zA-Z0-9_-]{8,170}$/.test(id) || !/^[a-zA-Z0-9_-]{1,170}$/.test(provisionId)) throw new PaymentCliError("ID da cobrança ou previsão inválido.");
    const confirmation = documentConfirmationOptions();
    const allocationsPath = option("account-allocations-file");
    let accountAllocations: ReturnType<typeof parseConfirmedAccountAllocations> | undefined;
    if (allocationsPath) {
      let parsed: unknown;
      try { parsed = JSON.parse(await readFile(resolve(allocationsPath), "utf8")); }
      catch { throw new PaymentCliError("Não foi possível ler o JSON de apropriações da guia."); }
      try { accountAllocations = parseConfirmedAccountAllocations(parsed, confirmation.amountCents); }
      catch { throw new PaymentCliError("As apropriações devem ter 2 a 20 contas distintas e somar exatamente o valor confirmado em centavos."); }
    }
    const token = await commandToken(email);
    const before = (await coalaRead(token, paymentReadPath({ command: "inspect", id }))).message as Record<string, unknown> | undefined;
    if (!before || before.id !== id || before.linkedExpenseId || before.paymentRequestId || !["document_pending", "pending_review", "suggestion_available"].includes(String(before.status))) {
      throw new PaymentCliError("A cobrança mudou ou já possui vínculo/pedido. Confira a caixa antes de prosseguir.");
    }
    try { confirmFinancialInboxDocument(before.classification as FinancialInboxClassification, confirmation); }
    catch { throw new PaymentCliError("A confirmação documental diverge da cobrança ou do código/valor. Nenhum vínculo foi feito."); }
    const provision = (await coalaRead(token, paymentReadPath({ command: "document", collection: "expenses", id: provisionId }))).doc as Record<string, unknown> | undefined;
    if (!provision || provision.id !== provisionId || provision.provisionType !== "forecast" || provision.status !== "provisioned"
      || provision.provisionCompetence !== confirmation.competence) {
      throw new PaymentCliError("A previsão não está aberta para a competência confirmada. Nenhum vínculo foi feito.");
    }
    if (!supplierNamesAreCompatible(confirmation.supplierName, provision.supplier)) {
      throw new PaymentCliError("O fornecedor confirmado não corresponde à previsão. Confira o nome na guia antes do vínculo; nenhum vínculo foi feito.");
    }
    if (!accountAllocations && !forecastAllocationsMatchConfirmedAmount(provision, confirmation.amountCents)) {
      throw new PaymentCliError("As apropriações da previsão não somam a guia; informe --account-allocations-file com os componentes reais. Nenhum vínculo foi feito.");
    }
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/link`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ provisionExpenseId: provisionId, documentConfirmation: confirmation,
        ...(accountAllocations ? { accountAllocations } : {}) }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`O Coala não confirmou o vínculo (HTTP ${response.status}). Consulte a cobrança antes de tentar novamente.`);
    const result = await paymentCliJson<{ expenseId?: string; message?: { linkedExpenseId?: string } }>(response);
    if (!result.expenseId || result.message?.linkedExpenseId !== result.expenseId) {
      throw new PaymentCliError("O Coala não devolveu o vínculo esperado. Consulte a cobrança antes de tentar novamente.");
    }
    stdout.write(`${JSON.stringify({ inboxId: id, provisionId, expenseId: result.expenseId, status: "linked" })}\n`);
    return;
  }
  if (command === "link-expense") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente o vínculo com --confirm-financial-actions.");
    const id = requireOption("id");
    const expenseId = requireOption("expense-id");
    const accountPlanId = requireOption("account-plan-id");
    const resultCenterId = requireOption("result-center-id");
    if (!/^[a-zA-Z0-9_-]{8,170}$/.test(id) || !/^[a-zA-Z0-9_-]{1,170}$/.test(expenseId)
      || !/^[a-zA-Z0-9_-]{1,180}$/.test(accountPlanId) || !/^[a-zA-Z0-9_-]{1,180}$/.test(resultCenterId)) {
      throw new PaymentCliError("ID de cobrança, despesa, conta ou centro inválido.");
    }
    const apportionmentsPath = option("apportionments-file");
    let apportionments: Array<{ resultCenter: string; percentage: number }> | undefined;
    if (apportionmentsPath) {
      let parsed: unknown;
      try { parsed = JSON.parse(await readFile(resolve(apportionmentsPath), "utf8")); }
      catch { throw new PaymentCliError("Não foi possível ler o JSON de rateio."); }
      if (!Array.isArray(parsed) || parsed.length < 2 || parsed.length > 20
        || parsed.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry)
          || typeof entry.resultCenter !== "string" || !entry.resultCenter.trim()
          || !Number.isFinite(entry.percentage) || entry.percentage <= 0 || entry.percentage > 100)
        || Math.abs(parsed.reduce((sum, entry) => sum + entry.percentage, 0) - 100) >= 0.001) {
        throw new PaymentCliError("Rateio inválido; informe unidades e percentuais que somem 100.");
      }
      apportionments = parsed.map((entry) => ({ resultCenter: entry.resultCenter.trim(), percentage: entry.percentage }));
    }
    const confirmation = documentConfirmationOptions();
    const token = await commandToken(email);
    const before = (await coalaRead(token, paymentReadPath({ command: "inspect", id }))).message as Record<string, unknown> | undefined;
    if (!before || before.id !== id || before.paymentRequestId || before.linkedExpenseId && before.linkedExpenseId !== expenseId
      || !["document_pending", "pending_review", "suggestion_available", "linked"].includes(String(before.status))) {
      throw new PaymentCliError("A cobrança mudou ou possui outro vínculo/pedido. Confira a caixa antes de prosseguir.");
    }
    try { confirmFinancialInboxDocument(before.classification as FinancialInboxClassification, confirmation); }
    catch { throw new PaymentCliError("A confirmação documental diverge da cobrança ou do código/valor. Nenhum vínculo foi feito."); }
    const expense = (await coalaRead(token, paymentReadPath({ command: "document", collection: "expenses", id: expenseId }))).doc as Record<string, unknown> | undefined;
    if (!expense || expense.id !== expenseId) throw new PaymentCliError("Despesa não encontrada. Nenhum vínculo foi feito.");
    try { assertConfirmedExistingExpense(expense, id, confirmation, { accountPlanId, resultCenterId, apportionments }); }
    catch { throw new PaymentCliError("A despesa ou parcela não coincide com valor, vencimento, competência e classificação confirmados. Nenhum vínculo foi feito."); }
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/link`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expenseId, documentConfirmation: confirmation,
        expenseAccountingConfirmation: { accountPlanId, resultCenterId, ...(apportionments ? { apportionments } : {}) } }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`O Coala não confirmou o vínculo (HTTP ${response.status}). Consulte a cobrança antes de tentar novamente.`);
    const result = await paymentCliJson<{ expenseId?: string; message?: { linkedExpenseId?: string; classification?: { barcode?: string } } }>(response);
    if (result.expenseId !== expenseId || result.message?.linkedExpenseId !== expenseId
      || result.message?.classification?.barcode !== confirmation.barcode) {
      throw new PaymentCliError("O Coala não devolveu o vínculo e código esperados. Consulte a cobrança antes de tentar novamente.");
    }
    stdout.write(`${JSON.stringify({ inboxId: id, expenseId, accountPlanId, resultCenterId, status: "linked" })}\n`);
    return;
  }
  if (command === "create-dare-expense") {
    if (!process.argv.includes("--confirm-financial-actions")) throw new PaymentCliError("Confirme explicitamente a criação com --confirm-financial-actions.");
    const id = requireOption("id");
    if (!/^[a-zA-Z0-9_-]{8,170}$/.test(id)) throw new PaymentCliError("ID da cobrança inválido.");
    let raw: unknown;
    try { raw = JSON.parse(await readFile(resolve(requireOption("manifest")), "utf8")); }
    catch { throw new PaymentCliError("Não foi possível ler o manifesto da despesa DARE."); }
    const parsed = inboxDareExpenseSchema.safeParse(raw);
    if (!parsed.success) throw new PaymentCliError("O manifesto DARE é inválido; confira PDF, guia, conta, centro e rateio.");
    const input = parsed.data;
    const token = await commandToken(email);
    const before = (await coalaRead(token, paymentReadPath({ command: "inspect", id }))).message as Record<string, unknown> | undefined;
    if (!before || before.id !== id || before.paymentRequestId
      || before.linkedExpenseId && before.linkedExpenseId !== `inbox_${id}`) {
      throw new PaymentCliError("A cobrança mudou ou já possui outro vínculo/pedido. Nenhuma despesa foi criada.");
    }
    const attachments = Array.isArray(before.attachments) ? before.attachments as Array<Record<string, unknown>> : [];
    if (!attachments.some((attachment) => attachment.id === input.sourceAttachmentId
      && attachment.sha256 === input.sourceAttachmentSha256 && attachment.archiveStatus === "stored")) {
      throw new PaymentCliError("O PDF arquivado não corresponde ao manifesto. Nenhuma despesa foi criada.");
    }
    try { confirmFinancialInboxDocument(before.classification as FinancialInboxClassification, input.documentConfirmation); }
    catch { throw new PaymentCliError("A guia e sua confirmação fiscal divergem. Nenhuma despesa foi criada."); }
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/expense`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(input), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`O Coala não confirmou a despesa DARE (HTTP ${response.status}). Consulte a cobrança antes de repetir.`);
    const result = await paymentCliJson<{ expenseId?: string; duplicate?: boolean }>(response);
    const expenseId = `inbox_${id}`;
    if (result.expenseId !== expenseId) throw new PaymentCliError("O Coala devolveu outra despesa. Consulte antes de repetir.");
    const expense = (await coalaRead(token, paymentReadPath({ command: "document", collection: "expenses", id: expenseId }))).doc as Record<string, unknown> | undefined;
    if (!expense || expense.financialInboxMessageId !== id
      || expense.inboxCreationFingerprint !== inboxDareExpenseFingerprint(input)
      || expense.accountPlan !== input.accountPlanId
      || expense.referenceResultCenterId !== input.referenceResultCenterId) {
      throw new PaymentCliError("A despesa criada não corresponde ao manifesto. Consulte antes de continuar.");
    }
    stdout.write(`${JSON.stringify({ inboxId: id, expenseId, duplicate: result.duplicate === true, status: "pending_link" })}\n`);
    return;
  }
  if (["find", "inspect", "document"].includes(command)) {
    const path = paymentReadPath({ command, query: option("query"), view: option("view"),
      cursor: option("cursor"), collection: option("collection"), id: option("id") });
    const token = await commandToken(email);
    const result = await coalaRead(token, path);
    stdout.write(`${JSON.stringify(summarizePaymentRead(command, result))}\n`);
    return;
  }
  const id = requireOption("id");
  if (!/^[a-zA-Z0-9_-]{8,170}$/.test(id)) throw new PaymentCliError("ID da solicitação inválido.");
  const token = await commandToken(email);
  if (command === "prepare-pix") {
    const amountCents = Number(requireOption("amount-cents"));
    const scheduledFor = requireOption("scheduled-for");
    const expenseId = requireOption("expense-id");
    const pixPayload = (await readFile(resolve(requireOption("pix-file")), "utf8")).trim();
    const body = await coalaRead(token, paymentReadPath({ command: "inspect", id }));
    const message = body.message;
    if (!message || typeof message !== "object" || Array.isArray(message)) throw new PaymentCliError("O Coala não retornou a cobrança esperada. Nenhuma ação foi feita.");
    const parsed = validatePaymentCliPixPreparation({ message: message as Record<string, unknown>, inboxMessageId: id,
      amountCents, scheduledFor, expenseId, pixPayload });
    const response = await paymentCliFetch(`${COALA_URL}/api/financial/inbox/${encodeURIComponent(id)}/pix-payment`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ scheduledFor, pixCopyPaste: parsed.payload }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new PaymentCliError(`O Coala não confirmou a preparação (HTTP ${response.status}). O resultado pode ser incerto; consulte a cobrança antes de tentar novamente.`);
    const current = (await paymentCliJson<{ request?: Record<string, unknown> }>(response)).request ?? {};
    try {
      if (current.sourceId !== id) throw new Error("source");
      validatePaymentCliPixAction({ request: current, action: "authorize", amountCents, scheduledFor, expenseId, pixPayloadSha256: parsed.payloadHash });
    } catch {
      throw new PaymentCliError("O Coala não confirmou os dados esperados após preparar. Consulte a solicitação; não repita o comando automaticamente.");
    }
    printStatus(current);
    stdout.write(`${JSON.stringify({ pixPayloadSha256: parsed.payloadHash })}\n`);
    return;
  }
  if (command === "prepare") {
    const amountCents = Number(requireOption("amount-cents"));
    const scheduledFor = requireOption("scheduled-for");
    const beneficiaryDocument = (option("beneficiary-document") ?? "").replace(/\D/g, "");
    const expenseId = requireOption("expense-id");
    const barcode = requireOption("barcode").replace(/[.\s-]/g, "");
    const body = await coalaRead(token, paymentReadPath({ command: "inspect", id }));
    const message = body.message;
    if (!message || typeof message !== "object" || Array.isArray(message)) throw new PaymentCliError("O Coala não retornou a cobrança esperada. Nenhuma ação foi feita.");
    validatePaymentCliPreparation({ message: message as Record<string, unknown>, inboxMessageId: id,
      amountCents, scheduledFor, beneficiaryDocument, expenseId, barcode });
    const current = await coalaPrepareInbox(token, id, { scheduledFor, beneficiaryDocument, barcode });
    try {
      if (current.sourceId !== id) throw new Error("source");
      validatePaymentCliAction({ request: current, action: "authorize", amountCents,
        scheduledFor, beneficiaryDocument, expenseId, barcode });
    } catch {
      throw new PaymentCliError("O Coala não confirmou os dados esperados após preparar. Consulte a solicitação; não repita o comando automaticamente.");
    }
    return printStatus(current);
  }
  const request = (await coalaGet(token)).find((item) => item.id === id);
  if (!request) throw new PaymentCliError("A solicitação não apareceu entre as 100 mais recentes da consulta autenticada. Consulte pelo Coala; nenhuma ação foi feita.");
  if (command === "status") return printStatus(request);
  if (command === "refresh") return printStatus(await coalaPost(token, id, "refresh"));

  if (command === "cancel-replace") {
    if (!process.argv.includes("--confirm-financial-actions")) {
      throw new PaymentCliError("Confirme explicitamente o cancelamento no banco e a substituição com --confirm-financial-actions.");
    }
    const amountCents = Number(requireOption("amount-cents"));
    const currentScheduledFor = requireOption("current-scheduled-for");
    const scheduledFor = requireOption("scheduled-for");
    const beneficiaryDocument = requireOption("beneficiary-document").replace(/\D/g, "");
    const expenseId = requireOption("expense-id");
    const barcode = requireOption("barcode").replace(/[.\s-]/g, "");
    validatePaymentCliCancellation({ request, amountCents, currentScheduledFor,
      replacementScheduledFor: scheduledFor, beneficiaryDocument, expenseId, barcode });
    const replacement = await coalaCancelAndReplace(token, id, scheduledFor);
    validatePaymentCliAction({ request: replacement, action: "authorize", amountCents,
      scheduledFor, beneficiaryDocument, expenseId, barcode });
    return printStatus(replacement);
  }

  const pixPayloadSha256 = option("pix-payload-sha256")?.toLowerCase();
  if (pixPayloadSha256) {
    if (command !== "authorize" && command !== "send") throw new PaymentCliError("Pix copia e cola aceita somente authorize e send.");
    const amountCents = Number(requireOption("amount-cents"));
    const scheduledFor = requireOption("scheduled-for");
    const expenseId = requireOption("expense-id");
    validatePaymentCliPixAction({ request, action: command, amountCents, scheduledFor, expenseId, pixPayloadSha256 });
    const current = await coalaPost(token, id, command === "authorize" ? "authorize" : "submit");
    printStatus(current);
    if (command === "send" && !current.interRequestId) throw new PaymentCliError("A resposta não confirmou identificador do Inter. Consulte o status antes de qualquer nova tentativa.");
    return;
  }
  const amountCents = Number(requireOption("amount-cents"));
  const scheduledFor = requireOption("scheduled-for");
  const beneficiaryDocument = (option("beneficiary-document") ?? "").replace(/\D/g, "");
  const expenseId = requireOption("expense-id");
  const barcode = requireOption("barcode").replace(/[.\s-]/g, "");
  if (command === "adjust-overdue") {
    const settlementAmountCents = Number(requireOption("settlement-amount-cents"));
    const lateChargeAmountCents = Number(requireOption("late-charge-cents"));
    const sourceAttachmentId = requireOption("source-attachment-id");
    const sourceAttachmentSha256 = requireOption("source-attachment-sha256").toLowerCase();
    const revision = validateOverdueSettlementCliRevision({ request, principalAmountCents: amountCents,
      settlementAmountCents, lateChargeAmountCents, scheduledFor, beneficiaryDocument, expenseId,
      barcode, sourceAttachmentId, sourceAttachmentSha256 });
    const current = await coalaAuthorizeOverdueRevision(token, id, revision);
    try {
      validatePaymentCliAction({ request: current, action: "send-adjusted", amountCents,
        scheduledFor, beneficiaryDocument, expenseId, barcode, settlementAmountCents,
        lateChargeAmountCents, sourceAttachmentId, sourceAttachmentSha256 });
    } catch {
      throw new PaymentCliError("O Coala não confirmou a revisão esperada do boleto vencido. Consulte o status; não repita o comando automaticamente.");
    }
    return printStatus(current);
  }
  const settlementAmountCents = command === "send-adjusted" ? Number(requireOption("settlement-amount-cents")) : undefined;
  const lateChargeAmountCents = command === "send-adjusted" ? Number(requireOption("late-charge-cents")) : undefined;
  const sourceAttachmentId = command === "send-adjusted" ? requireOption("source-attachment-id") : undefined;
  const sourceAttachmentSha256 = command === "send-adjusted" ? requireOption("source-attachment-sha256").toLowerCase() : undefined;
  validatePaymentCliAction({ request, action: command as "authorize" | "send" | "retry-send" | "send-adjusted", amountCents,
    scheduledFor, beneficiaryDocument, expenseId, barcode, settlementAmountCents, lateChargeAmountCents, sourceAttachmentId, sourceAttachmentSha256 });
  const current = await coalaPost(token, id, command === "authorize" ? "authorize" : "submit");
  printStatus(current);
  if ((command === "send" || command === "retry-send" || command === "send-adjusted") && !current.interRequestId) throw new PaymentCliError("A resposta não confirmou identificador do Inter. Consulte o status antes de qualquer nova tentativa.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error: unknown) => {
  process.stderr.write(`${paymentCliErrorMessage(error)}\n`);
  process.exitCode = 1;
});
