import { z } from "zod";

/** Days of PDV history the app may list, whatever the cutoff says. One PDV request per day. */
export const LOCAL_PURCHASE_WITHDRAWAL_MAX_DAYS = 14;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function shiftDate(date: string, days: number) {
  const shifted = new Date(`${date}T12:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Dates the app lists, newest first. The cutoff hides sangrias older than the
 * go-live of the app flow; the day limit bounds the PDV fan-out.
 */
export function localPurchaseWithdrawalDates(today: string, cutoff?: string | null) {
  const validCutoff = cutoff && isoDate.safeParse(cutoff).success ? cutoff : null;
  const dates: string[] = [];
  for (let offset = 0; offset < LOCAL_PURCHASE_WITHDRAWAL_MAX_DAYS; offset += 1) {
    const date = shiftDate(today, -offset);
    if (validCutoff && date < validCutoff) break;
    dates.push(date);
  }
  return dates;
}

/** Compra em dinheiro registrada sem sangria; o operador a concilia quando a sangria aparecer. */
export type AwaitingLocalPurchase = { id: string; unitId: string; supplierName: string; purchaseDate: string; totalCents: number };

export type WithdrawalUnitAttribution = {
  version: 1;
  method: "explicit_pdv_filial_unique_workspace";
  workspaceId: string;
  unitId: string;
  pdvFilialId: string;
  movementId: string;
  mappingFingerprint: string;
};

export type OpenLocalPurchaseWithdrawal = {
  sourceId: string;
  unitId: string;
  unitName: string;
  date: string;
  time: string | null;
  amountCents: number;
  operatorName: string | null;
  /** Motivo digitado no PDV ao fazer a sangria; nulo quando o PDV não o envia. */
  reason: string | null;
};

const withdrawalDtoSchema = z.object({ sourceId: z.string().regex(/^[a-f0-9]{64}$/), unitId: z.string().min(1),
  unitName: z.string(), date: isoDate, time: z.string().nullable(), amountCents: z.number().int().nonnegative(),
  operatorName: z.string().nullable(), reason: z.string().nullable() }).strict();
const withdrawalWindowSchema = z.object({ from: isoDate, to: isoDate }).strict();
export const recentWithdrawalResponseSchema = z.object({ withdrawals: z.array(withdrawalDtoSchema),
  awaitingPurchases: z.array(z.object({ id: z.string(), unitId: z.string(), supplierName: z.string(), purchaseDate: isoDate,
    totalCents: z.number().int().nonnegative() }).strict()), window: withdrawalWindowSchema, partial: z.boolean(),
  cashWithdrawalCapture: z.object({ version: z.number().int(), mode: z.string(), requiresPurchaseConfirmation: z.boolean(),
    automaticAuditConfigured: z.boolean(), manualFinancialTreatment: z.boolean(), auditConfiguredUnitIds: z.array(z.string()).optional() }).strict().optional(),
  history: z.array(z.object({ unitId: z.string(), unitName: z.string(), from: isoDate, to: isoDate }).strict()).optional() }).strict();
export const historicalWithdrawalResponseSchema = z.object({ withdrawals: z.array(withdrawalDtoSchema),
  nextCursor: z.string().regex(/^[a-f0-9]{64}$/).nullable(), window: withdrawalWindowSchema,
  partial: z.literal(false) }).strict();
