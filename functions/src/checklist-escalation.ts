import type { CollectionReference, QueryDocumentSnapshot } from 'firebase-admin/firestore';

export const CHECKLIST_ESCALATION_PAGE_SIZE = 50;
export const CHECKLIST_ESCALATION_RUN_LIMIT = 200;
export const CHECKLIST_ESCALATABLE_STATUSES = ['open', 'in_progress'] as const;

type ResolveRoles = (roleIds: string[]) => Promise<string[]>;

function deadlineMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return Number.NaN;
}

export function isChecklistTaskDue(data: Record<string, unknown>, now: Date): boolean {
  return (data.status === 'open' || data.status === 'in_progress')
    && deadlineMillis(data.slaDeadlineAt) <= now.getTime();
}

/** Completed/escalated tasks never enter the scan; remaining work stays due for the next cycle. */
export async function escalateOverdueChecklistTasks(
  tasks: CollectionReference,
  resolveRoles: ResolveRoles,
  now: Date = new Date(),
) {
  const db = tasks.firestore;
  const due = tasks
    .where('status', 'in', [...CHECKLIST_ESCALATABLE_STATUSES])
    .where('slaDeadlineAt', '<=', now)
    .orderBy('slaDeadlineAt', 'asc');
  const roleCache = new Map<string, Promise<string[]>>();
  let cursor: QueryDocumentSnapshot | undefined;
  let scanned = 0;
  let escalated = 0;

  while (scanned < CHECKLIST_ESCALATION_RUN_LIMIT) {
    const pageSize = Math.min(CHECKLIST_ESCALATION_PAGE_SIZE, CHECKLIST_ESCALATION_RUN_LIMIT - scanned);
    const page = await (cursor ? due.startAfter(cursor) : due).limit(pageSize).get();
    if (page.empty) break;

    for (const candidate of page.docs) {
      const changed = await db.runTransaction(async (transaction) => {
        const current = await transaction.get(candidate.ref);
        const data = current.data();
        if (!current.exists || !data || !isChecklistTaskDue(data, now)) return false;

        const roleIds = [...new Set(
          (Array.isArray(data.assignedToRoleIds) ? data.assignedToRoleIds : [])
            .filter((roleId): roleId is string => typeof roleId === 'string' && roleId.length > 0),
        )];
        const key = JSON.stringify([...roleIds].sort());
        let nextRoles = roleCache.get(key);
        if (!nextRoles) {
          nextRoles = resolveRoles(roleIds);
          roleCache.set(key, nextRoles);
        }
        transaction.update(candidate.ref, {
          status: 'escalated',
          assignedToRoleIds: await nextRoles,
          escalatedAt: now,
          updatedAt: now,
        });
        return true;
      });
      if (changed) escalated += 1;
    }

    scanned += page.size;
    cursor = page.docs[page.docs.length - 1];
    if (page.size < pageSize) break;
  }

  return { scanned, escalated, budgetExhausted: scanned === CHECKLIST_ESCALATION_RUN_LIMIT };
}
