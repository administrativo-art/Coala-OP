import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { boundInterLedgerAccountWorkspace, configuredInterStatementAccount, interLedgerCoverageRef } from "./inter-statement-ledger-index.server";
import { completeStatementCounts, interStatementStateRef, type StatementCounts } from "./inter-statement-run.server";
import { countConflictTargets } from "./inter-conflict-counts.server";
import { CONFLICT_EVENT_LIMIT, projectReviewItems } from "./inter-statement-review.server";

export async function readStatementDiagnostic(actor: Pick<ServerUserContext, "isDefaultAdmin" | "decoded" | "workspace_id" | "profileId">, includeConflicts = false) {
  // Without a current profile the legacy actor may derive admin solely from the token.
  if (!actor.profileId?.trim()) return null;
  if (actor.isDefaultAdmin !== true || actor.decoded.isDefaultAdmin !== true || actor.workspace_id !== WORKSPACE_ID) return null;
  const account = configuredInterStatementAccount();
  if (!account || account.includes("/")) return null;
  return financialDbAdmin.runTransaction(async tx => {
    const [bank, coverage] = await Promise.all([
      tx.get(financialDbAdmin.collection("bankAccounts").doc(account)), tx.get(interLedgerCoverageRef(account)),
    ]);
    if (boundInterLedgerAccountWorkspace(bank, coverage, account) !== WORKSPACE_ID || !bank.createTime) return null;
    const state = await tx.get(interStatementStateRef(account));
    if (state.get("accountId") !== account || state.get("provider") !== "inter") return null;
    const status = state.get("status");
    if (state.get("activeAttempt") !== null || (status !== "partial" && status !== "updated")) return { available: false };
    const at = state.get("lastAttemptAt");
    const counts = state.get("lastCounts") as StatementCounts | null;
    const keys: (keyof StatementCounts)[] = ["received", "inserted", "updated", "alreadyRegistered", "pendingReview", "failed"];
    if (!counts || !keys.every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
      || !completeStatementCounts(counts) || state.get("lastDiagnostic.reason") === "count_mismatch"
      || (status === "updated" && (counts.failed || counts.pendingReview))) return { available: false };
    const pending = counts.pendingReview;
    if (!(at instanceof Timestamp) || at.toMillis() < bank.createTime.toMillis()) return { available: false };
    const sample = state.get("reviewSample");
    const projected = projectReviewItems(sample, pending);
    if (!projected) return { available: false };
    const budget = { left: CONFLICT_EVENT_LIMIT };
    const items = [];
    for (const [index, item] of projected.items.entries()) {
      if (!includeConflicts || item.detail !== "events_distinct_pointers") {
        items.push(item);
        continue;
      }
      const conflict = await countConflictTargets(tx, account, sample.items[index].events, budget, state.readTime.toDate());
      items.push({ ...item, conflict });
    }
    return { available: true, startedAt: at.toDate().toISOString(), status, pending, items, unsampled: projected.unsampled };
  }, { readOnly: true });
}
