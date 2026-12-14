import assert from "node:assert/strict";
import test from "node:test";
import { isInKanbanPeriod, kanbanPeriodRange } from "../../src/features/financial/cash-counting-sessions/kanban-period";

const today = "2026-12-14";
const at = (completedAt: string | null) => ({ completedAt, updatedAt: "2026-01-01T12:00:00Z", openedAt: "2026-01-01T12:00:00Z" });

test("intervalos do período", () => {
  assert.deepEqual(kanbanPeriodRange("30d", today), { from: "2026-11-15", to: null });
  assert.deepEqual(kanbanPeriodRange("7d", today), { from: "2026-12-08", to: null });
  assert.deepEqual(kanbanPeriodRange("month", today), { from: "2026-12-01", to: null });
  assert.deepEqual(kanbanPeriodRange("lastMonth", today), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(kanbanPeriodRange("lastMonth", "2027-01-05"), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(kanbanPeriodRange("all", today), { from: null, to: null });
});

test("filtra concluídas pela data de conclusão", () => {
  assert.equal(isInKanbanPeriod(at("2026-11-13T15:14:00-03:00"), "30d", today), false);
  assert.equal(isInKanbanPeriod(at("2026-11-20T15:14:00-03:00"), "30d", today), true);
  assert.equal(isInKanbanPeriod(at("2026-11-13T15:14:00-03:00"), "lastMonth", today), true);
  assert.equal(isInKanbanPeriod(at("2026-12-02T10:00:00-03:00"), "lastMonth", today), false);
  assert.equal(isInKanbanPeriod(at("2026-11-13T15:14:00-03:00"), "all", today), true);
});

test("sem data confiável a sessão nunca some", () => {
  assert.equal(isInKanbanPeriod({ completedAt: null, updatedAt: "invalido", openedAt: "" }, "7d", today), true);
});
