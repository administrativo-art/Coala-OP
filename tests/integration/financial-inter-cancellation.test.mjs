import { readyInterLedgerIndex } from "../helpers/inter-statement-ledger-index.mjs";
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { rootCertificates } from "node:tls";
import test from "node:test";
import axios, { AxiosHeaders } from "axios";
import { boletoFixture } from "../helpers/boleto-fixture.ts";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { authorizePaymentRequest, cancelAndReplaceExpenseBoletoPaymentRequest, createInboxBarcodePaymentRequest,
  refreshPaymentRequest, submitPaymentRequest, preflightExpenseBoletoReplacement } = await import("../../src/features/financial/payment-requests/service.server.ts");
const { clearInterTokenCache } = await import("../../src/lib/integrations/inter/client.server.ts");

const actor = { uid: "operator", email: "operator@example.test" };
const scheduledFor = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());
const dueDate = new Date(Date.parse(`${scheduledFor}T12:00:00Z`) + 15 * 86_400_000).toISOString().slice(0, 10);
const certificate = rootCertificates.find((value) => Date.parse(new X509Certificate(value).validTo) > Date.now() + 90 * 86_400_000);
assert.ok(certificate);

async function withBank(adapter, run) {
  const keys = ["INTER_ENVIRONMENT", "INTER_CLIENT_ID", "INTER_CLIENT_SECRET", "INTER_CERTIFICATE_BASE64", "INTER_PRIVATE_KEY_BASE64"];
  const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const previousAdapter = axios.defaults.adapter;
  Object.assign(process.env, {
    INTER_ENVIRONMENT: "production", INTER_CLIENT_ID: "fixture", INTER_CLIENT_SECRET: "fixture",
    INTER_CERTIFICATE_BASE64: Buffer.from(certificate).toString("base64"),
    INTER_PRIVATE_KEY_BASE64: Buffer.from("fixture-private-key").toString("base64"),
  });
  axios.defaults.adapter = async (config) => {
    if (config.url?.endsWith("/oauth/v2/token")) return { config, data: { access_token: "fixture", expires_in: 3600 }, headers: new AxiosHeaders(), status: 200, statusText: "OK" };
    return adapter(config);
  };
  clearInterTokenCache();
  try { return await run(); } finally {
    clearInterTokenCache(); axios.defaults.adapter = previousAdapter;
    for (const key of keys) if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key];
  }
}

function ok(config, data = {}) { return { config, data, headers: new AxiosHeaders(), status: 200, statusText: "OK" }; }
function deferred() { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; }

async function fixture(suffix, overrides = {}) {
  const id = `cancel-${suffix}`;
  const expenseId = `expense-${suffix}`;
  const requestRef = db.collection("bankPaymentRequests").doc(id);
  const expenseRef = db.collection("expenses").doc(expenseId);
  const debitRef = db.collection("expectedBankDebits").doc(`request_${id}`);
  const attachmentRef = db.collection("expenseBoletoAttachments").doc(expenseId);
  const request = {
    workspaceId: "coala", sourceType: "expense_boleto", sourceId: expenseId, expenseId,
    paymentRail: "barcode", status: "scheduled", interRequestId: `inter-${suffix}`,
    amount: 100, barcodeSnapshot: { code: "12345678901234567890123456789012345678901234567", dueDate, scheduledFor: dueDate, beneficiaryDocument: "12345678000195" },
    submissionAttemptCount: 1, createdAt: "2026-10-20T00:00:00Z", updatedAt: "2026-10-20T00:00:00Z",
    ...overrides,
  };
  await Promise.all([
    requestRef.set(request),
    expenseRef.set({ workspaceId: "coala", status: "pending", paymentState: "pending", paymentMethod: "single", paymentRequestId: id, totalValue: 100, dueDate }),
    debitRef.set({ workspaceId: "coala", status: "active", paymentRequestId: id, expenseId, bankTransactionCode: request.interRequestId }),
    attachmentRef.set({ workspaceId: "coala", barcode: request.barcodeSnapshot.code, amountCents: 10000, dueDate, beneficiaryDocument: request.barcodeSnapshot.beneficiaryDocument }),
  ]);
  return { id, expenseId, requestRef, expenseRef, debitRef, attachmentRef };
}

async function prepareScheduledInboxFixture(suffix, amount, paymentDueDate = dueDate) {
  const expenseId = `expense-${suffix}`;
  const sourceId = `primary-${suffix}`;
  const interRequestId = `inter-${suffix}`;
  const code = boletoFixture(paymentDueDate, Math.round(amount * 100));
  const expenseRef = db.collection("expenses").doc(expenseId);
  const primary = db.collection("financialInboxMessages").doc(sourceId);
  await Promise.all([
    expenseRef.set({ workspaceId: "coala", status: "pending", paymentState: "pending",
      paymentMethod: "single", totalValue: amount, dueDate: paymentDueDate, financialInboxMessageId: sourceId }),
    primary.set({ workspaceId: "coala", status: "linked", linkedExpenseId: expenseId,
      subject: "Boleto sintético da Caixa", rawSha256: createHash("sha256").update(sourceId).digest("hex"),
      classification: { barcode: code, dueDate: paymentDueDate, amountCents: Math.round(amount * 100) },
      resolution: { targetType: "expense", targetId: expenseId, kind: "new_charge", status: "identified", financialState: "open" } }),
  ]);
  const request = await createInboxBarcodePaymentRequest({ inboxMessageId: sourceId, workspaceId: "coala",
    scheduledFor, beneficiaryDocument: "11222333000181" }, actor, { workspace_id: "coala", userDoc: { id: actor.uid }, isDefaultAdmin: true });
  assert.equal((await primary.get()).get("paymentRequestId"), request.id);
  assert.equal((await expenseRef.get()).get("paymentRequestId"), undefined);
  await authorizePaymentRequest(request.id, actor);
  let submitted = 0;
  await withBank(async (config) => {
    if (config.method === "get") return ok(config, []);
    assert.equal(config.method, "post");
    submitted += 1;
    return ok(config, { statusPagamento: "AGENDADO", codigoTransacao: interRequestId, dataAgendamento: scheduledFor });
  }, async () => {
    assert.equal((await submitPaymentRequest(request.id, actor)).status, "scheduled");
  });
  assert.equal(submitted, 1);
  assert.equal((await primary.get()).get("status"), "archived");
  const debitRef = db.collection("expectedBankDebits").doc(`request_${request.id}`);
  assert.equal((await debitRef.get()).get("financialInboxMessageId"), sourceId);
  assert.equal((await expenseRef.get()).get("paymentRequestId"), undefined);
  return { id: request.id, expenseId, expenseRef, sourceId, primary, interRequestId, debitRef,
    requestRef: db.collection("bankPaymentRequests").doc(request.id) };
}

async function alreadyCancelledFixture(suffix) {
  const code = boletoFixture(dueDate, 10000);
  const target = await fixture(suffix, {
    status: "rejected", bankStatus: "CANCELADO", idempotencyKey: `old-idempotency-${suffix}`,
    barcodeSnapshot: { code, dueDate, scheduledFor: dueDate, beneficiaryDocument: "12345678000195" },
  });
  await target.debitRef.update({ status: "cancelled" });
  const evidence = { codigoTransacao: `inter-${suffix}`, codigoBarra: code, statusPagamento: "CANCELADO", valorNominal: 100,
    valorPago: 0, cpfCnpjBeneficiario: "12.345.678/0001-95", dataVencimentoTitulo: dueDate };
  return { ...target, evidence };
}

async function completeSubmissionFixture(target) {
  const competenceMonth = dueDate.slice(0, 7);
  await Promise.all([
    target.expenseRef.update({ competenceMonth }),
    target.attachmentRef.update({ competenceMonth, documentReference: "Synthetic billing document", confirmed: true }),
  ]);
}

test("CANCELADO com valorPago igual e autenticação cria nova versão sem DELETE/POST nem baixa da despesa", async () => {
  const target = await alreadyCancelledFixture("already-cancelled");
  target.evidence.valorPago = 100;
  target.evidence.autenticacao = "SYNTHETIC_AUTH_PRESENT";
  let reads = 0;
  await withBank(async (config) => {
    assert.equal(config.method, "get");
    assert.equal(config.params.codigoTransacao, target.evidence.codigoTransacao);
    reads++;
    return ok(config, [target.evidence]);
  }, async () => {
    const snapshots = await Promise.all([target.requestRef.get(), target.expenseRef.get(), target.debitRef.get()]);
    const preflight = await preflightExpenseBoletoReplacement({ id: target.id, ...snapshots[0].data() }, scheduledFor, "coala");
    assert.equal(preflight.eligible, true);
    assert.equal(preflight.authenticationPresent, true);
    assert.equal(preflight.paidAmount.amountCents, 10000);
    const afterPreflight = await Promise.all([target.requestRef.get(), target.expenseRef.get(), target.debitRef.get()]);
    afterPreflight.forEach((snapshot, index) => assert.deepEqual(snapshot.data(), snapshots[index].data()));
    const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    assert.equal(replacement.id, `${target.id}_v2`);
    assert.equal(replacement.status, "awaiting_financial_authorization");
    assert.equal(replacement.expenseId, target.expenseId);
    assert.equal(replacement.supersedesPaymentRequestId, target.id);
    assert.equal(replacement.barcodeSnapshot.code, target.evidence.codigoBarra);
    assert.equal(replacement.barcodeSnapshot.scheduledFor, scheduledFor);
    assert.equal(replacement.amount, 100);
    assert.equal(replacement.submissionAttemptCount, 0);
    assert.notEqual(replacement.idempotencyKey, "old-idempotency-already-cancelled");
    assert.equal((await target.requestRef.get()).get("status"), "cancelled");
    assert.equal((await target.requestRef.get()).get("supersededByPaymentRequestId"), replacement.id);
    assert.equal((await target.expenseRef.get()).get("paymentRequestId"), replacement.id);
    assert.equal((await target.expenseRef.get()).get("totalValue"), 100);
    assert.equal((await target.expenseRef.get()).get("status"), "pending");
    assert.equal((await target.expenseRef.get()).get("paidAt"), undefined);
    assert.equal((await target.expenseRef.get()).get("linkedBankTransactionId"), undefined);
    assert.equal((await target.debitRef.get()).get("status"), "cancelled");
    assert.equal((await db.collection("payments").where("expenseId", "==", target.expenseId).get()).empty, true);
    assert.equal((await db.collection("transactions").where("expenseId", "==", target.expenseId).get()).empty, true);
    assert.equal((await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor)).id, replacement.id);
    assert.equal(reads, 2);
    const events = await target.requestRef.collection("events").where("type", "==", "INTER_BARCODE_CANCELLED_ORDER_REPLACEMENT_STARTED").get();
    assert.equal(events.size, 1);
  });
});

test("prévia fresca é somente leitura e a substituição reutiliza a mesma guarda de valorPago", async () => {
  const target = await alreadyCancelledFixture("readonly-preflight");
  const before = await Promise.all([target.requestRef.get(), target.expenseRef.get(), target.debitRef.get()]);
  const request = { id: target.id, ...before[0].data() };
  let paidAmount = 0;
  let reads = 0;
  await withBank(async (config) => {
    assert.equal(config.method, "get");
    assert.equal(config.params.codigoTransacao, target.evidence.codigoTransacao);
    reads++;
    return ok(config, [{ ...target.evidence, valorPago: paidAmount, autenticacao: "SECRET_AUTH", nsu: "SECRET_NSU" }]);
  }, async () => {
    const initial = await preflightExpenseBoletoReplacement(request, scheduledFor, "coala");
    assert.equal(initial.eligible, true);
    assert.equal(initial.authenticationPresent, true);
    assert.equal(initial.nsuPresent, true);
    assert.equal(JSON.stringify(initial).includes("SECRET"), false);
    paidAmount = 99;
    const blocked = await preflightExpenseBoletoReplacement(request, scheduledFor, "coala");
    assert.equal(blocked.eligible, false);
    assert.ok(blocked.blockReasons.includes("BANK_PAID_AMOUNT_NOT_ZERO"));
    assert.deepEqual(blocked.paidAmount, { present: true, type: "number", amountCents: 9900 });
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal(reads, 3);
    const after = await Promise.all([target.requestRef.get(), target.expenseRef.get(), target.debitRef.get()]);
    after.forEach((snapshot, index) => assert.deepEqual(snapshot.data(), before[index].data()));
    assert.equal((await target.requestRef.collection("events").get()).empty, true);
    assert.equal((await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).get()).exists, false);
  });
});

test("prévia não aprova consulta incerta e recusa origem, workspace, data ou ID bancário ausentes", async () => {
  const target = await alreadyCancelledFixture("readonly-unavailable");
  const request = { id: target.id, ...(await target.requestRef.get()).data() };
  let mode = "missing";
  let calls = 0;
  await withBank(async (config) => {
    assert.equal(config.method, "get"); calls++;
    if (mode === "unavailable") throw new Error("SECRET transport error");
    return ok(config, []);
  }, async () => {
    const missing = await preflightExpenseBoletoReplacement(request, scheduledFor, "coala");
    assert.equal(missing.eligible, false);
    assert.deepEqual(missing.blockReasons, ["BANK_PAYMENT_NOT_FOUND"]);
    mode = "unavailable";
    const unavailable = await preflightExpenseBoletoReplacement(request, scheduledFor, "coala");
    assert.equal(unavailable.eligible, false);
    assert.deepEqual(unavailable.blockReasons, ["BANK_LOOKUP_UNAVAILABLE"]);
    assert.equal(JSON.stringify(unavailable).includes("SECRET"), false);
    for (const patch of [{ interRequestId: null }, { sourceType: "financial_inbox" }, { workspaceId: "other" }, { status: "paid" }]) {
      await assert.rejects(preflightExpenseBoletoReplacement({ ...request, ...patch }, scheduledFor, "coala"));
    }
    await assert.rejects(preflightExpenseBoletoReplacement(request, "1900-01-01", "coala"));
    assert.equal(calls, 2);
    assert.equal((await target.requestRef.get()).get("bankCancellation"), undefined);
  });
});

test("registro local cancelado não permite nova ordem quando banco informa ativo, pago ou falha", async () => {
  for (const status of ["AGENDADO", "REALIZADO", "PAGO", "REJEITADO", "RECUSADO", "UNKNOWN", "", "network-error", "missing"]) {
    const target = await alreadyCancelledFixture(`stale-${status || "empty"}`);
    await withBank(async (config) => {
      assert.equal(config.method, "get");
      if (status === "network-error") throw new Error("fixture network interrupted");
      return ok(config, status === "missing" ? [] : [{ ...target.evidence, statusPagamento: status }]);
    }, async () => {
      await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
      assert.equal((await target.requestRef.get()).get("bankCancellation"), undefined);
      assert.equal((await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).get()).exists, false);
    });
  }
});

test("retomada do journal da ordem já cancelada repete a prova bancária sem DELETE", async () => {
  const target = await alreadyCancelledFixture("already-journal");
  await target.requestRef.update({ bankCancellation: {
    status: "pending", alreadyCancelledAtStart: true, requestedAt: new Date().toISOString(),
    requestedBy: actor.uid, bankTransactionCode: target.evidence.codigoTransacao, replacementScheduledFor: scheduledFor,
  } });
  let correct = false;
  let reads = 0;
  await withBank(async (config) => {
    assert.equal(config.method, "get");
    reads++;
    return ok(config, [{ ...target.evidence, cpfCnpjBeneficiario: correct ? target.evidence.cpfCnpjBeneficiario : "11222333000181" }]);
  }, async () => {
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal((await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).get()).exists, false);
    correct = true;
    const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    assert.equal(replacement.supersedesPaymentRequestId, target.id);
    assert.equal(reads, 2);
  });
});

test("journal de ordem já cancelada não cai no ramo legado após estado local divergente", async () => {
  const target = await alreadyCancelledFixture("already-journal-stale");
  await target.requestRef.update({ status: "scheduled", bankStatus: "AGENDADO", bankCancellation: {
    status: "pending", alreadyCancelledAtStart: true, requestedAt: new Date().toISOString(),
    requestedBy: actor.uid, bankTransactionCode: target.evidence.codigoTransacao, replacementScheduledFor: scheduledFor,
  } });
  await withBank(async (config) => {
    assert.equal(config.method, "get");
    return ok(config, [target.evidence]);
  }, async () => {
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal((await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).get()).exists, false);
    assert.equal((await target.expenseRef.get()).get("paymentRequestId"), target.id);
  });
});

test("journal failed sem marcador não habilita nova ordem nem consulta bancária enfraquecida", async () => {
  const target = await alreadyCancelledFixture("failed-journal-unmarked");
  await target.requestRef.update({ bankCancellation: {
    status: "failed", requestedAt: new Date().toISOString(), requestedBy: actor.uid,
    bankTransactionCode: target.evidence.codigoTransacao, replacementScheduledFor: scheduledFor,
  } });
  let bankCalls = 0;
  await withBank(async (config) => {
    bankCalls++;
    return ok(config, [{ ...target.evidence, cpfCnpjBeneficiario: "11222333000181" }]);
  }, async () => {
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal(bankCalls, 0);
    assert.equal((await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).get()).exists, false);
    assert.equal((await target.expenseRef.get()).get("paymentRequestId"), target.id);
    assert.equal((await target.requestRef.get()).get("bankCancellation.status"), "failed");
  });
});

test("cancelamento já observado exige identidade e valores monetários exatos, sem arredondar divergência", async () => {
  const cases = [
    { valorNominal: 101 }, { valorNominal: null }, { valorPago: 99 }, { valorPago: -1 }, { valorPago: NaN },
    { valorPago: Infinity }, { valorPago: "100.00" }, { valorPago: 100.005 }, { valorNominal: 100.005, valorPago: 100.005 },
    { cpfCnpjBeneficiario: "11222333000181" }, { cpfCnpjBeneficiario: undefined },
    { codigoTransacao: "another-bank-id" }, { codigoBarra: boletoFixture(dueDate, 10001) },
    { dataVencimentoTitulo: "2020-01-01" },
  ];
  for (const [index, divergent] of cases.entries()) {
    const target = await alreadyCancelledFixture(`divergent-${index}`);
    await withBank(async (config) => {
      assert.equal(config.method, "get");
      return ok(config, [{ ...target.evidence, ...divergent }]);
    }, async () => {
      await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
      assert.equal((await target.requestRef.get()).get("bankCancellation"), undefined);
      assert.equal((await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).get()).exists, false);
    });
  }
});

test("envio da nova versão bloqueia consulta por linha inconclusiva antes de qualquer POST bancário", async () => {
  for (const [index, invalidResponse] of [null, {}, { items: [] }, "not-array"].entries()) {
    const target = await alreadyCancelledFixture(`send-inconclusive-${index}`);
    await completeSubmissionFixture(target);
    let byLine = 0; let bankPosts = 0;
    await withBank(async (config) => {
      if (config.method === "post") { bankPosts++; throw new Error("Unexpected banking POST"); }
      assert.equal(config.method, "get");
      if (config.params.codigoTransacao) return ok(config, [{ ...target.evidence, valorPago: 100, autenticacao: "SYNTHETIC_AUTH" }]);
      assert.equal(config.params.codBarraLinhaDigitavel, target.evidence.codigoBarra);
      byLine++;
      return ok(config, invalidResponse);
    }, async () => {
      const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
      await authorizePaymentRequest(replacement.id, actor);
      await assert.rejects(submitPaymentRequest(replacement.id, actor));
      assert.equal(byLine, 1); assert.equal(bankPosts, 0);
      const current = await db.collection("bankPaymentRequests").doc(replacement.id).get();
      assert.equal(current.get("status"), "failed");
      assert.equal(current.get("interRequestId"), undefined);
      assert.equal((await target.expenseRef.get()).get("status"), "pending");
      assert.equal((await target.expenseRef.get()).get("paidAt"), undefined);
      assert.equal((await db.collection("expectedBankDebits").doc(`request_${replacement.id}`).get()).exists, false);
    });
  }
});

test("envio da nova versão recupera ordem manual já agendada para a linha sem POST bancário", async () => {
  const target = await alreadyCancelledFixture("send-recover-existing");
  await completeSubmissionFixture(target);
  let byLine = 0; let bankPosts = 0;
  await withBank(async (config) => {
    if (config.method === "post") { bankPosts++; throw new Error("Unexpected banking POST"); }
    assert.equal(config.method, "get");
    if (config.params.codigoTransacao) return ok(config, [{ ...target.evidence, valorPago: 100 }]);
    assert.equal(config.params.codBarraLinhaDigitavel, target.evidence.codigoBarra); byLine++;
    return ok(config, [{ ...target.evidence, codigoTransacao: "synthetic-manual-order", statusPagamento: "AGENDADO", valorPago: 100,
      dataPagamento: scheduledFor, aprovacoesNecessarias: 0, aprovacoesRealizadas: 0 }]);
  }, async () => {
    const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    await authorizePaymentRequest(replacement.id, actor);
    const result = await submitPaymentRequest(replacement.id, actor);
    assert.equal(result.interRequestId, "synthetic-manual-order");
    assert.equal(result.status, "scheduled");
    assert.equal(byLine, 1); assert.equal(bankPosts, 0);
    assert.equal((await target.expenseRef.get()).get("status"), "pending");
    assert.equal((await target.expenseRef.get()).get("paidAt"), undefined);
    assert.equal((await db.collection("expectedBankDebits").doc(`request_${replacement.id}`).get()).get("status"), "active");
  });
});

test("mudança de vínculo, identidade ou liquidação depois do GET bloqueia substituição", async () => {
  for (const kind of ["expense-link", "paid", "snapshot", "matched"]) {
    const target = await alreadyCancelledFixture(`after-get-${kind}`);
    await withBank(async (config) => {
      assert.equal(config.method, "get");
      if (kind === "expense-link") await target.expenseRef.update({ paymentRequestId: "another-order" });
      if (kind === "paid") await target.expenseRef.update({ status: "paid", paidAt: new Date().toISOString() });
      if (kind === "snapshot") await target.requestRef.update({ "barcodeSnapshot.beneficiaryDocument": "11222333000181" });
      if (kind === "matched") await target.debitRef.update({ status: "matched", statementTransactionId: "statement-one" });
      return ok(config, [target.evidence]);
    }, async () => {
      await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
      assert.equal((await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).get()).exists, false);
    });
  }
});

test("duas substituições de ordem já cancelada criam uma versão e repetição retorna a mesma", async () => {
  const target = await alreadyCancelledFixture("already-concurrent");
  let reads = 0;
  const gate = deferred();
  await withBank(async (config) => {
    assert.equal(config.method, "get");
    if (++reads === 2) gate.resolve();
    await gate.promise;
    return ok(config, [target.evidence]);
  }, async () => {
    const results = await Promise.allSettled([
      cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor),
      cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor),
    ]);
    assert.ok(results.some((result) => result.status === "fulfilled"));
    const versions = await db.collection("bankPaymentRequests").where("supersedesPaymentRequestId", "==", target.id).get();
    assert.equal(versions.size, 1);
    assert.equal((await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor)).id, versions.docs[0].id);
    assert.equal(reads, 2);
  });
});

test("versão sem vínculo recíproco é bloqueada em vez de adotada", async () => {
  const target = await alreadyCancelledFixture("version-collision");
  await db.collection("bankPaymentRequests").doc(`${target.id}_v2`).set({ sourceType: "expense_boleto", expenseId: "another-expense" });
  await withBank(async (config) => {
    assert.equal(config.method, "get");
    return ok(config, [target.evidence]);
  }, async () => {
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal((await target.expenseRef.get()).get("paymentRequestId"), target.id);
    assert.equal((await target.requestRef.get()).get("supersededByPaymentRequestId"), undefined);
  });
});

test("concorrência de cancelamento chama DELETE uma vez e cria uma versão", async () => {
  const target = await fixture("concurrent");
  const gate = deferred(); let deletes = 0;
  await withBank(async (config) => {
    if (config.method === "delete") { deletes++; await gate.promise; return ok(config); }
    return ok(config, [{ statusPagamento: "AGENDADO", valorNominal: 100 }]);
  }, async () => {
    const first = cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    const firstState = await Promise.race([
      first.then(() => "completed", (error) => `failed: ${error.message}`),
      (async () => { while (!deletes) await new Promise((resolve) => setTimeout(resolve, 10)); return "delete"; })(),
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 5000)),
    ]);
    if (firstState !== "delete") {
      gate.resolve();
      first.catch(() => undefined);
      assert.equal(firstState, "delete");
    }
    const second = cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    second.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 200));
    gate.resolve();
    const [firstResult, secondResult] = await Promise.allSettled([first, second]);
    assert.equal(firstResult.status, "fulfilled");
    assert.equal(secondResult.status, "rejected");
    const replacement = firstResult.value;
    assert.equal(deletes, 1);
    assert.equal((await target.requestRef.get()).get("supersededByPaymentRequestId"), replacement.id);
    assert.equal((await target.debitRef.get()).get("status"), "cancelled");
    assert.equal((await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor)).id, replacement.id);
    assert.equal(deletes, 1);
  });
});

test("DELETE aceito com persistência interrompida retoma via GET CANCELADO sem segundo DELETE", async () => {
  const target = await fixture("resume");
  let deletes = 0; let reads = 0;
  await withBank(async (config) => {
    if (config.method === "delete") {
      deletes++;
      await target.expenseRef.update({ paymentRequestId: "interrupted" });
      return ok(config);
    }
    reads++;
    return ok(config, [{ statusPagamento: "CANCELADO", valorNominal: 100, aprovacoesRealizadas: 0, aprovacoesNecessarias: 0 }]);
  }, async () => {
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    await target.expenseRef.update({ paymentRequestId: target.id });
    await refreshPaymentRequest(target.id, actor);
    const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    assert.equal(deletes, 1);
    assert.ok(reads >= 1);
    assert.equal(replacement.supersedesPaymentRequestId, target.id);
  });
});

test("aprovação recusada no Inter retoma a substituição sem repetir DELETE", async () => {
  const target = await fixture("rejected-approval", {
    status: "awaiting_bank_approval",
    bankStatus: "AGUARDANDO_APROVACAO",
    bankCancellation: {
      status: "pending",
      requestedAt: new Date().toISOString(),
      requestedBy: actor.uid,
      requestedByEmail: actor.email,
      bankTransactionCode: "inter-rejected-approval",
      replacementScheduledFor: scheduledFor,
    },
  });
  let deletes = 0;
  await withBank(async (config) => {
    if (config.method === "delete") deletes++;
    return ok(config, [{ statusPagamento: "REJEITADO", valorNominal: 100 }]);
  }, async () => {
    await refreshPaymentRequest(target.id, actor);
    const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    assert.equal(replacement.supersedesPaymentRequestId, target.id);
    assert.equal(deletes, 0);
  });
});

test("liquidação concorrente após DELETE impede substituição", async () => {
  const target = await fixture("paid");
  await withBank(async (config) => {
    if (config.method === "delete") {
      await target.requestRef.update({ status: "awaiting_statement", statementReconciliationStatus: "matched" });
      await target.debitRef.update({ status: "matched" });
    }
    return ok(config);
  }, async () => {
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal((await target.expenseRef.get()).get("paymentRequestId"), target.id);
  });
});

test("falha incerta preserva lock; GET posterior CANCELADO retoma sem segundo DELETE", async () => {
  const target = await fixture("uncertain");
  let deletes = 0; let cancelled = false;
  await withBank(async (config) => {
    if (config.method === "delete") { deletes++; throw new Error("network interrupted"); }
    return ok(config, [{ statusPagamento: cancelled ? "CANCELADO" : "AGENDADO", valorNominal: 100 }]);
  }, async () => {
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal((await target.requestRef.get()).get("bankCancellation.status"), "pending");
    await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal(deletes, 1);
    cancelled = true;
    const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    assert.equal(replacement.supersedesPaymentRequestId, target.id);
    assert.equal(deletes, 1);
  });
});

test("workspace, anexo e pagamento já conciliado impedem DELETE", async () => {
  const targets = [await fixture("workspace"), await fixture("attachment"), await fixture("matched")];
  await targets[0].expenseRef.update({ workspaceId: "other" });
  await targets[1].attachmentRef.update({ barcode: "changed" });
  await targets[2].debitRef.update({ status: "matched", matchedAt: new Date().toISOString() });
  let deletes = 0;
  await withBank(async (config) => { if (config.method === "delete") deletes++; return ok(config); }, async () => {
    for (const target of targets) await assert.rejects(cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor));
    assert.equal(deletes, 0);
  });
});

test("boleto de despesa única usa anexo base mesmo com installmentNumber 1", async () => {
  const barcode = boletoFixture(dueDate, 10000);
  const target = await fixture("singleton-installment-one", {
    installmentNumber: 1,
    barcodeSnapshot: { type: "barcode", code: barcode, dueDate, scheduledFor: dueDate, beneficiaryDocument: "11222333000181" },
  });
  const competenceMonth = dueDate.slice(0, 7);
  const sha256 = "a".repeat(64);
  await target.expenseRef.update({ competenceMonth });
  await target.attachmentRef.update({ expenseId: target.expenseId, sha256, confirmed: true, competenceMonth,
    documentReference: "fixture", storagePath: `financial/expense-boletos/coala/${target.expenseId}/single/${sha256}.pdf` });
  await target.debitRef.update({ financialInboxMessageId: null });
  const message = db.collection("financialInboxMessages").doc("reminder-cancel-singleton");
  await message.set({
    workspaceId: "coala", status: "archived", archivedBy: "system:financial-inbox-handoff", bankState: "scheduled",
    bankTransactionId: "inter-singleton-installment-one",
    paymentRequestId: target.id, paymentRequestSourceType: "expense_boleto",
    classification: { documentType: "charge", financeLikely: true, barcode, competence: competenceMonth, dueDate, amountCents: 10000 },
    resolution: { status: "archived", kind: "reminder", targetType: "expense", targetId: target.expenseId,
      installmentNumber: null, financialState: "scheduled", reasons: ["pdf_sha256"] },
  });
  let deletes = 0;
  await withBank(async (config) => {
    if (config.method === "delete") deletes++;
    return ok(config);
  }, async () => {
    const replacement = await cancelAndReplaceExpenseBoletoPaymentRequest(target.id, scheduledFor, actor);
    assert.equal(replacement.installmentNumber, 1);
    const currentMessage = await message.get();
    assert.equal(currentMessage.get("paymentRequestId"), replacement.id);
    assert.equal(currentMessage.get("status"), "awaiting_authorization");
    assert.equal(currentMessage.get("archivedAt"), null);
    assert.equal((await target.debitRef.get()).get("financialInboxMessageId"), null);
    assert.equal((await target.expenseRef.get()).get("paymentRequestId"), replacement.id);
    assert.equal(deletes, 1);
  });
});

for (const [sourceType, amountChanged] of [["expense_boleto", false], ["financial_inbox", false], ["financial_inbox", true]]) {
  const scenario = amountChanged ? "a importação seguinte concilia o débito cuja evidência foi corrigida"
    : `divergência por extrato reabre a Caixa (${sourceType})`;
  test(scenario, async (t) => {
    const { syncInterStatement } = await import("../../src/features/financial/inter-statement-sync.server.ts");
    const { interStatementTransactionDocumentId, normalizeInterStatementEntries } = await import("../../src/lib/integrations/inter/statements.server.ts");
    const direct = sourceType === "expense_boleto";
    const amount = direct ? 100 : amountChanged ? 123 : 122;
    const amountCents = amount * 100;
    const code = boletoFixture(dueDate, amountCents);
    const suffix = `statement-divergence-${sourceType}${amountChanged ? "-retried" : ""}`;
    const competenceMonth = scheduledFor.slice(0, 7);
    const target = direct ? await fixture(suffix, {
      installmentNumber: 1, bankSettlementAmount: amount + 1,
      barcodeSnapshot: { type: "barcode", code, dueDate, scheduledFor, beneficiaryDocument: "11222333000181" },
    }) : await prepareScheduledInboxFixture(suffix, amount);
    const primary = "primary" in target ? target.primary : null;
    const primaryId = primary?.id ?? null;
    const interRequestId = `inter-${suffix}`;
    if (direct) {
      const sha256 = "d".repeat(64);
      await target.expenseRef.update({ competenceMonth });
      await target.attachmentRef.update({
        expenseId: target.expenseId, sha256, confirmed: true, competenceMonth, documentReference: "divergence-fixture",
        storagePath: `financial/expense-boletos/coala/${target.expenseId}/single/${sha256}.pdf`,
      });
      await target.debitRef.update({
        sourceType, expectedDate: scheduledFor, amountCents, principalAmountCents: amountCents,
        financialInboxMessageId: null,
      });
    } else {
      // Observação monetária defasada em relação ao extrato. O preparo e o aceite gravaram a relação real.
      await target.requestRef.update({ bankSettlementAmount: amount + 1 });
    }
    const expenseBefore = (await target.expenseRef.get()).data();
    const archived = db.collection("financialInboxMessages").doc(`reminder-${suffix}`);
    await archived.set({
      workspaceId: "coala", status: "archived", archivedBy: "system:financial-inbox-handoff", bankState: "scheduled",
      bankTransactionId: interRequestId, ...(direct ? { paymentRequestId: target.id, paymentRequestSourceType: sourceType } : {}),
      classification: { documentType: "charge", financeLikely: true, barcode: code, competence: competenceMonth, dueDate, amountCents },
      resolution: { status: "archived", kind: "reminder", targetType: "expense", targetId: target.expenseId,
        installmentNumber: null, financialState: "scheduled", reasons: ["pdf_sha256"] },
    });
    const accountId = `account-demo-${suffix}`;
    await db.collection("bankAccounts").doc(accountId).set({ name: "Banco Inter", paymentMethods: [], workspaceId: "coala" });
    await readyInterLedgerIndex(accountId);
    const entry = normalizeInterStatementEntries([{
      idTransacao: `statement-${target.id}`, dataEntrada: scheduledFor, valor: amount, tipoOperacao: "DEBITO", tipoTransacao: "BOLETO",
      descricao: "PAGAMENTO BOLETO TESTE", detalhes: { codigoSolicitacao: interRequestId },
    }])[0];
    assert.ok(entry.references.includes(interRequestId));
    const transactionPrototype = await db.runTransaction(async (transaction) => Object.getPrototypeOf(transaction), { readOnly: true });
    const read = transactionPrototype.getAll;
    const deferredCheck = new Date(Date.now() + 180_000).toISOString();
    let refreshed = false;
    t.mock.method(transactionPrototype, "getAll", async function (...refs) {
      const snapshots = await read.apply(this, refs);
      if (!refreshed && snapshots.some((snapshot) => snapshot.ref.path === target.debitRef.path)) {
        refreshed = true;
        await target.requestRef.update({ nextBankStatusCheckAt: deferredCheck, updatedAt: new Date().toISOString(),
          ...(amountChanged ? { bankSettlementAmount: amount } : {}) });
      }
      return snapshots;
    });
    const priorAccount = process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
    process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = accountId;
    try {
      await syncInterStatement(async () => [entry]);
    } finally {
      if (priorAccount == null) delete process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
      else process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = priorAccount;
    }
    assert.equal(refreshed, true);
    const debit = await target.debitRef.get();
    const request = await target.requestRef.get();
    const reminder = await archived.get();
    const statementId = interStatementTransactionDocumentId(accountId, entry.externalId);
    assert.equal(debit.get("status"), amountChanged ? "active" : "review");
    assert.equal(debit.get("financialInboxMessageId"), primaryId);
    assert.equal(debit.get("reconciliationLeaseId"), null);
    assert.equal(request.get("status"), "scheduled");
    assert.equal(request.get("statementReconciliationStatus"), amountChanged ? "expected" : "divergent");
    assert.equal(request.get("paidAt"), undefined);
    assert.equal(request.get("nextBankStatusCheckAt"), deferredCheck);
    assert.equal(request.get("bankSettlementAmount"), amountChanged ? amount : amount + 1);
    assert.equal(reminder.get("status"), amountChanged ? "archived" : "divergent");
    if (!amountChanged) assert.equal(reminder.get("archivedAt"), null);
    if (primary) assert.equal((await primary.get()).get("status"), amountChanged ? "archived" : "divergent");
    assert.equal((await db.collection("bankStatementEvents").doc(statementId).get()).get("reconciliationMode"),
      amountChanged ? "expected_bank_debit_retry" : "expected_bank_debit_review");
    assert.deepEqual((await target.expenseRef.get()).data(), expenseBefore);
    assert.equal((await db.collection("transactions").doc(statementId).get()).get("paymentRequestId"), undefined);
    if (amountChanged) {
      await waitForScheduledStatementRetry(accountId);
      process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = accountId;
      try {
        await syncInterStatement(async () => [entry]);
      } finally {
        if (priorAccount == null) delete process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
        else process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = priorAccount;
      }
      const reconciled = await target.requestRef.get();
      assert.equal(reconciled.get("statementReconciliationStatus"), "matched");
      assert.equal(reconciled.get("statementTransactionId"), statementId);
      assert.equal((await target.debitRef.get()).get("status"), "matched");
      assert.equal((await target.expenseRef.get()).get("status"), "paid");
      assert.equal((await db.collection("transactions").doc(statementId).get()).get("paymentRequestId"), target.id);
      assert.equal((await primary.get()).get("resolution.financialState"), "reconciled");
      assert.equal((await archived.get()).get("resolution.financialState"), "reconciled");
    }
  });
}

for (const stage of ["during-read", "before-commit"]) {
  test(`refresh que muda pedido e débito impede baixa com evidência defasada (${stage})`, async (t) => {
    const { syncInterStatement } = await import("../../src/features/financial/inter-statement-sync.server.ts");
    const { interStatementTransactionDocumentId, normalizeInterStatementEntries } = await import("../../src/lib/integrations/inter/statements.server.ts");
    const amount = stage === "during-read" ? 129 : 130;
    const previousDueDate = new Date(Date.parse(`${scheduledFor}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const target = await prepareScheduledInboxFixture(`race-${stage}`, amount, previousDueDate);
    async function refreshObservedAmount(value) {
      await withBank(async (config) => {
        assert.equal(config.method, "get");
        return ok(config, [{ statusPagamento: "PAGO", valorNominal: amount, valorPago: value, dataPagamento: scheduledFor }]);
      }, () => refreshPaymentRequest(target.id, actor));
      assert.equal((await target.requestRef.get()).get("bankSettlementAmount"), value);
      assert.equal((await target.debitRef.get()).get("amountCents"), value * 100);
    }
    await refreshObservedAmount(amount);
    const expenseBefore = (await target.expenseRef.get()).data();
    const account = `account-expected-race-${stage}`;
    const entry = normalizeInterStatementEntries([{
      idTransacao: `statement-${target.id}`, dataEntrada: scheduledFor, valor: amount, tipoOperacao: "DEBITO", tipoTransacao: "BOLETO",
      descricao: "PAGAMENTO BOLETO TESTE", detalhes: { codigoSolicitacao: target.interRequestId },
    }])[0];
    await db.collection("bankAccounts").doc(account).set({ name: "Inter de teste", paymentMethods: [], workspaceId: "coala" });
    await readyInterLedgerIndex(account);
    const statementId = interStatementTransactionDocumentId(account, entry.externalId);
    let injected = false;
    if (stage === "during-read") {
      const prototype = await db.runTransaction(async (transaction) => Object.getPrototypeOf(transaction), { readOnly: true });
      const read = prototype.getAll;
      t.mock.method(prototype, "getAll", async function (...refs) {
        if (injected || !refs.some((ref) => ref.path === target.debitRef.path)) return read.apply(this, refs);
        const [initial] = await read.call(this, target.requestRef);
        assert.equal(initial.get("bankSettlementAmount"), amount);
        injected = true;
        await refreshObservedAmount(amount + 1);
        const snapshots = await read.apply(this, refs);
        const debit = snapshots.find((snapshot) => snapshot.ref.path === target.debitRef.path);
        assert.equal(debit.get("amountCents"), amount * 100);
        return snapshots;
      });
    } else {
      const prototype = Object.getPrototypeOf(db.batch());
      const commit = prototype.commit;
      t.mock.method(prototype, "commit", async function (...args) {
        if (!injected) {
          injected = true;
          await refreshObservedAmount(amount + 1);
        }
        return commit.apply(this, args);
      });
    }
    const priorAccount = process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
    process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = account;
    try {
      await syncInterStatement(async () => [entry]);
      assert.equal(injected, true);
      const request = await target.requestRef.get();
      const debit = await target.debitRef.get();
      assert.equal(request.get("status"), "awaiting_statement");
      assert.equal(request.get("statementReconciliationStatus"), "expected");
      assert.equal(request.get("bankSettlementAmount"), amount + 1);
      assert.equal(debit.get("amountCents"), (amount + 1) * 100);
      assert.equal(debit.get("status"), "awaiting_statement");
      assert.equal(debit.get("reconciliationLeaseId"), null);
      assert.deepEqual((await target.expenseRef.get()).data(), expenseBefore);
      assert.equal((await target.primary.get()).get("resolution.financialState"), "scheduled");
      assert.equal((await db.collection("transactions").doc(statementId).get()).get("paymentRequestId"), undefined);
      assert.equal((await db.collection("bankStatementEvents").doc(statementId).get()).get("reconciliationMode"), "expected_bank_debit_retry");
      await refreshObservedAmount(amount);
      if (stage === "before-commit") {
        const ledgerRef = db.collection("transactions").doc(statementId);
        const eventRef = db.collection("bankStatementEvents").doc(statementId);
        for (const record of [ledgerRef, eventRef]) {
          await record.update({ workspaceId: "other" });
          await waitForScheduledStatementRetry(account);
          assert.equal((await syncInterStatement(async () => [entry])).autoMatched, 0);
          assert.equal((await target.requestRef.get()).get("statementReconciliationStatus"), "expected");
          assert.equal((await ledgerRef.get()).get("paymentRequestId"), undefined);
          await record.update({ workspaceId: "coala" });
        }
      }
      await waitForScheduledStatementRetry(account);
      assert.equal((await syncInterStatement(async () => [entry])).autoMatched, 1);
      assert.equal((await target.requestRef.get()).get("status"), "paid");
      assert.equal((await target.debitRef.get()).get("status"), "matched");
      assert.equal((await target.expenseRef.get()).get("status"), "paid");
      assert.equal((await target.primary.get()).get("resolution.financialState"), "reconciled");
    } finally {
      if (priorAccount == null) delete process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
      else process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = priorAccount;
    }
  });
}

async function waitForScheduledStatementRetry(accountId) {
  const { interStatementStateId } = await import("../../src/features/financial/inter-statement-run.server.ts");
  const state = db.collection("integrationState").doc(interStatementStateId(accountId));
  if (typeof (await state.get()).get("nextRetryAt") === "number") {
    // Avança a data do retry no emulador, sem esperar minutos no teste.
    await state.update({ nextRetryAt: Date.now() - 1 });
  }
}

async function withStatementAccount(accountId, run) {
  await db.collection("bankAccounts").doc(accountId).set({ name: "Inter de teste", paymentMethods: [], workspaceId: "coala" });
  await readyInterLedgerIndex(accountId);
  const priorAccount = process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
  process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = accountId;
  try { return await run(); } finally {
    if (priorAccount == null) delete process.env.INTER_STATEMENT_BANK_ACCOUNT_ID;
    else process.env.INTER_STATEMENT_BANK_ACCOUNT_ID = priorAccount;
  }
}

test("a baixa automática exige centavos exatos e preserva juros e multa confirmados", async () => {
  const { syncInterStatement } = await import("../../src/features/financial/inter-statement-sync.server.ts");
  const { interStatementTransactionDocumentId, normalizeInterStatementEntries } = await import("../../src/lib/integrations/inter/statements.server.ts");
  const account = "account-statement-exact-cents";
  const overdue = new Date(Date.parse(`${scheduledFor}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const cases = [
    { name: "principal-plus", expenseCents: 12800, principalCents: 12801, cashCents: 12800 },
    { name: "principal-minus", expenseCents: 13100, principalCents: 13099, cashCents: 13099 },
    { name: "cash-minus", expenseCents: 13200, principalCents: 13200, cashCents: 13199 },
    { name: "cash-plus", expenseCents: 13300, principalCents: 13300, cashCents: 13301 },
    { name: "late-charges", expenseCents: 13500, principalCents: 13500, cashCents: 13503, validCharges: true },
  ];
  await db.collection("accounts").doc("fixture-default-late-charges").set({
    name: "Juros e multas", active: true, isGroup: false, is_dre_account: true,
  });
  await withStatementAccount(account, async () => {
    for (const item of cases) {
      const principal = item.principalCents / 100;
      const direct = item.expenseCents !== item.principalCents;
      const target = direct ? await fixture(`statement-${item.name}`, {
        amount: principal,
        barcodeSnapshot: { type: "barcode", code: boletoFixture(overdue, item.principalCents),
          dueDate: overdue, scheduledFor, beneficiaryDocument: "11222333000181" },
      }) : await prepareScheduledInboxFixture(`statement-${item.name}`, principal, overdue);
      if (direct) {
        await target.expenseRef.update({ totalValue: item.expenseCents / 100 });
        await target.debitRef.update({ status: "active", expectedDate: scheduledFor, sourceType: "expense_boleto",
          financialInboxMessageId: null, principalAmountCents: item.principalCents, amountCents: item.principalCents });
      }
      if (item.validCharges) await withBank(async (config) => ok(config, [{
        statusPagamento: "PAGO", valorNominal: principal, valorPago: item.cashCents / 100, dataPagamento: scheduledFor,
      }]), () => refreshPaymentRequest(target.id, actor));
      const expenseBefore = (await target.expenseRef.get()).data();
      const [entry] = normalizeInterStatementEntries([{
        idTransacao: `statement-${target.id}`, dataEntrada: scheduledFor, valor: item.cashCents / 100, tipoOperacao: "DEBITO", tipoTransacao: "BOLETO",
        descricao: "PAGAMENTO BOLETO TESTE", detalhes: {
          codigoSolicitacao: target.interRequestId ?? `inter-statement-${item.name}`,
          ...(item.validCharges ? { juros: 0.01, multa: 0.02 } : {}),
        },
      }]);
      const id = interStatementTransactionDocumentId(account, entry.externalId);
      await waitForScheduledStatementRetry(account);
      const importResult = await syncInterStatement(async () => [entry]);
      const [expense, request, debit, ledger] = await Promise.all([
        target.expenseRef.get(), target.requestRef.get(), target.debitRef.get(), db.collection("transactions").doc(id).get(),
      ]);
      if (!item.validCharges) {
        assert.equal(importResult.autoMatched, 0, item.name);
        assert.equal(request.get("paidAt"), undefined, item.name);
        assert.notEqual(request.get("statementReconciliationStatus"), "matched", item.name);
        assert.notEqual(debit.get("status"), "matched", item.name);
        assert.equal(ledger.get("paymentRequestId"), undefined, item.name);
        assert.deepEqual(expense.data(), expenseBefore, item.name);
        if (target.primary) assert.notEqual((await target.primary.get()).get("resolution.financialState"), "reconciled", item.name);
      } else {
        assert.equal(importResult.autoMatched, 1);
        assert.equal(request.get("status"), "paid");
        assert.equal(debit.get("status"), "matched");
        assert.equal(debit.get("amountCents"), item.cashCents);
        assert.equal(ledger.get("amount"), item.cashCents / 100);
        assert.equal(ledger.get("paymentRequestId"), target.id);
        assert.equal(expense.get("status"), "paid");
        assert.equal((await target.primary.get()).get("resolution.financialState"), "reconciled");
        const charges = await db.collection("expenses").doc(expense.get("bankChargesExpenseId")).get();
        assert.equal(charges.get("totalValue"), 0.03);
      }
    }
  });
});

test("baixa de débito legado grava o principal comprovado e concilia as duas mensagens", async () => {
  const { FieldValue } = await import("firebase-admin/firestore");
  const { syncInterStatement } = await import("../../src/features/financial/inter-statement-sync.server.ts");
  const { interStatementTransactionDocumentId, normalizeInterStatementEntries } = await import("../../src/lib/integrations/inter/statements.server.ts");
  const account = "account-legacy-statement-principal";
  await withStatementAccount(account, async () => {
    for (const differenceCents of [0, 1]) {
      const principal = differenceCents ? 140 : 139;
      const principalCents = principal * 100;
      const amountCents = principalCents + differenceCents;
      const target = await prepareScheduledInboxFixture(`legacy-statement-principal-${differenceCents}`, principal);
      await target.debitRef.update({ principalAmountCents: FieldValue.delete(), amountCents });
      assert.equal((await target.debitRef.get()).get("principalAmountCents"), undefined);
      const reminder = db.collection("financialInboxMessages").doc(`reminder-legacy-principal-${differenceCents}`);
      await reminder.set({
        workspaceId: "coala", status: "identified", bankState: "scheduled",
        classification: { documentType: "charge", financeLikely: true },
        resolution: { status: "identified", kind: "reminder", targetType: "expense", targetId: target.expenseId,
          installmentNumber: null, financialState: "scheduled", reasons: [] },
      });
      const [entry] = normalizeInterStatementEntries([{
        idTransacao: `statement-${target.id}`, dataEntrada: scheduledFor, valor: amountCents / 100, tipoOperacao: "DEBITO", tipoTransacao: "BOLETO",
        descricao: "PAGAMENTO BOLETO LEGADO TESTE", detalhes: { codigoSolicitacao: target.interRequestId },
      }]);
      const statementId = interStatementTransactionDocumentId(account, entry.externalId);
      const result = await syncInterStatement(async () => [entry]);
      const [debit, expense, request, primary, secondary, ledger] = await Promise.all([
        target.debitRef.get(), target.expenseRef.get(), target.requestRef.get(), target.primary.get(),
        reminder.get(), db.collection("transactions").doc(statementId).get(),
      ]);
      assert.equal(debit.get("amountCents"), amountCents);
      assert.equal(expense.get("totalValue"), principal);
      assert.equal(request.get("amount"), principal);
      if (differenceCents) {
        assert.equal(result.autoMatched, 0);
        assert.equal(debit.get("principalAmountCents"), undefined);
        assert.equal(debit.get("status"), "review");
        assert.equal(request.get("status"), "scheduled");
        assert.equal(expense.get("status"), "pending");
        assert.equal(ledger.get("paymentRequestId"), undefined);
        assert.equal(primary.get("resolution.financialState"), "scheduled");
        assert.equal(secondary.get("status"), "identified");
        continue;
      }
      assert.equal(result.autoMatched, 1);
      assert.equal(debit.get("principalAmountCents"), principalCents);
      assert.equal(debit.get("status"), "matched");
      assert.equal(debit.get("statementTransactionId"), statementId);
      assert.equal(request.get("status"), "paid");
      assert.equal(request.get("statementReconciliationStatus"), "matched");
      assert.equal(request.get("statementTransactionId"), statementId);
      assert.equal(expense.get("status"), "paid");
      assert.equal(expense.get("linkedBankTransactionId"), statementId);
      assert.equal(ledger.get("amount"), principal);
      assert.equal(ledger.get("paymentRequestId"), target.id);
      assert.equal(ledger.get("expenseId"), target.expenseId);
      assert.equal(ledger.get("linkedExpenseId"), target.expenseId);
      for (const message of [primary, secondary]) {
        assert.equal(message.get("status"), "archived");
        assert.equal(message.get("resolution.financialState"), "reconciled");
        assert.equal(message.get("statementTransactionId"), statementId);
      }
    }
  });
});

test("lease bloqueia retry concorrente após precondição e permite conciliar na próxima tentativa", async (t) => {
  const { syncInterStatement } = await import("../../src/features/financial/inter-statement-sync.server.ts");
  const { interStatementTransactionDocumentId, normalizeInterStatementEntries } = await import("../../src/lib/integrations/inter/statements.server.ts");
  const amount = 137;
  const target = await prepareScheduledInboxFixture("statement-retry-concurrent", amount);
  const account = "account-statement-retry-concurrent";
  const [entry] = normalizeInterStatementEntries([{
    idTransacao: `statement-${target.id}`, dataEntrada: scheduledFor, valor: amount, tipoOperacao: "DEBITO", tipoTransacao: "BOLETO",
    descricao: "PAGAMENTO BOLETO TESTE", detalhes: { codigoSolicitacao: target.interRequestId },
  }]);
  const id = interStatementTransactionDocumentId(account, entry.externalId);
  const eventRef = db.collection("bankStatementEvents").doc(id);
  const ledgerRef = db.collection("transactions").doc(id);
  await withStatementAccount(account, async () => {
    await target.primary.update({ documentAnalysisOperation: { id: "fixture-brief-analysis", startedAt: new Date().toISOString() } });
    assert.equal((await syncInterStatement(async () => [entry])).autoMatched, 0);
    assert.equal((await eventRef.get()).get("reconciliationMode"), "expected_bank_debit_retry");
    await target.primary.update({ documentAnalysisOperation: null });
    await waitForScheduledStatementRetry(account);

    let firstCommit = true;
    let preconditionError;
    let runConcurrentImport = false;
    let concurrentImport;
    let stateBeforeConcurrentImport;
    const prototype = Object.getPrototypeOf(db.batch());
    const commit = prototype.commit;
    t.mock.method(prototype, "commit", async function (...args) {
      if (!firstCommit) return commit.apply(this, args);
      firstCommit = false;
      await target.requestRef.update({ nextBankStatusCheckAt: new Date(Date.now() + 180000).toISOString() });
      try {
        return await commit.apply(this, args);
      } catch (error) {
        preconditionError = error;
        runConcurrentImport = true;
        throw error;
      }
    });
    const runTransaction = db.runTransaction;
    t.mock.method(db, "runTransaction", async function (...args) {
      const result = await runTransaction.apply(this, args);
      if (runConcurrentImport) {
        runConcurrentImport = false;
        stateBeforeConcurrentImport = {
          leaseId: (await target.debitRef.get()).get("reconciliationLeaseId"),
          paymentRequestId: (await ledgerRef.get()).get("paymentRequestId"),
        };
        concurrentImport = await syncInterStatement(async () => [entry]).catch((error) => error);
      }
      return result;
    });
    assert.equal((await syncInterStatement(async () => [entry])).autoMatched, 0);
    assert.match(preconditionError?.message ?? "", /precondition|version|update.time|timestamp/i);
    assert.deepEqual(stateBeforeConcurrentImport, { leaseId: null, paymentRequestId: undefined });
    assert.equal(concurrentImport?.status, "idle");
    assert.equal((await ledgerRef.get()).get("paymentRequestId"), undefined);
    assert.notEqual((await target.debitRef.get()).get("status"), "matched");
    await waitForScheduledStatementRetry(account);
    assert.equal((await syncInterStatement(async () => [entry])).autoMatched, 1);
    assert.equal((await eventRef.get()).get("reconciliationMode"), "expected_bank_debit");
    assert.equal((await eventRef.get()).get("reconciliationError"), undefined);
    assert.equal((await eventRef.get()).get("linkedExpenseId"), target.expenseId);
    assert.equal((await ledgerRef.get()).get("paymentRequestId"), target.id);
    assert.equal((await target.requestRef.get()).get("statementReconciliationStatus"), "matched");
    assert.equal((await target.debitRef.get()).get("status"), "matched");
  });
});

test("rejeição aguarda a primária e preserva a origem da provisão ao reabrir o lembrete", async () => {
  const target = await prepareScheduledInboxFixture("inbox-state-transition", 124);
  const inbox = db.collection("financialInboxMessages");
  const reminder = inbox.doc("reminder-financial-inbox-state-transition");
  const provisionId = "fixture-provision-reconciliation-origin";
  const resolution = { status: "archived", kind: "reminder", targetType: "expense", targetId: target.expenseId,
    installmentNumber: null, financialState: "scheduled", reasons: [] };
  await Promise.all([
    target.expenseRef.update({ provisionType: "actual", reconciledProvisionId: provisionId, provisionReconciliationStatus: "reconciled" }),
    target.primary.update({ linkedProvisionId: provisionId }),
    reminder.set({ linkedProvisionId: provisionId, workspaceId: "coala", status: "archived", bankState: "scheduled",
      linkedExpenseId: target.expenseId, linkedExpenseInstallmentNumber: null,
      existingExpenseSuggestion: { installmentNumber: 2 }, archivedBy: "system:financial-inbox-handoff", resolution }),
    inbox.doc("inbox-unrelated-installment").set({ workspaceId: "coala", status: "archived", bankState: "scheduled",
      resolution: { ...resolution, installmentNumber: 2 } }),
  ]);
  await target.primary.update({ documentAnalysisOperation: { id: "analysis-lock-fixture", startedAt: new Date().toISOString() } });
  const queue = db.collection("financialSystemState").doc(`expense-boleto-inbox-projection_${target.id}`);
  await withBank(async (config) => ok(config, [{ statusPagamento: "REJEITADO", valorNominal: 124 }]), async () => {
    await refreshPaymentRequest(target.id, actor);
  });
  const current = await target.requestRef.get();
  assert.equal(current.get("status"), "rejected");
  assert.equal((await target.primary.get()).get("status"), "payment_failed");
  assert.equal((await target.expenseRef.get()).get("paymentRequestId"), undefined);
  const pending = await queue.get();
  assert.equal(pending.exists, true);
  assert.equal(pending.get("cursor"), null);
  assert.equal((await reminder.get()).get("status"), "archived");
  const availableAt = new Date(pending.get("expenseBoletoInboxProjectionAvailableAt"));
  assert.ok(availableAt.getTime() > Date.now());
  await target.primary.update({ documentAnalysisOperation: null });
  const { resumeExpenseBoletoInboxProjections } = await import("../../src/features/financial/inbox/expense-boleto-projection.server.ts");
  const retried = await resumeExpenseBoletoInboxProjections({ now: new Date(availableAt.getTime() + 1), dryRun: false });
  assert.equal(retried.projected, 1);
  assert.equal((await queue.get()).exists, false);
  const reopened = await reminder.get();
  assert.equal(reopened.get("paymentRequestId"), target.id);
  assert.equal(reopened.get("status"), "payment_failed");
  assert.equal(reopened.get("archivedAt"), null);
  assert.equal(reopened.get("resolution.targetId"), target.expenseId);
  assert.equal(reopened.get("resolution.installmentNumber"), null);
  assert.equal(reopened.get("linkedProvisionId"), provisionId);
  assert.equal((await inbox.doc("inbox-unrelated-installment").get()).get("status"), "archived");
  assert.equal((await reminder.collection("events").get()).size, 1);
});
