import "server-only";
import type { ServerUserContext } from "@/lib/auth-server";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { fetchPdvCashDayReadOnly } from "@/lib/integrations/pdv-coupon-read";
import { fetchStoneAgendaXml } from "@/lib/integrations/stone/agenda-transport";
import { latestPublishedDate } from "../receivables/period-review";
import { queryDailySales, type SalesReviewRequest } from "../sales-reconciliation/query";
import { readSalesReviewBinding } from "../sales-reconciliation/mapping.server";
import { readPixSalesSource } from "../sales-reconciliation/pix-source.server";
import { readPixRefundChecks } from "../sales-reconciliation/pix-refunds.server";
import { readDailySalesReviewRecord } from "../sales-reconciliation/review-state.server";
import { assertCashClosureAccess } from "./access.server";
import { getCashClosure } from "./repository.server";
import { attributeStoneCashPdv } from "./stone-cash-evidence";
import { prepareStoneCashDay, stoneCashMappingFingerprint } from "./stone-cash-day";
export function assertStoneCashAccess(context: ServerUserContext, kioskId: string) {
  // Source reviews are currently default-admin only. Do not broaden their access here.
  if (!context.isDefaultAdmin) throw new Error("Stone cash requires the existing Stone review administrator");
  assertCashClosureAccess(context, "view", kioskId);
  assertCashClosureAccess(context, "approve", kioskId);
  assertCashClosureAccess(context, "resync", kioskId);
}

/** Fresh bounded observation. No review, financial or default documents are written. */
export async function collectStoneCashDay(request: SalesReviewRequest, context: ServerUserContext, signal: AbortSignal) {
  assertStoneCashAccess(context, request.kioskId);
  const closureId = `${request.kioskId}_${request.referenceDate}`;
  const current = await getCashClosure(closureId);
  if (!current || current.closure.workspaceId !== context.workspace_id) throw new Error("Stone cash closure scope unavailable");
  let attribution: ReturnType<typeof attributeStoneCashPdv> | undefined;
  let rawNative: unknown;
  let pixSaleSourceHash: string | null = null;
  const result = await queryDailySales(request, context, {
    signal, resolveBinding: readSalesReviewBinding, readPix: async scope => {
      const source = await readPixSalesSource(scope);
      pixSaleSourceHash = source.sourceHash ?? null;
      return source;
    }, readPixRefundChecks,
    readPdv: async query => {
      if (query.filialId !== current.closure.pdvFilialId) throw new Error("Stone cash filial changed");
      // The raw never leaves this collection scope and is never persisted here.
      const source = await fetchPdvCashDayReadOnly(query, { signal, credentials: {
        company: process.env.PDVLEGAL_COD_EMPRESA, token: process.env.PDVLEGAL_TOKEN,
        username: process.env.PDVLEGAL_USERNAME, password: process.env.PDVLEGAL_PASSWORD,
      } });
      rawNative = source.conferences;
      attribution = attributeStoneCashPdv(source.coupons, { workspaceId: context.workspace_id, kioskId: request.kioskId,
        stoneCode: request.stoneCode, referenceDate: request.referenceDate });
      return source.coupons;
    },
    readStone: query => fetchStoneAgendaXml(query, { apiKey: process.env.STONE_CONCILIATION_API_KEY, signal }),
  });
  signal.throwIfAborted();
  const identity = { ...result.scope, mappingId: result.mappingId };
  const e2eIds = result.stoneSales.filter(fact => fact.channel === "pix")
    .flatMap(fact => fact.identifiers.providerTransactionId ? [fact.identifiers.providerTransactionId] : []);
  const through = latestPublishedDate(new Date());
  const [review, mapping, refundChecks] = await Promise.all([
    readDailySalesReviewRecord(identity), financialDbAdmin.collection("stoneMerchantMappings").doc(request.mappingId).get(),
    readPixRefundChecks({ scope: result.scope, through, e2eIds, saleSourceHash: pixSaleSourceHash }),
  ]);
  signal.throwIfAborted();
  if (!attribution) throw new Error("Stone cash attribution unavailable");
  const mappingFingerprint = stoneCashMappingFingerprint(mapping.id, mapping.data());
  const prepared = prepareStoneCashDay({ current, result, attribution, rawNative, review, mappingFingerprint, refundChecks, now: new Date().toISOString() });
  return { request, result, attribution, rawNative, review, mappingFingerprint, refundChecks, refundThrough: through, pixSaleSourceHash, prepared };
}
export type StoneCashCollection = Awaited<ReturnType<typeof collectStoneCashDay>>;
