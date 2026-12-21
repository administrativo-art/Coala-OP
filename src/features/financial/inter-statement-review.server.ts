import "server-only";
import { createHash, randomUUID } from "node:crypto";

const groups = {
  missing_link: "invalid_ledger_pointer",
  malformed_link: "invalid_ledger_pointer",
  missing_transaction: "invalid_ledger_pointer",
  account_missing: "invalid_ledger_pointer",
  account_malformed: "invalid_ledger_pointer",
  account_whitespace: "invalid_ledger_pointer",
  different_account: "invalid_ledger_pointer",
  malformed_index_link: "invalid_ledger_pointer",
  missing_external_id: "invalid_ledger_pointer",
  candidate_without_proof: "unproven_ledger_origin",
  legacy_statement_link: "unproven_ledger_origin",
  index_absent: "unproven_ledger_origin",
  proof_absent: "unproven_ledger_origin",
  proof_invalid: "unproven_ledger_origin",
  no_shared_settlement: "unproven_ledger_origin",
  proof_keys_missing: "unproven_ledger_origin",
  proof_keys_mismatch: "unproven_ledger_origin",
  deposit_not_verified: "unproven_ledger_origin",
  linked_without_proof: "unproven_ledger_origin",
  events_same_pointer: "multiple_bank_events",
  events_distinct_pointers: "multiple_bank_events",
  events_unknown_pointer: "multiple_bank_events",
  competing_events: "multiple_bank_events",
} as const;
export type ReviewDetail = keyof typeof groups;
export const CONFLICT_EVENT_LIMIT = 8;
export type ConflictEvent = { key: string; seconds: number; nanos: number };
export type ReviewSample = { externalId: string; detail: ReviewDetail; events?: ConflictEvent[] };

export function checkedConflictEvents(value: unknown): ConflictEvent[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > CONFLICT_EVENT_LIMIT) return null;
  const seen = new Set<string>();
  const result: ConflictEvent[] = [];
  for (const item of value) {
    if (!item || typeof item.key !== "string" || !/^inter_[a-f0-9]{48}$/.test(item.key)
      || seen.has(item.key) || !Number.isSafeInteger(item.seconds) || item.seconds <= 0
      || !Number.isInteger(item.nanos) || item.nanos < 0 || item.nanos >= 1_000_000_000) return null;
    seen.add(item.key);
    result.push({ key: item.key, seconds: item.seconds, nanos: item.nanos });
  }
  return result;
}
export const REVIEW_SAMPLE_LIMIT = 64;

// The salt is private to account state. Never use this diagnostic as settlement evidence.
export function summarizeStatementReviews(accountId: string, pending: number, samples: ReviewSample[], previous: unknown) {
  const prior = previous && typeof previous === "object" && "salt" in previous && "items" in previous
    && typeof previous.salt === "string" && /^[a-f0-9-]{36}$/.test(previous.salt) && Array.isArray(previous.items)
    ? previous : null;
  const salt = prior ? String(prior.salt) : randomUUID();
  const earlier = new Set<string>();
  if (prior && Array.isArray(prior.items)) {
    for (const item of prior.items.slice(0, REVIEW_SAMPLE_LIMIT)) {
      if (typeof item?.token === "string") earlier.add(item.token);
    }
  }
  let remaining = CONFLICT_EVENT_LIMIT;
  const items = samples.slice(0, REVIEW_SAMPLE_LIMIT).flatMap(({ externalId, detail, events }) => {
    // Never substitute amount, description, row number or the fallback fingerprint.
    if (!/^bank-v2-[a-f0-9]{40}$/.test(externalId) || !Object.hasOwn(groups, detail)) return [];
    const token = createHash("sha256").update(JSON.stringify(["inter-review-v1", accountId, salt, externalId]))
      .digest("hex").slice(0, 32);
    const checked = detail === "events_distinct_pointers" ? checkedConflictEvents(events) : null;
    const accepted = checked && checked.length <= remaining ? checked : null;
    if (accepted) remaining -= accepted.length;
    return [{ token, reason: groups[detail], detail, seenInPreviousSample: earlier.has(token),
      ...(accepted ? { events: accepted } : {}) }];
  });
  return { salt, items, unsampled: pending - items.length };
}

// Only local ordinals leave the server. Repeated references receive the same number within a sample.
export function projectReviewItems(sample: unknown, pending: number) {
  if (pending === 0 && sample === null) return { items: [], unsampled: 0 };
  if (!sample || typeof sample !== "object" || !("items" in sample) || !Array.isArray(sample.items)
    || sample.items.length > REVIEW_SAMPLE_LIMIT || !("unsampled" in sample)
    || typeof sample.unsampled !== "number" || !Number.isSafeInteger(sample.unsampled) || sample.unsampled < 0
    || sample.items.length + sample.unsampled !== pending) return null;
  const ordinals = new Map<string, number>();
  const items = [];
  for (const item of sample.items) {
    if (!item || typeof item.token !== "string" || !/^[a-f0-9]{32}$/.test(item.token)
      || typeof item.detail !== "string" || !Object.hasOwn(groups, item.detail)
      || groups[item.detail as ReviewDetail] !== item.reason || typeof item.seenInPreviousSample !== "boolean") return null;
    if (!ordinals.has(item.token)) ordinals.set(item.token, ordinals.size + 1);
    items.push({ reference: ordinals.get(item.token), detail: item.detail as ReviewDetail, repeated: item.seenInPreviousSample });
  }
  return { items, unsampled: sample.unsampled };
}
