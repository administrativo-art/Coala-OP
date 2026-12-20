// Operação cadastral única. Não recebe conta nem workspace pela linha de comando.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { NextRequest } from "next/server";
import { withCoalaSession } from "./coala-authenticated-payment.mts";

let step = "config";
async function main() {
  const [, , mode, email, revision] = process.argv;
  const apply = mode === "--confirm-exclusive";
  if (!email || (apply ? !revision || process.argv.length !== 5 : mode !== "--check" || process.argv.length !== 4)) {
    throw new Error();
  }
  if (process.env.NODE_ENV !== "production" || process.env.FIREBASE_PROJECT_ID !== "smart-converter-752gf"
    || process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error();
  const config = parse(readFileSync(new URL("../../apphosting.yaml", import.meta.url), "utf8"));
  const value = (name: string) => {
    const rows = config.env.filter((row: { variable: string }) => row.variable === name);
    return rows.length === 1 ? rows[0].value : null;
  };
  const id = value("INTER_STATEMENT_BANK_ACCOUNT_ID");
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(id)
    || id !== value("INTER_COBRANCA_BANK_ACCOUNT_ID") || id !== process.env.INTER_STATEMENT_BANK_ACCOUNT_ID) throw new Error();
  const { requireUser } = await import("../../src/lib/auth-server");
  const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin");
  const { resolveUnitAccess } = await import("../../src/lib/unit-access");
  step = "session";
  const actor = await withCoalaSession(email, (token) => requireUser(new NextRequest("https://op.coalashakes.com/", {
    method: "POST", headers: { Authorization: "Bearer " + token },
  })));
  step = "access";
  const financial = actor.permissions.financial;
  if (actor.viewAs || actor.workspace_id !== "coala" || !actor.decoded.uid
    || (!actor.isDefaultAdmin && !(financial?.view && financial.settings?.view && financial.settings.manageBankAccounts))
    || !resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits) throw new Error();
  step = "account";
  const ref = db.collection("bankAccounts").doc(id);
  const result = await db.runTransaction(async tx => {
    const account = await tx.get(ref);
    if (!account.exists || !account.updateTime || account.get("active") === false) throw new Error();
    const workspace = account.get("workspaceId");
    const current = account.updateTime.seconds + "-" + account.updateTime.nanoseconds;
    if (workspace === actor.workspace_id) return { status: "already_bound" };
    if (workspace != null || (apply && revision !== current)) throw new Error();
    step = "conflict_check";
    let checked = 0;
    let charges = 0;
    for (const collection of ["interCobrancas", "cashDepositBatches", "stoneMerchantMappings", "transactions", "bankStatementEvents"]) {
      // A Cobrança e o malote precedem o lançamento e não possuem accountId.
      const allOrigins = collection === "interCobrancas" || collection === "cashDepositBatches";
      const source = db.collection(collection);
      const query = allOrigins ? source : source.where("accountId", "==", id);
      const rows = await tx.get(query.select("workspaceId").limit(501));
      if (rows.size > 500 || rows.docs.some(row => (allOrigins || row.get("workspaceId") != null)
        && row.get("workspaceId") !== actor.workspace_id)) throw new Error();
      if (collection === "interCobrancas") charges = rows.size;
      checked += rows.size;
    }
    if (!apply) return { status: "eligible", revision: current, checked, charges };
    step = "bind";
    tx.update(ref, { workspaceId: actor.workspace_id }, { lastUpdateTime: account.updateTime });
    return { status: "bound", checked };
  }, apply ? { maxAttempts: 1 } : { readOnly: true });
  step = "verify";
  if (apply && (await ref.get()).get("workspaceId") !== actor.workspace_id) throw new Error();
  console.log(JSON.stringify(result));
}
main().catch(() => {
  process.stderr.write("Vínculo do Inter interrompido na etapa " + step + "\n");
  process.exitCode = 1;
});
