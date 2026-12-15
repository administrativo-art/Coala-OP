import { z } from "zod";
import { replacementPreflightDateSchema, replacementPreflightSchema } from "../../src/features/financial/payment-requests/replacement-preflight";
import { paymentCliFetch, paymentCliJson, PaymentCliError } from "./payment-cli-transport";

const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,250}$/);
const publicCodes = new Set([
  "PAYMENT_CANCELLATION_AUTHENTICATION_REQUIRED", "PAYMENT_CANCELLATION_INPUT_INVALID", "PAYMENT_CANCELLATION_NOT_FOUND",
  "PAYMENT_CANCELLATION_FORBIDDEN", "PAYMENT_CANCELLATION_CONFLICT", "PAYMENT_CANCELLATION_BANK_REJECTED",
  "PAYMENT_REPLACEMENT_PREFLIGHT_AUTHENTICATION_REQUIRED", "PAYMENT_REPLACEMENT_PREFLIGHT_INPUT_INVALID",
  "PAYMENT_REPLACEMENT_PREFLIGHT_NOT_FOUND", "PAYMENT_REPLACEMENT_PREFLIGHT_INELIGIBLE", "PAYMENT_REPLACEMENT_PREFLIGHT_FORBIDDEN", "PAYMENT_REPLACEMENT_PREFLIGHT_CONFLICT",
]);
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
export function publicPaymentFailureMessage(status: number, body: unknown, operation: "replacement" | "preflight") {
  const base = operation === "replacement"
    ? `O Coala não confirmou o cancelamento e a substituição (HTTP ${status}).`
    : `O Coala não confirmou a prévia de substituição (HTTP ${status}).`;
  const error = record(record(body).error);
  const details: Record<string, string> = {};
  if (typeof error.code === "string" && publicCodes.has(error.code)) {
    details.code = error.code;
    if (typeof error.message === "string") details.message = error.message.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 300);
    if (typeof error.requestId === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(error.requestId)) details.requestId = error.requestId;
  }
  return `${base}${Object.keys(details).length ? ` ${JSON.stringify(details)}` : ""} Consulte o status; não repita operações de escrita automaticamente.`;
}
export async function readPublicPaymentFailure(response: Response, operation: "replacement" | "preflight") {
  let body: unknown;
  try {
    const text = await response.text();
    body = text.length <= 8192 ? JSON.parse(text) : null;
  } catch { body = null; }
  return publicPaymentFailureMessage(response.status, body, operation);
}
export function replacementPreflightPath(id: string, scheduledFor: string) {
  if (!idSchema.safeParse(id).success || !replacementPreflightDateSchema.safeParse(scheduledFor).success) {
    throw new PaymentCliError("ID ou data inválidos para a prévia de substituição.");
  }
  return `/api/financial/payment-requests/${encodeURIComponent(id)}/replacement-preflight?${new URLSearchParams({ scheduledFor })}`;
}
export async function readReplacementPreflight(token: string, id: string, scheduledFor: string, fetcher = paymentCliFetch) {
  const response = await fetcher(`https://op.coalashakes.com${replacementPreflightPath(id, scheduledFor)}`, {
    method: "GET", headers: { Authorization: `Bearer ${token}` }, cache: "no-store",
  });
  if (!response.ok) throw new PaymentCliError(await readPublicPaymentFailure(response, "preflight"));
  const body = await paymentCliJson<unknown>(response);
  const parsed = replacementPreflightSchema.safeParse(record(body).preflight);
  if (!parsed.success || parsed.data.requestId !== id || parsed.data.scheduledFor !== scheduledFor) {
    throw new PaymentCliError("A prévia não retornou o DTO limitado da ordem e data esperadas. Nenhuma escrita foi feita.");
  }
  return parsed.data;
}
