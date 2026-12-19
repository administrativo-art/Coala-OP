import { classifyInterCreditObservation, interCreditPairTransition, interCreditPairWindowTransition, strongestInterCreditObservation, interCreditRecoveryEligible } from "../../src/features/financial/lib/inter-credit-pair";
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { verifyDistinctInterRows } from "../../src/features/financial/lib/inter-credit-evidence";
import { creditIdentity, creditKeys, readCumulativeStatementCreditIdentity, strictCreditCents } from "../../src/features/financial/lib/inter-credit-identity";
import { interCreditEvidenceKeys } from "../../src/features/financial/inter-statement-ledger-index.server";
import { inspectStatementBatch, normalizeInterStatementEntries } from "../../src/lib/integrations/inter/statements.server";

const date = "2026-12-18";
const base = { dataEntrada: date, valor: 40, tipoOperacao: "CREDITO" };
const statement = { ...base, idTransacao: "individual-a", endToEndId: "E1111111111111111111111111111111" };
const deposit = { ...base, idTransacao: "individual-b", endToEndId: "E2222222222222222222222222222222", codigoSolicitacao: "request-b" };
const input = { statementDate: date, depositDate: date, requestCode: "request-b", amountCents: 4_000,
  knownKeys: interCreditEvidenceKeys("account", { idTransacao: "individual-a" }) };

test("prova dois créditos de mesmo valor por chaves bancárias e não pelo valor", () => {
  const evidence = verifyDistinctInterRows("account", input, normalizeInterStatementEntries([statement, deposit]));
  assert.ok(evidence);
  assert.notEqual(evidence.statementEvidence.fingerprint, evidence.depositEvidence.fingerprint);
});

test("uma referência forte comum, reutilização da solicitação ou evidência ausente impedem confirmação", () => {
  const rows = [
    [statement, { ...deposit, endToEndId: statement.endToEndId }],
    [statement, deposit, { ...deposit, idTransacao: "extra" }],
    [statement, deposit, { ...deposit, dataEntrada: "data-inválida" }],
    [statement, { ...deposit, codigoSolicitacao: undefined }],
    [statement, { ...deposit, dataEntrada: "2026-12-17" }],
  ];
  for (const row of rows) assert.equal(verifyDistinctInterRows("account", input, normalizeInterStatementEntries(row)), null);
});

test("uma referência anteriormente conhecida e omitida na consulta continua impedindo a distinção", () => {
  const knownIdentity = creditIdentity("account", {
    idTransacao: "individual-a", codigoAutenticacao: "historical-reference",
  });
  const crossed = { ...deposit, identificador: "historical-reference" };
  const sameType = { ...deposit, codigoAutenticacao: "historical-reference" };
  for (const receipt of [crossed, sameType]) {
    assert.equal(verifyDistinctInterRows("account", { ...input, knownIdentity }, normalizeInterStatementEntries([statement, receipt])), null);
  }
  const verified = verifyDistinctInterRows("account", { ...input, knownIdentity }, normalizeInterStatementEntries([statement, deposit]));
  assert.equal(verified?.statementEvidence.identity.codigoAutenticacao.key, knownIdentity.codigoAutenticacao.key);
});

test("confere toda a janela inclusive linhas contraditórias sob outro tipo ou ancoradas em dado omitido", () => {
  const knownIdentity = creditIdentity("account", { idTransacao: "individual-a", codigoAutenticacao: "known-only" });
  for (const extra of [
    { ...statement, dataEntrada: "2026-12-17", valor: 41 },
    { ...base, identificador: statement.endToEndId, dataEntrada: "2026-12-17", valor: 41 },
    { ...base, identificador: "known-only", idTransacao: "other", dataEntrada: "2026-12-17", valor: 41 },
  ]) {
    assert.equal(verifyDistinctInterRows("account", { ...input, knownIdentity }, normalizeInterStatementEntries([statement, deposit, extra])), null);
  }
});

test("a Cobrança exige centavos exatos em números e texto", () => {
  for (const fractional of [50.994, "50,994", "50.994", "1.050,994"]) assert.equal(strictCreditCents(fractional), null);
  assert.equal(strictCreditCents(50.99), 5099);
  assert.equal(strictCreditCents("1.050,99"), 105099);
});

test("a CLI documenta a consulta e exige confirmação antes de abrir a sessão de escrita", () => {
  const path = "scripts/financial/coala-authenticated-payment.mts";
  const run = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", path, ...args], { encoding: "utf8" });
  const help = run("--help");
  assert.equal(help.status, 0, help.stderr);
  for (const command of ["inter-credit-list", "inter-credit-preview", "inter-credit-confirm", "inter-credit-resume"]) {
    assert.ok(help.stdout.includes(command));
  }
  for (const command of ["inter-credit-confirm", "inter-credit-resume"]) {
    const refused = run(command, "--email", "fixture@example.test", "--batch-id", "synthetic");
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /confirm-financial-actions/);
  }
});

test("a escala do texto do extrato é validada antes de converter para número", () => {
  const [unsafe, accepted] = normalizeInterStatementEntries([
    { ...deposit, valor: "50.990000000000000001" },
    { ...deposit, valor: "50.990000000000000000" },
  ]);
  assert.equal(unsafe.invalid, true);
  assert.equal(accepted.invalid, undefined);
  assert.equal(accepted.amount, 50.99);
});

test("o leitor cumulativo preserva a prova auxiliar e recusa contradição em qualquer fonte", () => {
  const supplemental = creditIdentity("account", { codigoAutenticacao: "alias-b" });
  const event = { bankStatementData: statement, creditReviewKeys: creditKeys(supplemental) };
  const auxiliaries = [{ creditIdentity: supplemental }];
  const input = { event, auxiliaries, incoming: { idTransacao: statement.idTransacao } };
  assert.equal(readCumulativeStatementCreditIdentity("account", input)?.codigoAutenticacao.key, supplemental.codigoAutenticacao.key);
  assert.equal(readCumulativeStatementCreditIdentity("account", { ...input, auxiliaries: [] }), null);
  assert.equal(readCumulativeStatementCreditIdentity("account", { ...input,
    incoming: { codigoAutenticacao: "contradição" } }), null);
});

test("o plano da janela agrupa aliases disjuntos pelo mesmo recibo protegido", () => {
  const entries = normalizeInterStatementEntries([
    { ...base, endToEndId: "settlement-a" },
    { ...base, valor: 41, codigoAutenticacao: "receipt-b" },
    { ...base, idTransacao: "separate-entry" },
  ]);
  const receipt = { targets: ["receipt:canonical"], rejected: false };
  const batch = inspectStatementBatch(entries, [receipt, receipt, { targets: [], rejected: false }]);
  assert.deepEqual([...batch.conflicting], [0, 1]);
  assert.deepEqual([...batch.groupable], [2]);
});

test("incompatibilidade bancária exige observação forte comum e separa a suspensão da disputa", () => {
  const account = "account";
  const [known, changedAlias, wrongAmount, correct] = normalizeInterStatementEntries([
    { ...base, idTransacao: "receipt-original", codigoSolicitacao: "same-request" },
    { ...base, endToEndId: "receipt-other-alias", codigoSolicitacao: "same-request" },
    { ...base, endToEndId: "receipt-other-alias", valor: 41 },
    { ...base, endToEndId: "receipt-other-alias" },
  ]);
  const proof = { date: known.date, amountCents: 4_000,
    identity: creditIdentity(account, { idTransacao: "receipt-original", codigoSolicitacao: "same-request" }) };
  assert.equal(classifyInterCreditObservation(account, changedAlias, proof), "inconclusive");
  assert.equal(classifyInterCreditObservation(account, wrongAmount, proof), "inconclusive");
  const cumulative = { ...proof, identity: { ...proof.identity, ...creditIdentity(account, { endToEndId: "receipt-other-alias" }) } };
  assert.equal(classifyInterCreditObservation(account, wrongAmount, cumulative), "contradictory");
  assert.equal(classifyInterCreditObservation(account, correct, cumulative), "consistent");
});

test("as duas suspensões mudam separadamente e a disputa do par é terminal", () => {
  const first = interCreditPairTransition({ status: "confirmed", suspendedSides: [] }, "statement", "inconclusive");
  assert.deepEqual(first, { status: "suspended", suspendedSides: ["statement"] });
  assert.ok(first);
  const second = interCreditPairTransition(first, "receipt", "inconclusive");
  assert.deepEqual(second, { status: "suspended", suspendedSides: ["receipt", "statement"] });
  assert.ok(second);
  assert.deepEqual(interCreditPairTransition(second, "statement", "consistent"), { status: "suspended", suspendedSides: ["receipt"] });
  const disputed = interCreditPairTransition(second, "receipt", "contradictory");
  assert.equal(disputed?.status, "disputed");
  assert.ok(disputed);
  assert.equal(interCreditPairTransition(disputed, "statement", "consistent"), null);
});

test("a pior observação de cada lado prevalece na janela em qualquer ordem", () => {
  for (const observations of [
    ["consistent", "inconclusive", "contradictory"], ["contradictory", "consistent", "inconclusive"],
  ] as const) {
    const strongest = strongestInterCreditObservation(strongestInterCreditObservation(observations[0], observations[1]), observations[2]);
    assert.equal(strongest, "contradictory");
    assert.equal(interCreditPairWindowTransition({ status: "suspended", suspendedSides: ["receipt"] },
      { statement: strongest, receipt: "consistent" })?.status, "disputed");
  }
  assert.deepEqual(interCreditPairWindowTransition({ status: "suspended", suspendedSides: ["receipt"] },
    { statement: strongestInterCreditObservation("consistent", "inconclusive"), receipt: "consistent" }),
  { status: "suspended", suspendedSides: ["statement"] });
});


test("a prova cumulativa do recibo torna visível a linha divergente que traz só o alias omitido", () => {
  const account = "account";
  const [statement, receipt, hidden] = normalizeInterStatementEntries([
    { dataEntrada: "2026-12-07", idTransacao: "S", valor: 50.99, tipoOperacao: "CREDITO" },
    { dataEntrada: "2026-12-07", idTransacao: "X", codigoSolicitacao: "request", valor: 50.99, tipoOperacao: "CREDITO" },
    { dataEntrada: "2026-12-07", codigoAutenticacao: "Y", valor: 51, tipoOperacao: "CREDITO" },
  ]);
  const input = {
    statementDate: statement.date, depositDate: receipt.date, amountCents: 5099, requestCode: "request",
    knownKeys: {}, knownIdentity: creditIdentity(account, { idTransacao: "S" }),
    knownReceipt: { date: receipt.date, amountCents: 5099,
      identity: creditIdentity(account, { idTransacao: "X", codigoAutenticacao: "Y", codigoSolicitacao: "request" }) },
  };
  assert.equal(verifyDistinctInterRows(account, input, [statement, receipt, hidden]), null);
  assert.ok(verifyDistinctInterRows(account, input, [statement, receipt])?.depositEvidence.keys.codigoAutenticacao);
});

test("revalidação exige que todas as suspensões atuais sejam da recuperação", () => {
  const suspended = { status: "suspended", suspendedSides: ["receipt", "statement"] };
  assert.equal(interCreditRecoveryEligible({ ...suspended, recoverySuspendedSides: ["receipt"] }), false);
  assert.equal(interCreditRecoveryEligible({ ...suspended, recoverySuspendedSides: ["receipt", "statement"] }), true);
  assert.equal(interCreditRecoveryEligible({ ...suspended, status: "disputed", recoverySuspendedSides: ["receipt", "statement"] }), false);
});
