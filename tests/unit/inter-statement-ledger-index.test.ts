import assert from "node:assert/strict";
import test from "node:test";
import {
  configuredInterStatementAccount, interLedgerReferenceKeys, ledgerIdentity,
} from "../../src/features/financial/inter-statement-ledger-index.server";

test("normaliza números, espaços e variantes de detalhes no mesmo namespace da conta", () => {
  const direct = { endToEndId: 802, interRequestId: "\tref-13 " };
  const nested = { bankStatementData: { detalhes: { endToEndId: " 802\t" }, details: { codigoSolicitacao: "ref-13" } } };
  const keys = interLedgerReferenceKeys("account-test", direct);
  assert.deepEqual(keys, interLedgerReferenceKeys("account-test", nested));
  assert.notDeepEqual(keys, interLedgerReferenceKeys("other-account", nested));
  assert.notDeepEqual(keys, interLedgerReferenceKeys("account-test", { interRequestId: "802", endToEndId: "ref-13" }));
  assert.equal(keys.length, 3);
  assert.ok(keys.every((key) => /^inter_[a-f0-9]{48}$/.test(key)));
});

test("conserva referências conflitantes no índice para que nenhuma variante escape da revisão", () => {
  const data = { endToEndId: "E001", bankStatementData: { detalhes: { endToEndId: " E002\t" } } };
  const identity = ledgerIdentity(data);
  assert.equal(identity.conflict, true);
  assert.deepEqual(identity.observed.endToEndId, ["E002", "E001"]);
  assert.equal(interLedgerReferenceKeys("account-test", data).length, 4);
});

test("o extrato e a carga ignoram conta primária vazia e usam a conta da Cobrança", (t) => {
  const keys = ["INTER_STATEMENT_BANK_ACCOUNT_ID", "INTER_COBRANCA_BANK_ACCOUNT_ID"];
  const initial = keys.map((key) => process.env[key]);
  t.after(() => keys.forEach((key, index) => {
    if (initial[index] === undefined) delete process.env[key];
    else process.env[key] = initial[index];
  }));
  process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = " \t ";
  process.env.INTER_COBRANCA_BANK_ACCOUNT_ID = " fallback-test ";
  assert.equal(configuredInterStatementAccount(), "fallback-test");
  process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = " primary-test ";
  assert.equal(configuredInterStatementAccount(), "primary-test");
});


test("localiza cada referência forte pelo tipo e pelo valor cruzado, inclusive sob detalhes diretos", () => {
  const account = "account-test";
  const typed = interLedgerReferenceKeys(account, { idTransacao: "raw-value" });
  const crossed = interLedgerReferenceKeys(account, { bankStatementData: { details: { codigoAutenticacao: " raw-value " } } });
  const directDetails = interLedgerReferenceKeys(account, { detalhes: { codigoAutenticacao: " raw-value " } });
  assert.equal(typed.filter((key) => crossed.includes(key)).length, 1);
  assert.deepEqual(directDetails, crossed);
  assert.equal(typed.filter((key) => interLedgerReferenceKeys(account, { codigoSolicitacao: "raw-value" }).includes(key)).length, 0);
});
