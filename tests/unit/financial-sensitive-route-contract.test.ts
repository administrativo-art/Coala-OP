import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const base = "../../src/app/api/financial/";
const routes = [
  { path: "payment-requests/[id]/proof/route.ts", method: "GET", action: "viewProof" },
  { path: "payment-requests/[id]/refresh/route.ts", method: "POST", action: "refresh" },
  { path: "expenses/[expenseId]/payments/route.ts", method: "POST", action: "pay" },
];

for (const { path, method, action } of routes) {
  test(`${method} ${path} adota o contrato de autorização da ação ${action}`, () => {
    const source = readFileSync(new URL(base + path, import.meta.url), "utf8");
    assert.match(source, /from "@\/lib\/security\/secure-route\.server"/);
    assert.match(source, new RegExp(`export const ${method} = secureRoute\\(`));
    assert.match(source, new RegExp(`\\b${action}\\b`));
  });
}
