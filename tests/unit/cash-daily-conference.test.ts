import assert from "node:assert/strict";
import test from "node:test";
import { buildCashClosureFromPdv } from "../../src/features/financial/cash-closures/build-cash-closure";
import { mergeBuiltClosureForPersistence } from "../../src/features/financial/cash-closures/persistence";
import { buildCashConferenceDiagnostic, importedSourceReference } from "../../src/features/financial/cash-closures/daily-conference";
import { applyNativeConference, nativeConferenceLines } from "../../src/features/financial/cash-closures/native-conference";

const date = "2026-11-28", now = "2026-12-12T23:00:00Z";
const native = (extra = {}) => ({ codigo: 901, codloja: 101, codusuario: 42, terminal_id: "TERM-A", dt_inicial: `${date}T15:00:00`, dt_final: `${date}T22:00:00`,
  itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 132, valorinformado: 120, diferenca: -12 }], ...extra });
const coupon = (id: number, amount: number, extra = {}) => ({ codcupom: id, usuariorecebimento_id: 42, terminal_id: "TERM-A", dtrecebimento: `${date}T16:00:00`, valortotal: amount,
  formaPgtos: [{ nome: "DINHEIRO", valortotal: amount }], ...extra });
const fund = { id: "supply-1", identitySource: "provider" as const, kind: "supply" as const, amountCents: 4000, date, occurredAt: `${date}T15:00:00`, operatorId: "42", terminalId: "TERM-A", paymentMethodId: "0", paymentMethodName: null, isCash: true, cancelled: false };
const context = { workspaceId: "test", kioskId: "unit", kioskName: "Teste", pdvFilialId: "101", date, cashMovements: [fund], nativeConferences: [native()] };
function persisted(raw: unknown, ctx = context) {
  const built = buildCashClosureFromPdv(raw, ctx);
  const data = mergeBuiltClosureForPersistence({ built, now });
  data.closure.importSnapshot = built.importSnapshot;
  return { built, ...data };
}

test("legacy 94 import stays divergent while the separate 95-coupon candidate matches", () => {
  const old = Array.from({ length: 94 }, (_, index) => coupon(index + 1, 0));
  old[0] = coupon(1, 80, { formaPgtos: [{ nome: "DINHEIRO", valortotal: 100 }, { nome: "TROCO", valortotal: 20 }] });
  const data = persisted(old);
  delete data.closure.importSnapshot;
  for (const line of data.lines) delete line.importEvidence;
  const rawSource = nativeConferenceLines([native()], data.closure, data.lines, "42", now)!;
  data.lines = data.lines.map(line => applyNativeConference({ ...line, countedCents: 8100, countedBy: "human", countedAt: now }, rawSource.get(line.channel)!, now));
  assert.equal(data.lines[0].expectedCents, 13200); // already native; not imported coupon money
  const current = buildCashClosureFromPdv([...old, coupon(95, 12)], context);
  const diagnostic = buildCashConferenceDiagnostic({ closure: data.closure, lines: data.lines, officialRaw: [native()], candidate: current, observedAt: now });
  assert.equal(data.closure.source.couponCount, 94); assert.equal(current.importSnapshot!.counts.coupons, 95);
  assert.equal(diagnostic.state, "diverge"); assert.equal(diagnostic.importedKind, "legacy-aggregates");
  assert.equal(diagnostic.imported[0].imported!.expectedCents, 12000); assert.equal(diagnostic.imported[0].differenceCents, -1200);
  assert.equal(diagnostic.candidate!.comparisons[0].state, "confere"); assert.equal(diagnostic.candidate!.comparisons[0].imported!.expectedCents, 13200);
  assert.equal(diagnostic.originalSyncedAt, data.closure.syncedAt); assert.equal(diagnostic.importId, null);
  const binding = importedSourceReference(data.closure, data.lines).binding;
  data.lines[0].countedCents = 9900; data.lines[0].nativeConference!.expectedCents = 77700;
  assert.equal(importedSourceReference(data.closure, data.lines).binding, binding);
});

test("cross-midnight evidence uses both collected dates without adding yesterday sales to today's bucket", () => {
  const prior = "2026-11-27";
  const official = native({ dt_inicial: `${prior}T23:00:00`, dt_final: `${date}T01:00:00`, itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 52, valorinformado: 52, diferenca: 0 }] });
  const data = persisted([coupon(1, 5, { dtrecebimento: `${prior}T23:30:00` }), coupon(2, 7, { dtrecebimento: `${date}T00:30:00` })],
    { ...context, nativeConferences: [official], collectedDates: [prior, date], cashMovements: [{ ...fund, date: prior, occurredAt: `${prior}T23:00:00` }] });
  assert.equal(data.built.pdvSales!.amountCents, 700); assert.equal(data.built.expectedTotalCents, 700);
  assert.equal(data.built.source.couponCount, 1); assert.equal(data.built.importSnapshot!.counts.coupons, 2);
  const result = buildCashConferenceDiagnostic({ closure: data.closure, lines: data.lines, officialRaw: [official], observedAt: now });
  assert.equal(result.imported[0].state, "confere"); assert.equal(result.imported[0].imported!.expectedCents, 5200);
});

test("a shared boundary cannot attribute one coupon or movement to two shifts", () => {
  const first = native({ dt_final: `${date}T18:00:00` }), second = native({ codigo: 902, dt_inicial: `${date}T18:00:00` });
  const data = persisted([coupon(1, 10, { dtrecebimento: `${date}T18:00:00` })], { ...context, nativeConferences: [first, second], cashMovements: [{ ...fund, occurredAt: `${date}T18:00:00` }] });
  assert.equal(data.built.expectedTotalCents, 5000);
  assert.equal(data.built.importSnapshot!.windows.reduce((sum, entry) => sum + (entry.amounts.expectedCents ?? 0), 0), 0);
  assert.ok(data.built.importSnapshot!.windows.every(entry => !entry.complete && entry.limitations.includes("SHARED_WINDOW_BOUNDARY")));
});

test("missing terminal or absent operator coupons never certifies an official zero", () => {
  const zero = native({ itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 0, valorinformado: 0, diferenca: 0 }] });
  const build = (raw: unknown) => persisted(raw, { ...context, cashMovements: [], nativeConferences: [zero] });
  const known = build([coupon(1, 0)]);
  assert.equal(buildCashConferenceDiagnostic({ ...known, officialRaw: [zero], observedAt: now }).state, "confere");
  const missing = build([coupon(1, 0, { terminal_id: null })]);
  assert.equal(buildCashConferenceDiagnostic({ ...missing, officialRaw: [zero], observedAt: now }).state, "evidencia_insuficiente");
  const absent = build([]);
  const result = buildCashConferenceDiagnostic({ ...absent, officialRaw: [zero], observedAt: now });
  assert.equal(result.state, "evidencia_insuficiente"); assert.equal(result.official[0].window.operatorId, "42");
  assert.equal(buildCashConferenceDiagnostic({ ...known, officialRaw: [], observedAt: now }).state, "fonte_ausente");
});

test("cancellations, duplicates, movement identity and source hashes follow the same build rules", () => {
  const partial = coupon(1, 5, { iscancelado: true, itens: [{ iscancelado: true }, { iscancelado: false }] });
  const cancelled = coupon(2, 100, { iscancelado: true, itens: [{ iscancelado: false }] });
  const official = native({ itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 45, valorinformado: 45, diferenca: 0 }] });
  const data = persisted([cancelled, partial, partial], { ...context, nativeConferences: [official], cashMovements: [fund, { ...fund }] });
  assert.equal(data.built.expectedTotalCents, 4500); assert.equal(data.built.source.validCouponCount, 1);
  assert.equal(data.built.importSnapshot!.counts.movements, 1);
  assert.equal(buildCashConferenceDiagnostic({ ...data, officialRaw: [official], observedAt: now }).state, "confere");
  const reordered = buildCashClosureFromPdv([partial, cancelled], { ...context, nativeConferences: [official], cashMovements: [fund] });
  assert.equal(data.built.importSnapshot!.fingerprint, reordered.importSnapshot!.fingerprint);
  const changedOfficial = buildCashClosureFromPdv([partial, cancelled], { ...context, nativeConferences: [native()], cashMovements: [fund] });
  assert.equal(changedOfficial.importSnapshot!.fingerprint, reordered.importSnapshot!.fingerprint);
  assert.throws(() => persisted([partial, { ...partial, valortotal: 6 }]), /repetidos/);
});
