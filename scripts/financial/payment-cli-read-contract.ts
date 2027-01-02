import { PaymentCliError } from "./payment-cli-transport";
import { pepperEvidenceHeaders, pepperEvidencePairSchema, pepperEvidenceView } from "../../src/features/financial/inbox/pepper-recurring-evidence-contract";

type RecordValue = Record<string, unknown>;

export function pepperEvidenceRequest(previousId: string, currentId: string) {
  const pair = pepperEvidencePairSchema.safeParse({ previousId, currentId });
  if (!pair.success) throw new PaymentCliError("Informe dois identificadores de cobrança válidos e distintos.");
  return {
    path: `/api/financial/data?view=${pepperEvidenceView}`,
    headers: {
      [pepperEvidenceHeaders.previous]: pair.data.previousId,
      [pepperEvidenceHeaders.current]: pair.data.currentId,
    },
  };
}

export function paymentReadPath(input: {
  command: string; query?: string; view?: string; cursor?: string; collection?: string; id?: string;
}) {
  if (input.command === "find") {
    const query = input.query?.trim() ?? "";
    if (query.length < 3 || query.length > 120) throw new PaymentCliError("Busca exige de 3 a 120 caracteres.");
    const view = input.view || "work";
    if (!["work", "identified"].includes(view)) throw new PaymentCliError("Visão inválida.");
    const params = new URLSearchParams({ q: query, view, limit: "25" });
    if (input.cursor) {
      if (!/^[a-zA-Z0-9_-]{1,2000}$/.test(input.cursor)) throw new PaymentCliError("Cursor inválido.");
      params.set("cursor", input.cursor);
    }
    return `/api/financial/inbox?${params}`;
  }
  if (!input.id || !/^[a-zA-Z0-9_-]{1,170}$/.test(input.id)) throw new PaymentCliError("ID inválido.");
  if (input.command === "inspect") return `/api/financial/inbox/${encodeURIComponent(input.id)}`;
  if (input.command === "document" && ["expenses", "bankPaymentRequests", "transactions"].includes(input.collection ?? "")) {
    return `/api/financial/data?${new URLSearchParams({ path: `${input.collection}/${input.id}` })}`;
  }
  throw new PaymentCliError("Consulta não permitida.");
}

function pick(value: unknown, keys: string[]): RecordValue | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as RecordValue;
  return Object.fromEntries(keys.filter((key) => Object.hasOwn(record, key)).map((key) => [key, record[key]]));
}

const inboxKeys = ["id", "status", "subject", "receivedAt", "linkedExpenseId", "paymentRequestId",
  "classification", "resolution", "provisionSuggestion", "expenseSuggestion", "existingBankPayment", "existingSettlement"];

function inboxSummary(value: unknown) {
  const result = pick(value, inboxKeys);
  const attachments = (value as RecordValue | null)?.attachments;
  if (result && Array.isArray(attachments)) result.attachments = attachments.map((attachment) => {
    const item = pick(attachment, ["id", "filename", "sha256", "archiveStatus", "extractionStatus"]);
    if (item) item.hints = pick((attachment as RecordValue).extractedHints,
      ["supplierName", "supplierTaxId", "competence", "dueDate", "amountCents", "barcode", "confidence"]);
    return item;
  });
  return result;
}

function nonnegativeInteger(value: unknown) {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? value as number : null;
}

function reviewSummary(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as RecordValue;
  const sourceFields = source.fields && typeof source.fields === "object" && !Array.isArray(source.fields)
    ? source.fields as RecordValue : {};
  const fields = Object.fromEntries(["supplierName", "supplierTaxId", "purchaseDate", "totalCents", "accountPlanId"]
    .filter((name) => typeof sourceFields[name] === "string" && ["filled", "changed", "unchanged"].includes(sourceFields[name]))
    .map((name) => [name, sourceFields[name]]));
  return { fields, filledFieldCount: nonnegativeInteger(source.filledFieldCount),
    changedFieldCount: nonnegativeInteger(source.changedFieldCount),
    filledItemCount: nonnegativeInteger(source.filledItemCount),
    editedItemCount: nonnegativeInteger(source.editedItemCount),
    removedItemCount: nonnegativeInteger(source.removedItemCount),
    itemCountChanged: typeof source.itemCountChanged === "boolean" ? source.itemCountChanged : null };
}

function inboxInspectSummary(value: unknown) {
  const result = inboxSummary(value);
  if (!result) return null;
  const source = value as RecordValue;
  result.localPurchaseId = source.localPurchaseId ?? null;
  result.mobilePurchaseAnalysisResult = pick(source.mobilePurchaseAnalysisResult,
    ["status", "missingFields", "reason", "attempt", "completedAt", "source", "openaiCalls"]);
  const analysisResult = result.mobilePurchaseAnalysisResult as RecordValue | null;
  const usage = (source.mobilePurchaseAnalysisResult as RecordValue | null)?.usage;
  if (analysisResult && Array.isArray(usage)) analysisResult.usage = usage.map((entry) =>
    pick(entry, ["stage", "model", "inputTokens", "outputTokens", "durationMs", "usageKnown"]));
  result.reviewDifference = reviewSummary(source.reviewDifference);
  return result;
}

export function summarizePaymentRead(command: string, body: RecordValue) {
  if (command === "find") return {
    messages: Array.isArray(body.messages) ? body.messages.map(inboxSummary) : [],
    nextCursor: body.nextCursor ?? null,
    searchTruncated: body.searchTruncated ?? null,
    searchIndexed: body.searchIndexed ?? null,
    coverage: "Somente a página e visão consultadas; resultado vazio não comprova inexistência de despesa, solicitação ou pagamento.",
  };
  if (command === "inspect") return { message: inboxInspectSummary(body.message) };
  const doc = pick(body.doc, ["id", "status", "description", "supplier", "supplierId", "supplierName",
    "amount", "amountCents", "totalAmount", "totalValue", "dueDate", "competence", "competenceMonth", "competenceDate", "paymentDate",
    "workspaceId", "unitId", "unit", "accountPlan", "accountId", "resultCenter", "resultCenterId", "referenceResultCenterId", "isApportioned", "financialInboxMessageId", "sourceType", "sourceId", "expenseId",
    "paymentRequestId", "paymentRail", "barcodeSnapshot", "interRequestId", "bankStatus", "bankObservation", "submissionStartedAt",
    "financialDocumentIdentity", "installments", "isForecast", "provisionStatus", "paidAt", "resultCenterName", "accountPlanName",
    "unitName", "purchaseOrderId", "purchaseExpenseRole", "apportionments", "hasAccountAllocations", "accountAllocations", "provisionSeriesKey", "provisionKind", "provisionType", "provisionCompetence", "provisionReconciliationStatus", "reconciledExpenseId", "reconciledProvisionId", "name", "notes",
    "statementTransactionId", "bankTransactionId", "linkedTransactionId", "importedFrom", "documentNumber", "documentReference",
    "externalReference", "receiptNumber", "legalEntitySnapshot", "statementReconciliationStatus", "bankLiquidationObservedAt",
    "lastError", "submissionAttemptCount", "settlementRevision", "requestedSettlementAmount", "requestedLateChargeAmount",
    "date", "type", "direction", "bankPaymentTransactionId", "linkedBankTransactionId", "importSessionId", "importItemId"]);
  if (doc) doc.bankStatementData = pick((body.doc as RecordValue).bankStatementData,
    ["idTransacao", "codigoTransacao", "dataPagamento", "dataTransacao", "dataVencimento", "dataVencimentoTitulo",
      "valor", "valorPago", "valorPagar", "valorNominal", "descricao", "numeroDocumento", "codBarraLinhaDigitavel",
      "codigoBarras", "linhaDigitavel", "statusPagamento", "nomeBeneficiario", "cpfCnpjBeneficiario"]);
  return { doc };
}
