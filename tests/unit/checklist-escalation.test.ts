import assert from 'node:assert/strict';
import test from 'node:test';
import type { Firestore } from 'firebase-admin/firestore';
import {
  CHECKLIST_ESCALATION_PAGE_SIZE,
  CHECKLIST_ESCALATION_RUN_LIMIT,
  escalateOverdueChecklistTasks,
  isChecklistTaskDue,
} from '../../functions/src/checklist-escalation';

const NOW = new Date('2026-12-10T15:00:00Z');
type Row = { status: string; slaDeadlineAt: Date; assignedToRoleIds?: unknown[]; [key: string]: unknown };
type Snapshot = { id: string; ref: { id: string }; exists: boolean; data: () => Row | undefined };

function fixture(initial: Record<string, Row>) {
  const rows = new Map(Object.entries(initial));
  const reads: string[] = [];
  const pages: number[] = [];
  let beforeRead: ((id: string) => void) | undefined;
  const snapshot = (id: string): Snapshot => {
    const value = rows.get(id);
    const copy = value ? structuredClone(value) : undefined;
    return { id, ref: { id }, exists: !!copy, data: () => copy };
  };
  const valueOf = (value: unknown): number => value instanceof Date ? value.getTime() : Number.NaN;
  class Query {
    filters: Array<{ field: keyof Row; op: string; value: unknown }> = [];
    cursor?: Snapshot;
    count = 0;
    copy() { const q = new Query(); q.filters = [...this.filters]; q.cursor = this.cursor; q.count = this.count; return q; }
    where(field: keyof Row, op: string, value: unknown) {
      const q = this.copy(); q.filters.push({ field, op, value }); return q;
    }
    orderBy(field: string, direction: string) {
      assert.equal(field, 'slaDeadlineAt'); assert.equal(direction, 'asc'); return this;
    }
    startAfter(cursor: Snapshot) { const q = this.copy(); q.cursor = cursor; return q; }
    limit(count: number) { const q = this.copy(); q.count = count; return q; }
    async get() {
      assert.ok(this.count > 0 && this.count <= CHECKLIST_ESCALATION_PAGE_SIZE, 'every page is bounded');
      assert.ok(this.filters.some(f => f.field === 'status' && f.op === 'in'), 'history is filtered at the database');
      pages.push(this.count);
      const cursorTime = valueOf(this.cursor?.data()?.slaDeadlineAt);
      const selected = [...rows].filter(([id, row]) => this.filters.every(f =>
        f.op === 'in' ? (f.value as unknown[]).includes(row[f.field])
          : f.op === '<=' && valueOf(row[f.field]) <= valueOf(f.value),
      ) && (!this.cursor || valueOf(row.slaDeadlineAt) > cursorTime
        || (valueOf(row.slaDeadlineAt) === cursorTime && id > this.cursor.id)))
        .sort(([a, left], [b, right]) => valueOf(left.slaDeadlineAt) - valueOf(right.slaDeadlineAt) || a.localeCompare(b))
        .slice(0, this.count).map(([id]) => snapshot(id));
      reads.push(...selected.map(s => s.id));
      return { docs: selected, empty: selected.length === 0, size: selected.length };
    }
  }
  const db = {
    collection(name: string) { assert.equal(name, 'operationalTasks'); return Object.assign(new Query(), { firestore: db }); },
    async runTransaction<T>(action: (transaction: unknown) => Promise<T>) {
      const writes: Array<{ id: string; data: Partial<Row> }> = [];
      const result = await action({
        async get(ref: { id: string }) { beforeRead?.(ref.id); reads.push(ref.id); return snapshot(ref.id); },
        update(ref: { id: string }, data: Partial<Row>) { writes.push({ id: ref.id, data }); },
      });
      for (const write of writes) Object.assign(rows.get(write.id)!, write.data);
      return result;
    },
  } as unknown as Firestore;
  return { db, rows, reads, pages, onRead: (hook: typeof beforeRead) => { beforeRead = hook; } };
}

function due(status = 'open'): Row {
  return { status, slaDeadlineAt: new Date(NOW.getTime() - 60_000), assignedToRoleIds: ['operator'] };
}

test('bounded pages ignore completed history and continue the remainder in the next cycle', async () => {
  const data: Record<string, Row> = {};
  for (let i = 0; i < 600; i++) data[`closed-${i}`] = due('completed');
  for (let i = 0; i < 235; i++) data[`open-${String(i).padStart(3, '0')}`] = due(i % 2 ? 'open' : 'in_progress');
  data.future = { ...due(), slaDeadlineAt: new Date(NOW.getTime() + 1) };
  const state = fixture(data);
  let roleReads = 0;
  const resolve = async () => { roleReads++; return ['manager']; };

  assert.deepEqual(await escalateOverdueChecklistTasks(state.db.collection('operationalTasks'), resolve, NOW), {
    scanned: CHECKLIST_ESCALATION_RUN_LIMIT, escalated: 200, budgetExhausted: true,
  });
  assert.equal(state.pages.length, 4);
  assert.equal(state.reads.length, 400);
  assert.ok(state.reads.every(id => id.startsWith('open-')));
  assert.equal(roleReads, 1, 'identical roles are resolved once per run');
  assert.equal(state.rows.get('closed-0')?.status, 'completed');
  assert.equal(state.rows.get('future')?.status, 'open');

  assert.deepEqual(await escalateOverdueChecklistTasks(state.db.collection('operationalTasks'), resolve, NOW), {
    scanned: 35, escalated: 35, budgetExhausted: false,
  });
  assert.deepEqual(await escalateOverdueChecklistTasks(state.db.collection('operationalTasks'), resolve, NOW), {
    scanned: 0, escalated: 0, budgetExhausted: false,
  });
});

test('transaction rereads status, deadline, deletion and current role before escalation', async () => {
  const state = fixture({ a: due(), b: due(), c: due(), d: due() });
  state.onRead(id => {
    if (id === 'a') state.rows.get(id)!.status = 'completed';
    if (id === 'b') state.rows.get(id)!.slaDeadlineAt = new Date(NOW.getTime() + 1);
    if (id === 'c') state.rows.delete(id);
    if (id === 'd') state.rows.get(id)!.assignedToRoleIds = ['new-role'];
  });
  const resolved: string[][] = [];
  const result = await escalateOverdueChecklistTasks(state.db.collection('operationalTasks'), async ids => {
    resolved.push(ids); return ['new-manager'];
  }, NOW);
  assert.deepEqual(result, { scanned: 4, escalated: 1, budgetExhausted: false });
  assert.equal(state.rows.get('a')?.status, 'completed');
  assert.equal(state.rows.get('b')?.status, 'open');
  assert.equal(state.rows.has('c'), false);
  assert.deepEqual(resolved, [['new-role']]);
  assert.deepEqual(state.rows.get('d')?.assignedToRoleIds, ['new-manager']);
});

test('a role lookup failure is visible and does not mark the candidate escalated', async () => {
  const state = fixture({ a: due() });
  await assert.rejects(escalateOverdueChecklistTasks(state.db.collection('operationalTasks'), async () => {
    throw new Error('role lookup unavailable');
  }, NOW), /role lookup unavailable/);
  assert.equal(state.rows.get('a')?.status, 'open');
});

test('due guard accepts Firestore timestamps and rejects invalid/future deadlines and terminal states', () => {
  assert.equal(isChecklistTaskDue({ status: 'open', slaDeadlineAt: { toMillis: () => NOW.getTime() } }, NOW), true);
  assert.equal(isChecklistTaskDue({ status: 'in_progress', slaDeadlineAt: new Date(NOW.getTime() + 1) }, NOW), false);
  assert.equal(isChecklistTaskDue({ status: 'open', slaDeadlineAt: 'invalid' }, NOW), false);
  assert.equal(isChecklistTaskDue(due('escalated'), NOW), false);
});
