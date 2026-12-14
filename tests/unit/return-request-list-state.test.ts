import assert from "node:assert/strict";
import test from "node:test";
import type { ReturnRequest } from "../../src/types";
import { upsertReturnRequestInList } from "../../src/features/return-requests/lib/list-state";

const row = (id: string, stamp = "2026-12-10T12:00:00.000Z") => ({ id, createdAt: stamp, updatedAt: stamp, status: "em_andamento" }) as ReturnRequest;

test("snapshot-before-response creation is idempotent and preserves list ordering", () => {
  const incoming = row("new", "2026-12-10T13:00:00.000Z");
  const result = upsertReturnRequestInList([incoming, row("old")], incoming);
  assert.deepEqual(result.map((item) => item.id), ["new", "old"]);
  assert.deepEqual(upsertReturnRequestInList(result, incoming), result);
});

test("a delayed creation response does not overwrite a newer live status", () => {
  const created = row("same");
  const changed = { ...created, updatedAt: "2026-12-10T13:00:00.000Z", status: "finalizado_sucesso" as const };
  assert.deepEqual(upsertReturnRequestInList([changed], created), [changed]);
});
