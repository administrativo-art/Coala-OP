import { interOverdueMinimumCents } from "./inter-overdue-quote";

export type PaymentSubmissionRetrySnapshot = {
  status?: string | null;
  interRequestId?: string | null;
  submissionStartedAt?: string | null;
  submissionAttemptCount?: number | null;
  lastError?: { code?: string | null; details?: string | null; occurredAt?: string | null } | null;
};

export type PaymentBankPreflightSnapshot = {
  bankPreflight?: {
    checkedAt?: string | null;
    outcome?: string | null;
  } | null;
};

export function paymentSubmissionAttemptCount(input: PaymentSubmissionRetrySnapshot) {
  const stored = Number(input.submissionAttemptCount);
  if (Number.isSafeInteger(stored) && stored >= 0) return stored;
  return input.submissionStartedAt ? 1 : 0;
}

/**
 * A single retry is allowed only after a definitive request rejection. HTTP
 * 400 cannot represent an accepted payment, and the retry still performs the
 * bank lookup before issuing another POST. An explicit minimum from Inter
 * requires a settlement revision instead of repeating the rejected amount.
 * Ambiguous and transient failures remain blocked for manual reconciliation.
 */
export function canRetryDefinitivelyRejectedPayment(input: PaymentSubmissionRetrySnapshot) {
  return input.status === "failed"
    && !input.interRequestId
    && Boolean(input.submissionStartedAt)
    && input.lastError?.code === "INTER_HTTP_400"
    && interOverdueMinimumCents(input.lastError) === null
    && paymentSubmissionAttemptCount(input) === 1;
}

const UNCERTAIN_PIX_FAILURES = new Set(["INTER_HTTP_502", "INTER_HTTP_503", "INTER_HTTP_504", "INTER_REQUEST_FAILED"]);

export function needsSupplierPixBankCheck(input: PaymentSubmissionRetrySnapshot & {
  sourceType?: string;
  paymentRail?: string;
  paidAt?: string | null;
  endToEndId?: string | null;
  supersededByPaymentRequestId?: string | null;
}) {
  return input.sourceType === "expense_supplier_pix"
    && (input.paymentRail == null || input.paymentRail === "pix")
    && input.status === "failed"
    && !input.interRequestId
    && !input.endToEndId
    && !input.paidAt
    && !input.supersededByPaymentRequestId
    && Boolean(input.submissionStartedAt)
    && paymentSubmissionAttemptCount(input) > 0
    && UNCERTAIN_PIX_FAILURES.has(input.lastError?.code ?? "");
}

/** The bank explicitly allows removing its optional beneficiary field for this rejection. */
export function omitRejectedBeneficiaryDocument(input: PaymentSubmissionRetrySnapshot & {
  sourceType?: string | null;
  paymentRail?: string | null;
}) {
  if (!canRetryDefinitivelyRejectedPayment(input)
    || input.sourceType !== "financial_inbox" || input.paymentRail !== "barcode") return false;
  const details = String(input.lastError?.details ?? "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return details.includes("cpf/cnpj do beneficiario incorreto")
    && details.includes("remova o atributo enviado");
}

export function canCreateCorrectedPaymentRequest(input: PaymentSubmissionRetrySnapshot & {
  sourceType?: string | null;
  paymentRail?: string | null;
  supersededByPaymentRequestId?: string | null;
}) {
  return input.sourceType === "financial_inbox"
    && input.paymentRail === "barcode"
    && input.status === "failed"
    && !input.interRequestId
    && !input.supersededByPaymentRequestId
    && input.lastError?.code === "INTER_HTTP_400"
    && paymentSubmissionAttemptCount(input) >= 2;
}

export function hasFreshClearBankPreflight(
  input: PaymentBankPreflightSnapshot,
  now = Date.now(),
  maximumAgeMs = 5 * 60_000,
) {
  if (input.bankPreflight?.outcome !== "clear") return false;
  const checkedAt = Date.parse(String(input.bankPreflight.checkedAt ?? ""));
  const age = now - checkedAt;
  return Number.isFinite(checkedAt) && age >= 0 && age <= maximumAgeMs;
}
