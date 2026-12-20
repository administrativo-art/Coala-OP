import "server-only";
import { createHash, randomUUID } from "node:crypto";

const groups = {
  missing_link: "invalid_ledger_pointer",
  malformed_link: "invalid_ledger_pointer",
  missing_transaction: "invalid_ledger_pointer",
  different_account: "invalid_ledger_pointer",
  malformed_index_link: "invalid_ledger_pointer",
  missing_external_id: "invalid_ledger_pointer",
  candidate_without_proof: "unproven_ledger_origin",
  legacy_statement_link: "unproven_ledger_origin",
  linked_without_proof: "unproven_ledger_origin",
  competing_events: "multiple_bank_events",
} as const;
export type ReviewDetail = keyof typeof groups;
export type ReviewSample = { externalId: string; detail: ReviewDetail };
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
  const items = samples.slice(0, REVIEW_SAMPLE_LIMIT).flatMap(({ externalId, detail }) => {
    // Never substitute amount, description, row number or the fallback fingerprint.
    if (!/^bank-v2-[a-f0-9]{40}$/.test(externalId) || !Object.hasOwn(groups, detail)) return [];
    const token = createHash("sha256").update(JSON.stringify(["inter-review-v1", accountId, salt, externalId]))
      .digest("hex").slice(0, 32);
    return [{ token, reason: groups[detail], detail, seenInPreviousSample: earlier.has(token) }];
  });
  return { salt, items, unsampled: pending - items.length };
}
