import assert from "node:assert/strict";
import test from "node:test";
import { buildCashClosureFromPdv } from "../../src/features/financial/cash-closures/build-cash-closure";
import { applyNativeConference, missingNativeConference, newNativeConferenceLine, nativeConferenceHash, nativeConferenceLines } from "../../src/features/financial/cash-closures/native-conference";
import { mergeBuiltClosureForPersistence, normalizeCashClosureWithLines, recalculateCountedLine } from "../../src/features/financial/cash-closures/persistence";
import { cashSupplyMovementFingerprint } from "../../src/features/financial/cash-closures/supply-classification";
import { summarizeCashClosureLines } from "../../src/features/financial/cash-closures/line-summary";

const date = "2026-11-28", now = "2026-12-12T20:00:00.000Z";
function initial() {
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 42, dtrecebimento: `${date}T16:00:00`, valortotal: 281,
    formaPgtos: [{ nome: "DINHEIRO", valortotal: 100 }, { nome: "TROCO", valortotal: 20 }, { nome: "CARTAO DEBITO", valortotal: 201 }] }], {
    workspaceId: "test", kioskId: "test-unit", kioskName: "Unidade teste", pdvFilialId: "101", date,
    cashMovements: [{ id: "supply-1", kind: "supply", amountCents: 4000, date, occurredAt: `${date}T15:46:45`, operatorId: "42", terminalId: "TERM-A", paymentMethodId: "0", paymentMethodName: null, isCash: false, cancelled: false }],
  });
  return { built, ...mergeBuiltClosureForPersistence({ built, existingClosure: null, now }) };
}
function conference(extra = {}) {
  return { codigo: 901, codloja: 101, codusuario: 42, terminal_id: "TERM-A", dt_inicial: `${date}T15:46:45`, dt_final: `${date}T21:56:57`,
    itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorinformado: 120, valorpdv: 132, diferenca: -12 },
      { codformapgto: 2, descricaoformapgto: "CARTAO DEBITO", valorinformado: 0, valorpdv: 201, diferenca: -201 }], ...extra };
}

test("native totals retain their original basis, zero and actual Finance count", () => {
  const initialData = initial();
  const raw = conference();
  const sources = nativeConferenceLines([raw, raw], initialData.closure, initialData.lines, "42", now)!;
  assert.equal(sources.get("cash")!.expectedCents, 13200);
  assert.equal(sources.get("cash")!.entries.length, 1);
  const cash = initialData.lines.find(line => line.channel === "cash")!;
  const manual = recalculateCountedLine(cash, 8100, "Malote conferido", "human-user", "2026-12-12T19:24:00Z");
  const next = applyNativeConference(manual, sources.get("cash")!, now);
  assert.equal(next.expectedCents, 13200);
  assert.equal(next.reportedCents, 12000);
  assert.equal(next.countedCents, 8100);
  assert.equal(next.countedBy, "human-user");
  assert.equal(next.countedAt, manual.countedAt);
  assert.equal(next.note, manual.note);
  const movement = next.metadata.cashMovements![0];
  next.metadata.supplyClassifications = [{ movementId: movement.id, movementFingerprint: cashSupplyMovementFingerprint(movement), kind: "cash_fund", classifiedAt: now, classifiedBy: "human-user", classifiedByName: "Teste" }];
  const normalized = normalizeCashClosureWithLines(initialData.closure, [next]).lines[0];
  assert.equal(normalized.expectedCents, 13200);
  assert.equal(normalized.reportedCents, 12000);
  assert.equal(normalized.differenceCents, -1100);
  assert.equal(normalized.conferenceDifferenceCents, 100);
  assert.equal(summarizeCashClosureLines([normalized]).expected, 13200);
  assert.equal(summarizeCashClosureLines([normalized]).financeExpected, 9200);
  const card = applyNativeConference(initialData.lines.find(line => line.channel === "debit_card")!, sources.get("debit_card")!, now);
  const read = normalizeCashClosureWithLines(initialData.closure, [card]);
  assert.equal(read.lines[0].reportedCents, 0);
  assert.equal(read.lines[0].countedCents, null);
  assert.equal(read.lines[0].countedBy, null);
  assert.equal(read.closure.reportedTotalCents, 0);
  assert.equal(read.closure.countedTotalCents, 0);
  const again = mergeBuiltClosureForPersistence({ built: initialData.built, existingClosure: read.closure, existingLines: [card, next], now });
  assert.equal(again.lines.find(line => line.channel === "cash")!.expectedCents, 13200);
  assert.equal(again.lines.find(line => line.channel === "debit_card")!.reportedCents, 0);
  assert.equal(again.lines.find(line => line.channel === "debit_card")!.countedCents, null);
  const withoutCoupons = mergeBuiltClosureForPersistence({ built: { ...initialData.built, lines: [], expectedTotalCents: 0 }, existingClosure: read.closure, existingLines: [card, next], now });
  assert.equal(withoutCoupons.lines.find(line => line.channel === "cash")!.expectedCents, 13200);
  assert.equal(withoutCoupons.lines.find(line => line.channel === "cash")!.reportedCents, 12000);
  assert.equal(withoutCoupons.lines.find(line => line.channel === "cash")!.countedCents, 8100);
  assert.equal(withoutCoupons.lines.find(line => line.channel === "debit_card")!.countedCents, null);
});

test("absence never turns into a native zero; unrelated identity is not adopted", () => {
  const data = initial();
  assert.equal(nativeConferenceLines([], data.closure, data.lines, "42", now), null);
  assert.equal(nativeConferenceLines([conference({ codusuario: 99 })], data.closure, data.lines, "42", now), null);
  assert.equal(nativeConferenceLines([conference({ codloja: 999 })], data.closure, data.lines, "42", now), null);
  assert.equal(nativeConferenceLines([conference({ terminal_id: "OTHER" })], data.closure, data.lines, "42", now)!.get("cash")!.entries[0].terminalId, "OTHER");
  assert.equal(nativeConferenceLines([conference({ dt_final: "2026-11-29T01:00:00" })], data.closure, data.lines, "42", now), null);
  assert.throws(() => nativeConferenceLines([conference({ dt_inicial: `${date}T23:00:00` })], data.closure, data.lines, "42", now), /Intervalo/);
  assert.throws(() => nativeConferenceLines([conference({ dt_final: `${date}T99:00:00` })], data.closure, data.lines, "42", now), /inválida/);
  assert.throws(() => nativeConferenceLines([conference({ terminal_id: "" })], data.closure, data.lines, "42", now), /inválida/);
  assert.throws(() => nativeConferenceLines([conference(), conference({ codigo: 902 })], data.closure, data.lines, "42", now), /sobrepostas/);
  assert.throws(() => nativeConferenceLines([conference(), conference({ dt_final: `${date}T22:00:00` })], data.closure, data.lines, "42", now), /repetida/);
});

test("native association supports distinct shifts and terminal scopes, including midnight", () => {
  const data = initial();
  const shift = conference({ codigo: 902, dt_inicial: `${date}T18:00:00`, dt_final: `${date}T22:00:00` });
  const first = conference({ dt_inicial: "2026-11-27T23:00:00", dt_final: `${date}T17:00:00` });
  const sources = nativeConferenceLines([first, shift], data.closure, data.lines, "42", now)!;
  assert.equal(sources.get("cash")!.entries.length, 2);
  assert.equal(sources.get("cash")!.expectedCents, 26400);
  assert.equal(sources.get("cash")!.reportedCents, 24000);
});

test("native interval validation preserves fractional precision and equivalent offsets", () => {
  const data = initial();
  const parse = (raw: unknown) => nativeConferenceLines(raw, data.closure, data.lines, "42", now);
  assert.throws(() => parse([conference({ dt_inicial: `${date}T18:00:00.900`, dt_final: `${date}T18:00:00.100` })]), /Intervalo/);
  const first = conference({ dt_final: `${date}T18:00:00.9001` });
  assert.throws(() => parse([first, conference({ codigo: 902, dt_inicial: `${date}T21:00:00.9000Z`, dt_final: `${date}T22:00:00-03:00` })]), /sobrepostas/);
  const touching = conference({ codigo: 902, dt_inicial: `${date}T21:00:00.900100Z`, dt_final: `${date}T22:00:00-03:00` });
  assert.equal(parse([touching, first])!.get("cash")!.entries.length, 2);
});

test("reordered conferences with identical times have the same source and hash", () => {
  const data = initial();
  const first = conference();
  const otherTerminal = conference({ codigo: 902, terminal_id: "TERM-B" });
  const forward = nativeConferenceLines([first, otherTerminal], data.closure, data.lines, "42", now)!;
  const reversed = nativeConferenceLines([otherTerminal, first], data.closure, data.lines, "42", now)!;
  assert.deepEqual(forward, reversed);
  const apply = (sources: typeof forward) => data.lines.map(line => applyNativeConference(line, sources.get(line.channel)!, now));
  assert.equal(nativeConferenceHash(data.closure, apply(forward)), nativeConferenceHash(data.closure, apply(reversed)));
});


test("a native-only payment becomes an actual line; absent payment never fabricates a count", () => {
  const data = initial();
  const payload = conference({ itens: [{ codformapgto: 3, descricaoformapgto: "PIX STONE", valorinformado: 0, valorpdv: 13, diferenca: -13 }] });
  const source = nativeConferenceLines([payload], data.closure, data.lines, "42", now)!.get("pix")!;
  const line = newNativeConferenceLine(data.lines[0], "pix", source, now);
  assert.equal(line.id, "42_pix"); assert.equal(line.expectedCents, 1300); assert.equal(line.reportedCents, 0); assert.equal(line.countedCents, null);
  assert.equal(line.pdvSales!.amountCents, null); assert.equal(line.nativeConference!.entries[0].conferenceId, "901");
  const missing = missingNativeConference(data.lines.find(item => item.channel === "debit_card")!, now);
  const read = normalizeCashClosureWithLines(data.closure, [missing]).lines[0];
  assert.equal(read.reportedCents, null); assert.equal(read.countedCents, null); assert.equal(read.nativeConferenceMissing, true);
  const counted = recalculateCountedLine(read, 19900, "Contagem preservada", "human-test", now);
  const normalized = normalizeCashClosureWithLines(data.closure, [counted]).lines[0];
  assert.equal(normalized.countedCents, 19900); assert.equal(normalized.countedBy, "human-test");
  assert.equal(normalized.expectedCents, missing.expectedCents);
  assert.equal(normalized.reportedCents, null); assert.equal(normalized.differenceCents, null);
  assert.equal(normalized.reportedDifferenceCents, null); assert.equal(normalized.conferenceDifferenceCents, null);
  const again = mergeBuiltClosureForPersistence({ built: data.built, existingClosure: data.closure, existingLines: [normalized], now }).lines.find(line => line.id === normalized.id)!;
  assert.equal(again.countedCents, 19900); assert.equal(again.differenceCents, null);
});

test("source summaries exclude absent legacy evidence and keep comparison unavailable", () => {
  const data = initial();
  const cash = data.lines.find(line => line.channel === "cash")!;
  const source = nativeConferenceLines([conference()], data.closure, data.lines, "42", now)!.get("cash")!;
  const known = recalculateCountedLine(applyNativeConference(cash, source, now), 9200, null, "human", now);
  const absent = recalculateCountedLine(missingNativeConference(data.lines.find(line => line.channel === "debit_card")!, now), 20000, null, "human", now);
  const summary = summarizeCashClosureLines([known, absent]);
  assert.equal(summary.expected, 13200); assert.equal(summary.financeExpected, 13200);
  assert.equal(summary.reported, 12000); assert.equal(summary.counted, 29200);
  assert.equal(summary.sourceMissing, 1); assert.equal(summary.unreported, 0); assert.equal(summary.pending, 0);
  assert.equal(summary.partial, true); assert.equal(summary.difference, null); assert.equal(summary.reportedDifference, null);
  const absentOnly = summarizeCashClosureLines([absent]);
  assert.equal(absentOnly.knownSourceCount, 0); assert.equal(absentOnly.difference, null);
  const editableMissing = summarizeCashClosureLines([{ ...known, reportedCents: null, countedCents: null }]);
  assert.equal(editableMissing.unreported, 1); assert.equal(editableMissing.pending, 1); assert.equal(editableMissing.difference, null);
  const zero = summarizeCashClosureLines([{ ...known, expectedCents: 0, reportedCents: 0, countedCents: 0, differenceCents: 0, reportedDifferenceCents: 0 }]);
  assert.equal(zero.partial, false); assert.equal(zero.difference, 0); assert.equal(zero.reportedDifference, 0);
});
