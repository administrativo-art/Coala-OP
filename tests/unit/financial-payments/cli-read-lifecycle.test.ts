import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import { FieldValue } from "firebase-admin/firestore";
import { NextRequest } from "next/server";
import { cliReadMessage, cliReadPath } from "../../../src/lib/cli-read-proof";
import { PROFILE_COMPLIANCE_POLICY_VERSION } from "../../../src/features/hr/profile-compliance";

test("pareia por sessão humana, consulta com chave durável e bloqueia a mesma chave após revogar", async () => {
  const loader = createRequire(import.meta.url);
  function stub(module: string, exports: object) {
    const id = loader.resolve(module);
    loader.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
  }

  const uid = "fixture-user";
  const user: Record<string, unknown> = {
    isActive: true,
    profileId: "admin",
    profileCompliance: { status: "complete", policyVersion: PROFILE_COMPLIANCE_POLICY_VERSION },
  };
  function snapshot(id: string, data: Record<string, unknown>) {
    return { id, exists: true, data: () => data, get: (field: string) => data[field] };
  }

  const userRef = { get: async () => snapshot(uid, user) };
  const profile = { get: async () => snapshot("admin", { isDefaultAdmin: true }) };
  stub("server-only", {});
  stub("../../../src/lib/firebase-admin", {
    dbAdmin: {
      collection: (name: string) => ({ doc: () => name === "users" ? userRef : profile }),
      runTransaction: async (callback: (transaction: object) => Promise<void>) => callback({
        get: () => userRef.get(),
        update: (_ref: unknown, patch: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(patch)) {
            if (value === FieldValue.delete()) delete user[key];
            else user[key] = value;
          }
        },
      }),
    },
    authAdmin: {
      verifyIdToken: async (token: string) => {
        assert.equal(token, "fixture-human");
        return { uid, auth_time: Math.floor(Date.now() / 1000) };
      },
      getUser: async () => ({ disabled: false, customClaims: {} }),
    },
  });

  const expense = snapshot("expense-1", {
    description: "Despesa de teste", status: "provisioned", totalValue: 100,
    dueDate: { toDate: () => new Date("2026-12-10T03:00:00Z") },
  });
  const order = snapshot("payment-1", {
    expenseId: expense.id, status: "scheduled", bankStatus: "AGENDADO", interRequestId: "fixture", amount: 100,
  });
  function query(docs: object[]) {
    return { where: () => query(docs), limit: () => query(docs), get: async () => ({ size: docs.length, docs }) };
  }
  stub("../../../src/lib/firebase-financial-admin", { financialDbAdmin: { collection: () => query([expense]) } });
  stub("../../../src/features/financial/payment-requests/repository.server", { paymentRequestRef: () => ({ parent: query([order]) }) });

  const { POST, DELETE } = loader("../../../src/app/api/auth/cli-read/route") as typeof import("../../../src/app/api/auth/cli-read/route");
  const { GET } = loader("../../../src/app/api/financial/cli-provisions/route") as typeof import("../../../src/app/api/financial/cli-provisions/route");
  const context = { params: Promise.resolve({}) };
  const origin = "https://example.test";
  const managementUrl = origin + "/api/auth/cli-read";
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  const humanHeaders = { Authorization: "Bearer fixture-human", "Content-Type": "application/json" };

  const paired = await POST(new NextRequest(managementUrl, {
    method: "POST", headers: humanHeaders, body: JSON.stringify({ publicKey: key }),
  }), context);
  assert.equal(paired.status, 200, await paired.clone().text());

  const search = "?from=2026-12-01&to=2026-12-10";
  const timestamp = String(Date.now());
  const signature = sign(null, Buffer.from(cliReadMessage(uid, timestamp, search)), privateKey).toString("base64url");
  const lookup = () => GET(new NextRequest(origin + cliReadPath + search, {
    headers: { "x-coala-cli-user": uid, "x-coala-cli-timestamp": timestamp, "x-coala-cli-signature": signature },
  }), context);

  const allowed = await lookup();
  assert.equal(allowed.status, 200, await allowed.clone().text());
  const data = await allowed.json();
  assert.equal(data.items[0].payments[0].status, "scheduled");
  assert.equal(data.bankSource, "last-recorded-in-coala");

  user.isActive = false;
  assert.equal((await lookup()).status, 401);
  user.isActive = true;
  const revoked = await DELETE(new NextRequest(managementUrl, { method: "DELETE", headers: humanHeaders }), context);
  assert.equal(revoked.status, 200, await revoked.clone().text());
  assert.equal((await lookup()).status, 401);
});
