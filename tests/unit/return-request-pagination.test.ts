import assert from "node:assert/strict";
import test from "node:test";
import { parseReturnRequestPage, returnRequestCreateSchema, returnRequestCursor } from "../../src/features/return-requests/lib/schema";

test("pagination preserves timestamp and stable ID ties without relying on optional archival fields", () => {
  for (const id of ["a", "b"]) {
    const row = { id, createdAt: "2026-12-10T12:00:00.000Z" };
    const cursor = returnRequestCursor(row);
    assert.deepEqual(parseReturnRequestPage(new URLSearchParams({ cursor })), row);
  }
  assert.equal(parseReturnRequestPage(new URLSearchParams()), undefined);
});

test("invalid, duplicated and unknown cursor parameters are rejected", () => {
  for (const params of [new URLSearchParams("cursor="), new URLSearchParams("cursor=x&cursor=y"), new URLSearchParams("limit=100000"),
    new URLSearchParams({ cursor: Buffer.from(JSON.stringify({ id: "foreign/path", createdAt: "2026-12-10T12:00:00.000Z" })).toString("base64url") })]) {
    assert.throws(() => parseReturnRequestPage(params));
  }
});

test("request creation keeps server-owned identity and rejects invalid amounts", () => {
  const input = { tipo: "devolucao", insumoId: "p1", lote: " L1 ", quantidade: 1000, motivo: "Produto avariado no recebimento", createdBy: { userId: "spoof" } };
  const parsed = returnRequestCreateSchema.parse(input);
  assert.equal(parsed.quantidade, 1000); assert.equal(parsed.lote, "L1");
  assert.equal("createdBy" in parsed, false);
  for (const quantidade of [0, -1, Number.NaN, "1.000,00"]) assert.equal(returnRequestCreateSchema.safeParse({ ...input, quantidade }).success, false);
});
