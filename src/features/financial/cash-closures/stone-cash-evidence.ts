import { parsePdvCoupons } from "./pdv-coupon-parser";
import { parsePdvSalesReviewFacts, type DailySalesScope, type SalesSourceIssue } from "../sales-reconciliation/daily-review";
import type { DailySalesResult } from "../sales-reconciliation/query";
import type { SalesMatchFact } from "../sales-reconciliation/types";
import type { CashClosureLine } from "./types";
import { isStoneCashChannel, stoneCashHash, stoneNativeFingerprint, type StoneCountProof } from "./stone-count-proof";
import { compareNativeTimestamps } from "./native-conference";

export function attributeStoneCashPdv(raw: unknown, scope: DailySalesScope) {
  const issues: SalesSourceIssue[] = [];
  const facts = parsePdvSalesReviewFacts(raw, scope, issues);
  const parsed = parsePdvCoupons(raw);
  const byCoupon = new Map<string, string | null>();
  const terminalByCoupon = new Map<string, string | null>();
  for (const row of raw as Record<string, unknown>[]) {
    const coupon = parsePdvCoupons([row]).coupons[0];
    if (!coupon) continue;
    const aliases = ["usuariorecebimento_id", "UsuarioRecebimento_Id", "usuarioRecebimentoId", "usuarioRecebimento_Id"]
      .map(key => row[key]).filter(value => value !== undefined && value !== null);
    const operator = coupon.operatorId && /^[\w-]{1,100}$/.test(coupon.operatorId)
      && !aliases.some(value => JSON.stringify(value) !== JSON.stringify(aliases[0])) ? coupon.operatorId : null;
    byCoupon.set(coupon.couponId, byCoupon.has(coupon.couponId) ? null : operator);
    const terminals = ["terminal_id", "Terminal_Id", "terminalId"].map(key => row[key]).filter(value => value !== undefined && value !== null);
    const terminal = typeof terminals[0] === "string" && /^[\w-]{1,100}$/.test(terminals[0])
      && terminals.every(value => value === terminals[0]) ? terminals[0] : null;
    terminalByCoupon.set(coupon.couponId, terminalByCoupon.has(coupon.couponId) ? null : terminal);
  }
  const operatorByFact = new Map(facts.map(fact => [fact.id, fact.couponId ? byCoupon.get(fact.couponId) ?? null : null]));
  const terminalByFact = new Map(facts.map(fact => [fact.id, fact.couponId ? terminalByCoupon.get(fact.couponId) ?? null : null]));
  return { facts, issues, operatorByFact, operatorByCoupon: byCoupon, terminalByFact,
    attributionFingerprint: stoneCashHash([...facts].sort((a, b) => a.id.localeCompare(b.id)).map(fact => [fact.id, operatorByFact.get(fact.id), terminalByFact.get(fact.id)])),
    parserComplete: parsed.parseWarnings.length === 0,
    fingerprint: stoneCashHash([...facts].sort((a, b) => a.id.localeCompare(b.id))) };
}
export type StoneCashAttribution = ReturnType<typeof attributeStoneCashPdv>;
const individual = new Set(["provider_transaction_id", "provider_event_id", "nsu_authorization_terminal", "merchant_order", "unique_amount_time"]);
const unique = (rows: string[]) => new Set(rows).size === rows.length;
function issueTransactionId(reference: string) {
  try { const parts = JSON.parse(reference); return Array.isArray(parts) ? parts.at(-1) : null; } catch { return null; }
}
const hasIdentifier = (fact: SalesMatchFact, id: unknown) => typeof id === "string"
  && [fact.identifiers.providerTransactionId, fact.identifiers.nsu, fact.identifiers.providerEventId].includes(id);

/** Proves the entire operator/channel. A partial daily review is not a blanket veto. */
export function stoneCashChannelEvidence(result: DailySalesResult, attributed: StoneCashAttribution, line: CashClosureLine) {
  const reject = (reason: string) => ({ eligible: false as const, reason, pdvFactIds: [] as string[], stoneSaleIds: [] as string[], grossAmountCents: null });
  if (!isStoneCashChannel(line.channel)) return reject("cash_is_manual");
  const native = line.nativeConference;
  if (!native || line.nativeConferenceMissing) return reject("native_source_absent");
  if (!attributed.parserComplete) return reject("pdv_parse_incomplete");
  const all = result.pdvFacts;
  if (stoneCashHash([...all].sort((a, b) => a.id.localeCompare(b.id))) !== attributed.fingerprint) return reject("pdv_fingerprint_changed");
  if (!unique(all.map(fact => fact.id)) || !unique(result.stoneSales.map(fact => fact.id))) return reject("duplicate_fact");
  if ([...all, ...result.stoneSales].some(fact => fact.workspaceId !== result.scope.workspaceId
    || fact.kioskId !== result.scope.kioskId || fact.businessDate !== result.scope.referenceDate)) return reject("fact_scope_invalid");
  if (all.some(fact => fact.channel === line.channel && !attributed.operatorByFact.get(fact.id))) return reject("operator_attribution_incomplete");
  for (const issue of result.issues) {
    if (issue.source === "pdv") {
      const owner = attributed.operatorByCoupon.get(issue.reference);
      if (!owner || owner === line.operatorId) return reject("pdv_source_issue");
    } else if (line.channel !== "pix") {
      const owners = all.filter(fact => hasIdentifier(fact, issueTransactionId(issue.reference)));
      if (!owners.length || owners.some(fact => fact.channel === line.channel && attributed.operatorByFact.get(fact.id) === line.operatorId)) return reject("stone_source_issue");
    }
  }
  if (line.channel === "pix" && (result.pix.status !== "available" || result.pix.coverage !== "complete" || result.pix.excludedCount !== 0)) return reject("pix_source_incomplete");
  const owned = all.filter(fact => fact.channel === line.channel && attributed.operatorByFact.get(fact.id) === line.operatorId);
  if (!owned.length) return reject("no_individual_evidence"); // absence never certifies zero
  const byConference = new Map<string, number>();
  for (const fact of owned) {
    const terminal = attributed.terminalByFact.get(fact.id);
    const windows = new Map(native.entries.filter(entry => entry.operatorId === line.operatorId && entry.terminalId === terminal
      && compareNativeTimestamps(fact.soldAt.replace(" ", "T"), entry.startedAt) >= 0
      && compareNativeTimestamps(fact.soldAt.replace(" ", "T"), entry.endedAt) <= 0).map(entry => [entry.conferenceId, entry]));
    if (!terminal || windows.size !== 1) return reject("native_window_unproven");
    const conferenceId = [...windows.keys()][0];
    byConference.set(conferenceId, (byConference.get(conferenceId) ?? 0) + fact.grossAmountCents);
  }
  const officialByConference = new Map<string, number>();
  for (const entry of native.entries) officialByConference.set(entry.conferenceId, (officialByConference.get(entry.conferenceId) ?? 0) + entry.expectedCents);
  if ([...officialByConference].some(([id, cents]) => (byConference.get(id) ?? 0) !== cents)) return reject("native_window_gross_mismatch");
  const ids = new Set(owned.map(fact => fact.id));
  const stoneById = new Map(result.stoneSales.map(fact => [fact.id, fact]));
  const pairs = result.cases.filter(row => row.pdvFactIds.some(id => ids.has(id)));
  const relevantUnassigned = result.cases.some(row => row.channel === line.channel && row.pdvFactIds.length === 0);
  if (relevantUnassigned || result.uncomparedPdvFacts.some(fact => ids.has(fact.id))) return reject("channel_coverage_incomplete");
  if (pairs.length !== owned.length) return reject("channel_coverage_incomplete");
  for (const pair of pairs) {
    const stone = stoneById.get(pair.stoneSaleIds[0]);
    if (pair.kind !== "matched" || pair.reviewStatus !== "auto_checked" || pair.confidence !== "high"
      || !individual.has(pair.matchBasis) || pair.pdvFactIds.length !== 1 || pair.stoneSaleIds.length !== 1
      || pair.channel !== line.channel || pair.differenceAmountCents !== 0 || !stone || stone.status !== "approved"
      || stone.channel !== line.channel || stone.grossAmountCents <= 0
      || (pair.pixRefundCheck && (!pair.pixRefundCheck.complete || pair.pixRefundCheck.state !== "clear" || pair.pixRefundCheck.events.length))) return reject("individual_pair_unproven");
  }
  const pdvFactIds = pairs.flatMap(row => row.pdvFactIds).sort();
  const stoneSaleIds = pairs.flatMap(row => row.stoneSaleIds).sort();
  if (!unique(pdvFactIds) || !unique(stoneSaleIds)
    || result.cases.some(row => !pairs.includes(row) && (row.pdvFactIds.some(id => ids.has(id)) || row.stoneSaleIds.some(id => stoneSaleIds.includes(id))))) return reject("duplicate_assignment");
  const grossAmountCents = stoneSaleIds.reduce((sum, id) => sum + stoneById.get(id)!.grossAmountCents, 0);
  if (!Number.isSafeInteger(grossAmountCents) || grossAmountCents !== native.expectedCents
    || owned.reduce((sum, fact) => sum + fact.grossAmountCents, 0) !== grossAmountCents) return reject("native_gross_mismatch");
  return { eligible: true as const, reason: "complete_individual_gross", pdvFactIds, stoneSaleIds, grossAmountCents };
}

export function stoneCashProof(input: { line: CashClosureLine; evidence: ReturnType<typeof stoneCashChannelEvidence>;
  reviewId: string; reviewRevision: number; reviewFingerprint: string; pdvFactsFingerprint: string; pdvAttributionFingerprint: string; mappingFingerprint: string; pixRefundFingerprint?: string; now: string }): StoneCountProof {
  if (!input.evidence.eligible || !isStoneCashChannel(input.line.channel)) throw new Error("Stone evidence is not eligible");
  const { pdvFactIds, stoneSaleIds, grossAmountCents } = input.evidence;
  const source = { version: 1 as const, provider: "stone" as const, operatorNamespace: "pdvlegal.usuariopdv" as const,
    operatorField: "operatorId" as const, channel: input.line.channel, reviewId: input.reviewId, reviewRevision: input.reviewRevision,
    reviewFingerprint: input.reviewFingerprint, pdvFactsFingerprint: input.pdvFactsFingerprint,
    pdvAttributionFingerprint: input.pdvAttributionFingerprint,
    pdvProjectionFingerprint: stoneCashHash(input.line.pdvSales ?? null), mappingFingerprint: input.mappingFingerprint,
    nativeFingerprint: stoneNativeFingerprint(input.line), pdvFactIds, stoneSaleIds, grossAmountCents,
    ...(input.pixRefundFingerprint ? { pixRefundFingerprint: input.pixRefundFingerprint } : {}) };
  return { ...source, evidenceHash: stoneCashHash({ ...source, operatorId: input.line.operatorId }), status: "valid", checkedAt: input.now, actor: "system:stone-cash-proof" };
}
