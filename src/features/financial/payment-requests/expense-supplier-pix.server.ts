import { createHash, randomUUID } from "node:crypto";
import { authAdmin, dbAdmin } from "@/lib/firebase-admin";
import { canAccessUnit } from "@/lib/unit-access";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { getInterPixStatus, mapInterPixStatus } from "@/lib/integrations/inter/pix-payments.server";
import { findInterBarcodePaymentsByCode } from "@/lib/integrations/inter/barcode-payments.server";
import { paymentBarcodeHash } from "../inbox/document-identity";
import { financialExpenseCompetenceMonth } from "../lib/expense-accounting-contract";
import { confirmSupplierPixSource, supplierPixConflict as conflict, type SupplierPixConfirmation } from "./supplier-pix-confirmation.server";
import type { BeneficiarySnapshot, ResolvedPaymentBeneficiary } from "../beneficiaries/types";
import { normalizeBrazilianDocument, normalizeDeclaredPixKey, normalizeValidatedPixKey, validBrazilianTaxId } from "../beneficiaries/normalization";
import { createBeneficiarySnapshot, resolveDeclaredEntityPixBeneficiary, resolveValidatedEntityPixBeneficiary } from "../beneficiaries/resolver.server";
import { assertExpenseAllowsNewPayment } from "../lib/source-settlement";
import { paymentRequestRef } from "./repository.server";
import type { PaymentActor, PixBankPaymentRequest } from "./types";
import { loadPurchasePixSource, assertPurchasePixIndication, assertPurchasePixSource, purchasePixSourceSnapshot, type PurchasePixIndicationInput, type PurchasePixIndication } from "./purchase-supplier-pix.server";

function attachedBoletoCode(data: FirebaseFirestore.DocumentData, installmentNumber?: number) {
  const installments = Array.isArray(data.installments) ? data.installments : [];
  const installment = installmentNumber == null ? installments[0]
    : installments.find((item: FirebaseFirestore.DocumentData) => item?.number === installmentNumber);
  const candidates = [
    data.boletoAttachment?.barcode, data.documentIdentity?.barcode, installment?.boletoAttachment?.barcode,
    installment?.documentIdentity?.barcode,
  ].filter(Boolean).map((value) => String(value).replace(/[^0-9]/g, ""));
  const distinct = [...new Set(candidates)];
  if (!distinct.length && !data.boletoAttachment && !installment?.boletoAttachment) return null;
  if (distinct.length !== 1 || !/^\d{47}$/.test(distinct[0])) conflict("A linha digitável do boleto arquivado é inconclusiva.");
  return distinct[0];
}

export async function assertArchivedBoletoUnused(data: FirebaseFirestore.DocumentData | undefined, expectedHash?: string) {
  if (!data || !expectedHash) return;
  const code = attachedBoletoCode(data);
  if (!code || paymentBarcodeHash(code) !== expectedHash) conflict("O boleto da despesa mudou após a confirmação.");
  const matches = await findInterBarcodePaymentsByCode(code, true);
  if (matches.some((order) => !["CANCELADO", "REJEITADO", "RECUSADO"].includes(String(order.statusPagamento ?? "").trim().toUpperCase()))) {
    conflict("O boleto preservado possui pagamento ou ordem no Inter. Confira antes de enviar Pix.");
  }
}

export function assertSupplierPixBeneficiary(beneficiary: ResolvedPaymentBeneficiary) {
  const document = normalizeBrazilianDocument(beneficiary.document);
  if (beneficiary.identityKind === "operator_declared_person") {
    if (!beneficiary.validated || beneficiary.sourceType !== "entity" || document
      || beneficiary.paymentMethod !== "pix_key" || !beneficiary.pixKeyType
      || !["phone", "email", "random"].includes(beneficiary.pixKeyType)
      || !beneficiary.pixKey || !normalizeDeclaredPixKey(beneficiary.pixKey, beneficiary.pixKeyType)
      || beneficiary.personRef?.namespace !== "main.entities"
      || beneficiary.personRef.id !== beneficiary.sourceId || !beneficiary.declarationFingerprint) {
      conflict("O perfil Pix declarado está incompleto.");
    }
    return "";
  }
  if (!beneficiary.validated || beneficiary.paymentMethod !== "pix_key" || !beneficiary.pixKeyType
    || !beneficiary.pixKey || !validBrazilianTaxId(document)
    || !normalizeValidatedPixKey(beneficiary.pixKey, beneficiary.pixKeyType, document)) {
    conflict("O fornecedor precisa ter CPF/CNPJ e chave Pix válida vinculados ao cadastro.");
  }
  return document;
}

export function supplierPixDestinationUnchanged(snapshot: BeneficiarySnapshot, beneficiary: ResolvedPaymentBeneficiary) {
  const current = createBeneficiarySnapshot(beneficiary);
  if (snapshot.identityKind === "operator_declared_person" || beneficiary.identityKind === "operator_declared_person") {
    return snapshot.identityKind === "operator_declared_person" && current.identityKind === "operator_declared_person"
      && !snapshot.documentHash && !current.documentHash && snapshot.name === current.name
      && snapshot.personRef?.namespace === "main.entities" && snapshot.personRef.id === beneficiary.sourceId
      && snapshot.declarationFingerprint === current.declarationFingerprint
      && snapshot.destinationHash === current.destinationHash && snapshot.sourceUpdatedAt === current.sourceUpdatedAt;
  }
  if (snapshot.documentHash !== current.documentHash || snapshot.sourceUpdatedAt !== current.sourceUpdatedAt) return false;
  if (snapshot.destinationHash) return snapshot.destinationHash === current.destinationHash;
  // Solicitações criadas antes do hash só podiam usar a chave CNPJ idêntica ao documento.
  return snapshot.pixKeyType === "cnpj" && beneficiary.pixKeyType === "cnpj"
    && snapshot.maskedPaymentDestination === current.maskedPaymentDestination
    && normalizeBrazilianDocument(beneficiary.pixKey) === normalizeBrazilianDocument(beneficiary.document);
}

function stableDeclaredJson(value: unknown): string {
  // Firestore may return nested map keys in a different order than the creation payload.
  const sorted = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sorted);
    if (item && typeof item === "object") {
      return Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, entry]) => [key, sorted(entry)]));
    }
    return item;
  };
  return JSON.stringify(sorted(JSON.parse(JSON.stringify(value))));
}

export function supplierPixSourceFingerprint(data: FirebaseFirestore.DocumentData | undefined) {
  if (!data) return "";
  const declared = data.supplierIdentity?.identityKind === "operator_declared_person";
  const fields = {
    supplierId: data.supplierId ?? null,
    document: normalizeBrazilianDocument(data.billingIdentity?.supplierTaxId),
    unitId: data.unitId ?? null,
    competenceMonth: financialExpenseCompetenceMonth(data),
    totalCents: Math.round(Number(data.totalValue) * 100),
    ...(declared ? {
      originModule: data.originModule ?? null,
      sourceType: data.sourceType ?? null,
      provisionType: data.provisionType ?? null,
      dueDate: data.dueDate?.toDate?.()?.toISOString?.().slice(0, 10) ?? String(data.dueDate ?? "").slice(0, 10),
      installments: data.installments ?? null,
      paymentMethod: data.paymentMethod ?? null,
      accountPlan: data.accountPlan ?? null,
      accountId: data.accountId ?? null,
      accountPlanName: data.accountPlanName ?? null,
      referenceResultCenterId: data.referenceResultCenterId ?? null,
      referenceResultCenterName: data.referenceResultCenterName ?? null,
      resultCenterId: data.resultCenterId ?? null,
      resultCenterName: data.resultCenterName ?? null,
      resultCenter: data.resultCenter ?? null,
      isApportioned: data.isApportioned ?? null,
      apportionments: data.apportionments ?? null,
      hasAccountAllocations: data.hasAccountAllocations ?? null,
      accountAllocations: data.accountAllocations ?? null,
      hasPersonAllocations: data.hasPersonAllocations ?? null,
      personAllocations: data.personAllocations ?? null,
      rateioCriterion: data.rateioCriterion ?? null,
      rateioFirstMonthMode: data.rateioFirstMonthMode ?? null,
      rateioEffectiveFrom: data.rateioEffectiveFrom ?? null,
      rateioVersionId: data.rateioVersionId ?? null,
      rateioPolicy: data.rateioPolicy ?? null,
      supplierIdentity: data.supplierIdentity,
    } : {}),
  };
  return createHash("sha256").update(declared ? stableDeclaredJson(fields) : JSON.stringify(fields)).digest("hex");
}

export function assertExpenseSupplierPixTarget(
  data: FirebaseFirestore.DocumentData | undefined,
  workspaceId: string,
  supplierEntityId: string,
  document: string,
  amountCents: number,
  confirmation?: PixBankPaymentRequest["supplierPixConfirmation"],
  indication?: PurchasePixIndication,
  installmentNumber?: number,
  expectedRequestId?: string,
) {
  if (!data || data.workspaceId !== workspaceId) conflict("Despesa indisponível no ambiente financeiro.");
  const installments = data.installments ?? [];
  const multiple = data.paymentMethod === "installments" && Array.isArray(installments) && installments.length > 1;
  const declared = data.supplierIdentity?.identityKind === "operator_declared_person";
  if (declared && (document || !data.cliCreationFingerprint || data.originModule !== "manual"
    || data.sourceType !== "cli_manual_expense" || data.provisionType !== "actual"
    || data.purchaseOrderId || data.financialInboxMessageId || data.reconciledProvisionId
    || data.provisionSeriesKey || data.sourceSettlement || data.sourceSettlementReversal
    || confirmation || indication || multiple || installmentNumber != null || data.paymentMethod !== "single"
    || !Array.isArray(installments) || installments.length !== 1 || installments[0]?.number !== 1
    || data.dueDate?.toMillis?.() !== installments[0]?.dueDate?.toMillis?.()
    || data.hasPersonAllocations === true || data.hasAccountAllocations === true
    || data.supplierIdentity.personRef?.namespace !== "main.entities"
    || data.supplierIdentity.personRef.id !== supplierEntityId
    || !data.supplierIdentity.declarationFingerprint || !data.supplierIdentity.destinationHash
    || !data.unitId || !data.dueDate || !financialExpenseCompetenceMonth(data)
    || !(data.accountPlan || data.accountId)
    || !(data.referenceResultCenterId || data.resultCenterId))) {
    conflict("A pessoa declarada exige despesa manual efetiva, pagamento único e vínculo confirmado.");
  }
  assertExpenseAllowsNewPayment(data, multiple ? "supplier_installment_pix" : undefined);
  if (document.length === 11 && (data.provisionType === "forecast" || !data.supplierId
    || !data.unitId || !data.dueDate || !financialExpenseCompetenceMonth(data)
    || !(data.accountPlan || data.accountId)
    || !(data.referenceResultCenterId || data.resultCenterId))) {
    conflict("A despesa da pessoa física precisa ser efetiva, vinculada e ter vencimento e classificação contábil.");
  }
  if (multiple && (data.boletoAttachment || data.documentIdentity?.barcode
    || installments.some((item: FirebaseFirestore.DocumentData) => item?.boletoAttachment || item?.documentIdentity?.barcode
      || item?.financialInboxMessageId))) {
    conflict("Despesa com Pix parcelado não pode conter cobrança da caixa ou boleto em nenhuma parcela.");
  }
  const boletoCode = attachedBoletoCode(data, installmentNumber);
  const boletoHash = boletoCode ? paymentBarcodeHash(boletoCode) : undefined;
  if (boletoHash !== confirmation?.replacedBoletoHash
    || (confirmation && financialExpenseCompetenceMonth(data) !== confirmation.competenceMonth)) {
    conflict("O boleto ou a competência da despesa diverge da confirmação do Pix.");
  }
  if (boletoHash) {
    const installment = installmentNumber == null ? installments[0]
      : installments.find((item: FirebaseFirestore.DocumentData) => item?.number === installmentNumber);
    const attachment = data.boletoAttachment ?? installment?.boletoAttachment;
    if (!attachment?.storagePath || normalizeBrazilianDocument(attachment.beneficiaryDocument) !== document
      || attachment.amountCents !== amountCents || attachment.competenceMonth !== confirmation?.competenceMonth) {
      conflict("O arquivo do boleto preservado diverge do CPF/CNPJ, valor ou competência do Pix.");
    }
  }
  const purchaseSingle = data.originModule === "purchasing" && data.purchaseOrderId
    && ["goods", "combined"].includes(data.purchaseExpenseRole);
  if (data.paymentMethod === "single" && Array.isArray(installments) && installments.length > 1) {
    conflict("Despesa de pagamento único possui parcelas incompatíveis.");
  }
  if (multiple && (confirmation || indication || data.originModule === "purchasing")) {
    conflict("Pix por parcela exige despesa manual sem indicação ou confirmação histórica.");
  }
  const target = multiple ? installments.find((item: FirebaseFirestore.DocumentData) => item?.number === installmentNumber) : null;
  const numbers = Array.isArray(installments) ? installments.map((item: FirebaseFirestore.DocumentData) => item?.number) : [];
  const cents = (value: unknown) => {
    const scaled = Number(value) * 100;
    return Number.isFinite(scaled) && Math.abs(Math.round(scaled) - scaled) < 1e-6
      ? Math.round(scaled) : NaN;
  };
  if (multiple && (!Number.isSafeInteger(installmentNumber) || !target || numbers.length !== new Set(numbers).size
    || numbers.some((number: unknown) => !Number.isSafeInteger(number) || Number(number) < 1)
    || installments.some((item: FirebaseFirestore.DocumentData) => !Number.isSafeInteger(cents(item?.value)) || cents(item.value) <= 0)
    || installments.reduce((sum: number, item: FirebaseFirestore.DocumentData) => sum + cents(item.value), 0) !== cents(data.totalValue)
    || data.paymentRequestId || data.linkedBankTransactionId)) {
    conflict("As parcelas da despesa ou o vínculo global são inválidos.");
  }
  if (!multiple && installmentNumber != null) conflict("A despesa não possui a parcela informada.");
  if (data.provisionType === "forecast" || data.status !== "pending" || (!multiple && data.paymentMethod !== "single")
    || data.paidAt || data.paymentState === "paid" || data.linkedBankTransactionId
    || data.financialInboxMessageId
    || (!Array.isArray(installments) && !purchaseSingle)
    || (multiple ? (!target || target.paidAt || target.status !== "pending" || target.linkedBankTransactionId
      || target.financialInboxMessageId || (target.paymentRequestId && target.paymentRequestId !== expectedRequestId)
      || cents(target.value) !== amountCents)
      : installments.some((item: FirebaseFirestore.DocumentData) => !item ||
        item.paidAt || item.status !== "pending" || item.linkedBankTransactionId
        || item.financialInboxMessageId || (item.paymentRequestId && item.paymentRequestId !== expectedRequestId)
        || cents(item.value) !== amountCents))) {
    conflict("A parcela precisa estar em aberto e corresponder ao valor do Pix.");
  }
  const description = String(data.description ?? "").trim().slice(0, 140);
  if (data.netPayableValue !== undefined && data.netPayableValue !== null
    && (!Number.isFinite(Number(data.netPayableValue))
      || cents(data.netPayableValue) !== (multiple ? cents(data.totalValue) : amountCents))) {
    conflict("O valor líquido da despesa diverge do Pix. Confira descontos antes de preparar ou enviar.");
  }
  if (!description || (multiple ? cents(target.value) : cents(data.totalValue)) !== amountCents
    || normalizeBrazilianDocument(data.billingIdentity?.supplierTaxId) !== (indication?.supplierTaxId ?? document)
    || (declared && data.supplierId !== supplierEntityId)
    || (indication
      ? data.supplierId !== indication.supplierEntityId || indication.beneficiaryEntityId !== supplierEntityId
      : document.length === 11 ? data.supplierId !== supplierEntityId : Boolean(data.supplierId && data.supplierId !== supplierEntityId))) {
    conflict("O valor ou a identidade do fornecedor diverge da despesa.");
  }
  return description;
}

const terminalPixStates = ["rejected", "approval_expired"];
export const SUPPLIER_PIX_HISTORY_LIMIT = 21;

export function hasConflictingSupplierPixHistory(
  rows: FirebaseFirestore.QueryDocumentSnapshot[],
  headId: string,
  previousId?: string,
) {
  if (rows.length >= SUPPLIER_PIX_HISTORY_LIMIT) return true;
  const linked = new Map(rows.map(row => [row.id, row]));
  let replacementId = headId;
  let priorId = previousId;
  const seen = new Set<string>([headId]);
  while (priorId) {
    const prior = linked.get(priorId);
    if (!prior || seen.has(priorId) || prior.get("sourceType") !== "expense_supplier_pix"
      || !terminalPixStates.includes(prior.get("status")) || !prior.get("interRequestId")
      || prior.get("paidAt") || prior.get("endToEndId")
      || (prior.get("supersededByPaymentRequestId") !== replacementId
        && !(replacementId === headId && !linked.has(headId) && !prior.get("supersededByPaymentRequestId")))) return true;
    seen.add(priorId);
    replacementId = priorId;
    priorId = prior.get("supersedesPaymentRequestId") ?? undefined;
  }
  return rows.some(row => !seen.has(row.id));
}

/** A whole-expense legacy order or an unlinked payment owns the entire obligation. */
export function assertSupplierPixInstallmentHistory(
  installments: FirebaseFirestore.DocumentData[],
  requestRows: FirebaseFirestore.QueryDocumentSnapshot[],
  paymentRows: FirebaseFirestore.QueryDocumentSnapshot[],
  workspaceId: string,
  installmentNumber: number,
  headId: string,
  previousId?: string,
) {
  if (requestRows.length >= 101 || paymentRows.length >= 101) conflict("Histórico de pagamentos extenso; confira a despesa manualmente.");
  const selected = requestRows.filter(row => row.get("installmentNumber") === installmentNumber);
  const cents = (value: unknown) => Math.round(Number(value) * 100);
  if (requestRows.some(row => {
    const number = row.get("installmentNumber");
    const item = installments.find(entry => entry.number === number);
    return !item || row.get("workspaceId") !== workspaceId || cents(row.get("amount")) !== cents(item.value)
      || row.get("sourceType") !== "expense_supplier_pix"
      || row.get("sourceId") !== row.get("expenseId")
      || (row.get("sourceType") === "expense_boleto" && item.paymentRequestId !== row.id)
      || (row.get("sourceType") === "expense_supplier_pix" && item.paymentRequestId !== row.id
        && !row.get("supersededByPaymentRequestId"));
  })) conflict("Existe ordem global ou solicitação incompatível para a despesa.");
  if (paymentRows.some(row => {
    const number = row.get("installmentNumber");
    const item = installments.find(entry => entry.number === number);
    const source = requestRows.find(request => request.id === row.get("paymentRequestId"));
    return !item || number === installmentNumber || row.get("workspaceId") !== workspaceId
      || cents(row.get("totalPaid")) !== cents(item.value) || !source
      || item.paymentRequestId !== row.get("paymentRequestId")
      || item.status !== "paid" || !item.paidAt;
  })) conflict("Existe pagamento global, duplicado ou divergente na despesa.");
  if (hasConflictingSupplierPixHistory(selected, headId, previousId)) conflict("A parcela já possui outra solicitação Pix.");
}

export async function assertSupplierPixBankClosed(
  previous: PixBankPaymentRequest,
  readBank = getInterPixStatus,
) {
  if (previous.sourceType !== "expense_supplier_pix" || !previous.interRequestId
    || !terminalPixStates.includes(previous.status) || previous.paidAt || previous.endToEndId) {
    conflict("A ordem anterior precisa estar recusada ou expirada, sem liquidação.");
  }
  const transaction = (await readBank(previous.interRequestId)).transacaoPix;
  if (!transaction || (transaction.codigoSolicitacao && transaction.codigoSolicitacao !== previous.interRequestId)
    || transaction.endToEnd || Math.round(Number(transaction.valor) * 100) !== Math.round(previous.amount * 100)
    || !terminalPixStates.includes(mapInterPixStatus(transaction.status))) {
    conflict("O Inter não confirmou o encerramento da ordem anterior sem pagamento.");
  }
}

export async function prepareExpenseSupplierPix(
  expenseId: string,
  supplierEntityId: string,
  amountCents: number,
  workspaceId: string,
  actor: PaymentActor,
  confirmation?: SupplierPixConfirmation,
  replacementOf?: string,
  readBank = getInterPixStatus,
  onBeforeTransaction?: () => Promise<void>,
  indicationInput?: PurchasePixIndicationInput,
  installmentNumber?: number,
  scheduledFor?: string,
  operatorDeclaredPerson?: true,
) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const dateParts = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const today = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
  const parsedDate = scheduledFor ? new Date(`${scheduledFor}T12:00:00Z`) : null;
  if (scheduledFor && (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledFor)
    || !parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== scheduledFor
    || scheduledFor < today)) conflict("A data programada do Pix é inválida ou passou.");
  if (operatorDeclaredPerson && (!scheduledFor || confirmation || indicationInput || installmentNumber != null)) {
    conflict("A pessoa declarada exige Pix único de despesa manual.");
  }
  const sourceExpenseId = expenseId;
  const user = await dbAdmin.collection("users").doc(actor.uid).get();
  if (!user.exists || user.get("isActive") === false) conflict("Operador do Pix indisponível.");
  const profileId = String(user.get("profileId") ?? "").trim();
  const profile = profileId ? await dbAdmin.collection("profiles").doc(profileId).get() : null;
  const claims = profileId ? null : (await authAdmin.getUser(actor.uid)).customClaims;
  const isDefaultAdmin = profileId ? profile?.get("isDefaultAdmin") === true
    : claims?.profileId ? false : claims?.isDefaultAdmin === true;
  const assertUnitAccess = (data: FirebaseFirestore.DocumentData | undefined) => {
    if (!data || !canAccessUnit(user.data()!, String(data.unitId ?? ""), { isDefaultAdmin })) {
      conflict("Operador sem acesso à unidade da despesa Pix.");
    }
  };
  if (confirmation) {
    expenseId = await confirmSupplierPixSource(expenseId, supplierEntityId, amountCents, workspaceId, actor, confirmation, assertUnitAccess);
  }
  const beneficiaryReference = { sourceType: "entity", sourceId: supplierEntityId } as const;
  const beneficiary = operatorDeclaredPerson
    ? await resolveDeclaredEntityPixBeneficiary(supplierEntityId)
    : await resolveValidatedEntityPixBeneficiary(supplierEntityId);
  if (Boolean(operatorDeclaredPerson) !== (beneficiary.identityKind === "operator_declared_person")) {
    conflict("Confirme explicitamente o modo de identidade do favorecido.");
  }
  const document = assertSupplierPixBeneficiary(beneficiary);

  const expenseRef = financialDbAdmin.collection("expenses").doc(expenseId);
  const initialExpense = await expenseRef.get();
  const declaredClaimId = operatorDeclaredPerson ? String(initialExpense.get("cliBusinessClaimId") ?? "") : "";
  const declaredClaimRef = declaredClaimId
    ? financialDbAdmin.collection("expenseCliBusinessClaims").doc(declaredClaimId) : null;
  const previousRef = replacementOf ? paymentRequestRef(replacementOf) : null;
  const previousSnapshot = previousRef ? await previousRef.get() : null;
  const previous = previousSnapshot?.exists
    ? { ...previousSnapshot.data(), id: previousSnapshot.id } as PixBankPaymentRequest
    : null;
  const orderId = String(initialExpense.get("purchaseOrderId") ?? "");
  const purchaseSource = orderId && initialExpense.get("purchaseExpenseRole") !== "freight"
    ? await loadPurchasePixSource(orderId) : null;
  const purchasePixSource = purchaseSource ? purchasePixSourceSnapshot(orderId, purchaseSource, amountCents) : undefined;
  if (indicationInput && (!purchaseSource || confirmation || replacementOf || !validBrazilianTaxId(document)
    || !/^\d{44}$/.test(indicationInput.invoiceAccessKey)
    || purchaseSource.order.invoiceAccessKey !== indicationInput.invoiceAccessKey
    || !String(purchaseSource.order.fiscal?.issuerCnpj ?? purchaseSource.order.fiscal?.supplierDocument ?? "").trim()
    || purchaseSource.supplierTaxId.length !== 14)) {
    conflict("A indicação exige compra confirmada com NF e recebedor Pix validado.");
  }
  if (purchaseSource && purchaseSource.supplierTaxId === document && indicationInput) {
    conflict("A indicação excepcional só se aplica quando fornecedor fiscal e favorecido são distintos.");
  }
  if (purchaseSource && purchaseSource.supplierTaxId !== document && !indicationInput && !previous?.purchasePixIndication) {
    conflict("O favorecido difere do fornecedor da nota; confirme expressamente a indicação.");
  }
  const purchasePixIndication: PurchasePixIndication | undefined = indicationInput && purchaseSource ? {
    purchaseOrderId: orderId, supplierEntityId: purchaseSource.order.supplierId,
    supplierTaxId: purchaseSource.supplierTaxId, beneficiaryEntityId: supplierEntityId,
    unitId: purchaseSource.order.destinationKioskId,
    amountCents, invoiceAccessKey: indicationInput.invoiceAccessKey,
    orderFingerprint: purchaseSource.fingerprint,
    reason: indicationInput.reason.trim(), evidence: indicationInput.evidence.trim(),
    confirmedBy: actor.uid, confirmedAt: new Date().toISOString(),
  } : previous?.purchasePixIndication;
  if (purchasePixIndication && (purchasePixIndication.reason.length < 10 || purchasePixIndication.evidence.length < 10)) {
    conflict("Informe motivo e evidência fiscal da indicação do favorecido.");
  }
  const requestRef = paymentRequestRef(replacementOf
    ? `supplier_pix_retry_${createHash("sha256").update(replacementOf).digest("hex")}`
    : `expense_supplier_pix_${expenseId}${installmentNumber == null ? "" : `_${installmentNumber}`}`);
  if (replacementOf && (!previous || previous.workspaceId !== workspaceId || previous.expenseId !== expenseId
    || previous.sourceId !== expenseId || previous.beneficiaryReference?.sourceType !== "entity"
    || previous.beneficiaryReference.sourceId !== supplierEntityId
    || !previous.beneficiarySnapshot
    || !supplierPixDestinationUnchanged(previous.beneficiarySnapshot, beneficiary)
    || (previous.scheduledFor && !scheduledFor)
    || Math.round(previous.amount * 100) !== amountCents
    || (previous.installmentNumber ?? undefined) !== installmentNumber
    || (previous.supersededByPaymentRequestId && previous.supersededByPaymentRequestId !== requestRef.id))) {
    conflict("A solicitação anterior diverge da despesa ou do favorecido.");
  }
  if (previous && !previous.supersededByPaymentRequestId) await assertSupplierPixBankClosed(previous, readBank);
  const before = confirmation || previous ? initialExpense.data() : undefined;
  const code = before ? attachedBoletoCode(before, installmentNumber) : null;
  if (confirmation && Boolean(code) !== confirmation.allowExistingBoleto) {
    conflict("A confirmação para preservar o boleto diverge dos anexos atuais.");
  }
  const replacedBoletoHash = code ? paymentBarcodeHash(code) : null;
  if (code && !replacedBoletoHash) conflict("Não foi possível identificar o boleto preservado.");
  const supplierPixConfirmation: PixBankPaymentRequest["supplierPixConfirmation"] = confirmation ? {
    competenceMonth: confirmation.competenceMonth,
    previousPaidRequestId: confirmation.previousPaidRequestId,
    ...(replacedBoletoHash ? { replacedBoletoHash } : {}),
  } : previous?.supplierPixConfirmation;
  await assertArchivedBoletoUnused(before, supplierPixConfirmation?.replacedBoletoHash);
  const now = new Date().toISOString();
  const idempotencyKey = randomUUID();
  await onBeforeTransaction?.();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const [expense, existing, declaredClaim] = await Promise.all([
      transaction.get(expenseRef), transaction.get(requestRef),
      declaredClaimRef ? transaction.get(declaredClaimRef) : Promise.resolve(null),
    ]);
    const data = expense.data();
    if (operatorDeclaredPerson && (data?.supplierIdentity?.identityKind !== "operator_declared_person"
      || data.supplierIdentity.personRef?.namespace !== "main.entities"
      || data.supplierIdentity.personRef.id !== supplierEntityId
      || data.supplierIdentity.declarationFingerprint !== beneficiary.declarationFingerprint
      || data.supplierIdentity.destinationHash !== createBeneficiarySnapshot(beneficiary).destinationHash)) {
      conflict("A identidade ou o destino declarado diverge da despesa.");
    }
    assertUnitAccess(data && purchaseSource && !data.unitId
      ? { ...data, unitId: purchaseSource.order.destinationKioskId } : data);
    const expenseDocument = normalizeBrazilianDocument(data?.billingIdentity?.supplierTaxId);
    if (confirmation && (document !== confirmation.beneficiaryDocument || (expenseDocument && expenseDocument !== document))) {
      conflict("O CPF/CNPJ fiscal da despesa mudou durante a confirmação.");
    }
    if (purchaseSource && (!data || data.purchaseOrderId !== orderId || data.originModule !== "purchasing"
      || !["goods", "combined"].includes(data.purchaseExpenseRole)
      || (data.supplierId && data.supplierId !== purchaseSource.order.supplierId)
      || (data.unitId && data.unitId !== purchaseSource.order.destinationKioskId)
      || (expenseDocument && expenseDocument !== purchaseSource.supplierTaxId)
      || purchaseSource.order.linkedExpenseId !== expenseId)) {
      conflict("A despesa da compra diverge do pedido ou do fornecedor fiscal.");
    }
    const canonicalDocument = purchaseSource?.supplierTaxId ?? document;
    const billingPatch = data ? {
      ...(!expenseDocument && (confirmation || purchaseSource)
        ? { billingIdentity: { ...data.billingIdentity, supplierTaxId: canonicalDocument } } : {}),
      ...(!data.supplierId && (confirmation || purchaseSource)
        ? { supplierId: purchaseSource?.order.supplierId ?? supplierEntityId } : {}),
      ...(!data.unitId && purchaseSource ? { unitId: purchaseSource.order.destinationKioskId } : {}),
      ...(purchaseSource ? {
        purchaseInvoiceAccessKey: purchaseSource.order.invoiceAccessKey ?? null,
        purchaseInvoiceNumber: purchaseSource.order.invoiceNumber ?? purchaseSource.order.fiscal?.number ?? null,
      } : {}),
    } : {};
    const target: FirebaseFirestore.DocumentData | undefined = data ? { ...data, ...billingPatch,
      ...(purchasePixIndication ? { purchasePixIndication } : {}) } : undefined;
    if (purchasePixSource && purchaseSource) assertPurchasePixSource(expenseId, target, purchasePixSource, purchaseSource);
    if (purchasePixIndication && purchaseSource) {
      if (data?.purchasePixIndication && data.purchasePixIndication.orderFingerprint !== purchasePixIndication.orderFingerprint) {
        conflict("A indicação do favorecido da despesa mudou.");
      }
      assertPurchasePixIndication(expenseId, target, purchasePixIndication, purchaseSource);
    }
    const description = assertExpenseSupplierPixTarget(target, workspaceId, supplierEntityId, document, amountCents, supplierPixConfirmation, purchasePixIndication, installmentNumber, existing.exists ? requestRef.id : previous?.id ?? requestRef.id);
    const sourceFingerprint = supplierPixSourceFingerprint(target);
    if (operatorDeclaredPerson && (!declaredClaim?.exists || !target
      || target.cliBusinessClaimId !== declaredClaimId
      || declaredClaim.get("workspaceId") !== workspaceId
      || declaredClaim.get("expenseId") !== expenseId
      || declaredClaim.get("cliCreationFingerprint") !== target.cliCreationFingerprint
      || declaredClaim.get("declaredSourceFingerprint") !== sourceFingerprint)) {
      conflict("A origem da despesa declarada diverge da reserva de criação.");
    }
    const multiple = target?.paymentMethod === "installments" && target.installments.length > 1;
    if (multiple && target.supplierPixInstallmentLock
      && (target.supplierPixInstallmentLock.version !== 1
        || target.supplierPixInstallmentLock.sourceFingerprint !== sourceFingerprint)) {
      conflict("A trava da despesa parcelada diverge da origem Pix.");
    }
    const linkedRequestId = multiple
      ? target.installments.find((item: FirebaseFirestore.DocumentData) => item.number === installmentNumber)?.paymentRequestId
      : data?.paymentRequestId;
    const [payments, requests] = await Promise.all([
      transaction.get(financialDbAdmin.collection("payments").where("expenseId", "==", expenseId).limit(multiple ? 101 : 1)),
      transaction.get(financialDbAdmin.collection("bankPaymentRequests").where("expenseId", "==", expenseId).limit(multiple ? 101 : SUPPLIER_PIX_HISTORY_LIMIT)),
    ]);
    if (multiple) assertSupplierPixInstallmentHistory(target.installments, requests.docs, payments.docs,
      workspaceId, installmentNumber!, requestRef.id, previous?.id);
    if (existing.exists) {
      const prior = { ...existing.data(), id: existing.id } as PixBankPaymentRequest;
      if ((multiple && !target.supplierPixInstallmentLock) || linkedRequestId !== prior.id || prior.workspaceId !== workspaceId
        || prior.sourceType !== "expense_supplier_pix" || prior.expenseId !== expenseId
        || (prior.supersedesPaymentRequestId ?? undefined) !== replacementOf
        || prior.beneficiaryReference.sourceId !== supplierEntityId
        || (prior.scheduledFor ?? null) !== (scheduledFor ?? null)
        || !supplierPixDestinationUnchanged(prior.beneficiarySnapshot, beneficiary)
        || Math.round(prior.amount * 100) !== amountCents || prior.description !== description
        || (prior.installmentNumber ?? undefined) !== installmentNumber
        || ((multiple || prior.supplierPixSourceFingerprint) && prior.supplierPixSourceFingerprint !== sourceFingerprint)
        || prior.supplierPixConfirmation?.competenceMonth !== supplierPixConfirmation?.competenceMonth
        || prior.supplierPixConfirmation?.previousPaidRequestId !== supplierPixConfirmation?.previousPaidRequestId
        || prior.supplierPixConfirmation?.replacedBoletoHash !== supplierPixConfirmation?.replacedBoletoHash
        || prior.purchasePixIndication?.orderFingerprint !== purchasePixIndication?.orderFingerprint
        || prior.purchasePixIndication?.beneficiaryEntityId !== purchasePixIndication?.beneficiaryEntityId
        || prior.purchasePixIndication?.reason !== purchasePixIndication?.reason
        || prior.purchasePixIndication?.evidence !== purchasePixIndication?.evidence
        || prior.purchasePixSource?.orderFingerprint !== purchasePixSource?.orderFingerprint
        || (prior.purchasePixIndication && data?.purchasePixIndication?.confirmedAt !== prior.purchasePixIndication.confirmedAt)) {
        conflict("Já existe uma solicitação com dados diferentes para esta despesa.");
      }
      return { id: prior.id, status: prior.status, ...(confirmation ? { expenseId } : {}) };
    }

    const prior = previous && requests.docs.find(row => row.id === previous.id);
    if ((previous && linkedRequestId !== previous.id)
      || (!previous && linkedRequestId) || (!multiple && !payments.empty)
      || (!multiple && hasConflictingSupplierPixHistory(requests.docs, requestRef.id, previous?.id))
      || (previous && (!prior || prior.get("interRequestId") !== previous.interRequestId
        || prior.get("status") !== previous.status || prior.get("supersededByPaymentRequestId")
        || prior.get("description") !== description))) {
      conflict("A despesa já possui pagamento, outra solicitação bancária ou histórico divergente.");
    }

    const request: Omit<PixBankPaymentRequest, "id"> = {
      workspaceId, sourceType: "expense_supplier_pix", sourceId: expenseId, expenseId,
      ...(installmentNumber == null ? {} : { installmentNumber }),
      beneficiaryReference, beneficiarySnapshot: createBeneficiarySnapshot(beneficiary, now),
      ...(scheduledFor ? { scheduledFor } : {}),
      amount: amountCents / 100, description, status: "awaiting_financial_authorization",
      supplierPixSourceFingerprint: sourceFingerprint,
      idempotencyKey, createdAt: now, updatedAt: now, createdBy: actor.uid,
      ...(supplierPixConfirmation ? { supplierPixConfirmation } : {}),
      ...(purchasePixIndication ? { purchasePixIndication } : {}),
      ...(purchasePixSource ? { purchasePixSource } : {}),
      ...(previous ? { supersedesPaymentRequestId: previous.id } : {}),
    };
    transaction.create(requestRef, request);
    if (previousRef) {
      transaction.update(previousRef, { supersededByPaymentRequestId: requestRef.id, updatedAt: now });
      transaction.create(previousRef.collection("events").doc(), {
        type: "SUPPLIER_PIX_REPLACED", at: now, actorId: actor.uid, replacementId: requestRef.id,
      });
    }
    transaction.update(expenseRef, { ...billingPatch,
      ...(purchasePixIndication ? { purchasePixIndication } : {}),
      ...(multiple ? { installments: target.installments.map((item: FirebaseFirestore.DocumentData) =>
        item.number === installmentNumber ? { ...item, paymentRequestId: requestRef.id } : item),
        supplierPixInstallmentLock: target.supplierPixInstallmentLock ?? {
          version: 1, sourceFingerprint, firstPaymentRequestId: requestRef.id,
        } }
        : { paymentRequestId: requestRef.id }), updatedAt: now, updatedBy: actor.uid });
    transaction.create(requestRef.collection("events").doc(), {
      type: "PAYMENT_REQUEST_CREATED", at: now, actorId: actor.uid,
      status: request.status, sourceType: request.sourceType, sourceId: expenseId, amount: request.amount,
      ...(scheduledFor ? { scheduledFor } : {}),
      ...(supplierPixConfirmation ? { supplierPixConfirmation, sourceExpenseId } : {}),
      ...(purchasePixIndication ? { purchasePixIndication: {
        confirmedBy: purchasePixIndication.confirmedBy,
        confirmedAt: purchasePixIndication.confirmedAt,
        orderFingerprint: purchasePixIndication.orderFingerprint,
      } } : {}),
    });
    return { id: requestRef.id, status: request.status, ...(confirmation ? { expenseId } : {}) };
  });
}
