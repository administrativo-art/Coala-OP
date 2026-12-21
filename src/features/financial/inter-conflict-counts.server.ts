import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { financialMonthKey } from "./lib/financial-dates";
import { HEALTH_MONTHS } from "./cash-flow-study/model";
import { toStudyRealized } from "./cash-flow-study/cash-flow-study.server";
import { checkedConflictEvents, CONFLICT_EVENT_LIMIT } from "./inter-statement-review.server";

const scoped = (doc: FirebaseFirestore.DocumentSnapshot, account: string) =>
  doc.get("accountId") === account && ["workspaceId", "workspace_id"].every(field =>
    doc.get(field) === undefined || doc.get(field) === WORKSPACE_ID);

// Only internal event keys from the active server sample are used. Never accept a client ID.
export async function countConflictTargets(
  tx: FirebaseFirestore.Transaction, account: string, raw: unknown, budget: { left: number }, now: Date,
) {
  const versions = checkedConflictEvents(raw);
  if (!versions || versions.length > budget.left || budget.left > CONFLICT_EVENT_LIMIT) return null;
  budget.left -= versions.length;
  const events = await tx.getAll(...versions.map(v => financialDbAdmin.collection("bankStatementEvents").doc(v.key)),
    { fieldMask: ["accountId", "workspaceId", "workspace_id", "provider", "linkedTransactionId"] });
  const ids = new Set<string>();
  for (const event of events) {
    const version = versions.find(v => v.key === event.id);
    if (!version || !event.exists || !event.updateTime || version.seconds !== event.updateTime.seconds
      || version.nanos !== event.updateTime.nanoseconds || event.get("provider") !== "inter" || !scoped(event, account)) return null;
    const id = event.get("linkedTransactionId");
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,170}$/.test(id)) return null;
    ids.add(id);
  }
  if (ids.size < 2 || events.length !== versions.length) return null;
  const ledgers = await tx.getAll(...Array.from(ids, id => financialDbAdmin.collection("transactions").doc(id)),
    { fieldMask: ["accountId", "workspaceId", "workspace_id", "reversed", "auditStatus", "type", "date", "amount", "direction"] });
  const counts = { targets: ids.size, existing: 0, reversed: 0, eligible: 0 };
  const month = financialMonthKey(now)!;
  const [year, number] = month.split("-").map(Number);
  const start = Date.UTC(year, number - 1 - HEALTH_MONTHS, 1, 3);
  for (const doc of ledgers) {
    if (!doc.exists) continue;
    if (!scoped(doc, account)) return null;
    counts.existing++;
    if (doc.get("reversed") === true || doc.get("auditStatus") === "reversed") {
      counts.reversed++;
      continue;
    }
    const date = doc.get("date");
    if (!(date instanceof Timestamp) || date.toMillis() < start) continue;
    const row = toStudyRealized(doc.data()!);
    if (row && !row.transfer && row.date.slice(0, 7) <= month) counts.eligible++;
  }
  return counts;
}
