import assert from "node:assert/strict";
import test from "node:test";
import type { User as FirebaseUser } from "firebase/auth";
import { fetchClientBootstrap } from "../../src/lib/client-bootstrap";

const actor = { getIdToken: async () => "test-token" } as FirebaseUser;

test("directory follows empty authorized pages and publishes all pages once, deduplicating IDs", async (t) => {
  const cursors: (string | null)[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const cursor = new URL(url, "http://local").searchParams.get("cursor"); cursors.push(cursor);
    return Response.json(cursor === null ? { users: [], usersNextCursor: "page-2" }
      : cursor === "page-2" ? { users: [{ id: "u1" }], usersNextCursor: "page-3" }
      : { users: [{ id: "u1" }, { id: "u2" }], usersNextCursor: null });
  });
  const result = await fetchClientBootstrap(actor, ["users"]);
  assert.deepEqual(result.users?.map((user) => user.id), ["u1", "u2"]);
  assert.deepEqual(cursors, [null, "page-2", "page-3"]);
});

test("failure after page one rejects the whole directory rather than returning partial people", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => new URL(url, "http://local").searchParams.has("cursor")
    ? Response.json({ error: { message: "Falha temporária" } }, { status: 503 })
    : Response.json({ users: [{ id: "u1" }], usersNextCursor: "page-2" }));
  await assert.rejects(fetchClientBootstrap(actor, ["users"]), /Falha temporária/);
});

test("nonadvancing pagination fails instead of looping indefinitely", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ users: [], usersNextCursor: "same" }));
  await assert.rejects(fetchClientBootstrap(actor, ["users"]), /não avançou/);
});

test("a nonadjacent cursor cycle cannot trigger unbounded directory requests", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ users: [], usersNextCursor: calls % 2 ? "page-a" : "page-b" });
  });
  await assert.rejects(fetchClientBootstrap(actor, ["users"]), /não avançou/);
  assert.equal(calls, 3);
});
