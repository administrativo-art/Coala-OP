import assert from "node:assert/strict";
import test from "node:test";
import * as ReactNamespace from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StoneCountSource } from "../../src/features/financial/cash-closures/components/stone-count-source";
import { acknowledgeStoneManualDraft, captureStoneManualDraft, cashCountDraftInput, stoneCountEditState, stoneManualDraftKey } from "../../src/features/financial/cash-closures/stone-count-draft";
import { persistLatestDraft } from "../../src/features/financial/cash-closures/latest-draft-save";
import type { CashClosureLine } from "../../src/features/financial/cash-closures/types";

// The repository tsx runner uses classic JSX for imported components.
Object.assign(globalThis, { React: ReactNamespace });

function line(): CashClosureLine {
  return { id: "demo-credit", operatorId: "demo-op", operatorName: "Operadora Demo", channel: "credit_card", channelLabel: "Cartão crédito",
    countedCents: 5700, countedBy: "system:stone-cash-proof", reportedCents: 0,
    nativeConference: { version: 1, expectedCents: 5700, reportedCents: 0, entries: [] },
    stoneCountProof: { status: "valid", grossAmountCents: 5700 },
  } as unknown as CashClosureLine;
}
const render = (value: CashClosureLine, canOverride = true, manualPending = false) => renderToStaticMarkup(
  createElement(StoneCountSource, { line: value, canOverride, manualPending, onManualOverride: () => undefined }),
);

test("electronic sources distinguish captured Stone, stale evidence, human, pending and legacy without changing cash", () => {
  for (const channel of ["credit_card", "debit_card", "pix"] as const) {
    const html = render({ ...line(), channel });
    assert.match(html, /Conferido pela Stone · bruto capturado/);
    assert.match(html, /não confirma crédito bancário/);
    assert.match(html, /Usar contagem manual/);
  }
  const stale = line(); stale.countedCents = null; stale.countedBy = null; stale.stoneCountProof!.status = "stale";
  assert.match(render(stale), /Prova Stone desatualizada/);
  assert.doesNotMatch(render(stale), /Conferido pela Stone/);
  const human = { ...line(), countedBy: "demo-human" };
  assert.match(render(human), /Conferência humana/);
  assert.match(render(human), /Stone anterior preservada/);
  assert.doesNotMatch(render(human), /Usar contagem manual/);
  assert.match(render({ ...line(), stoneCountProof: undefined, countedBy: null, countedCents: null }), /Aguardando conferência/);
  assert.match(render({ ...line(), stoneCountProof: undefined, countedBy: "system:pdv" }), /sem prova Stone/);
  assert.equal(render({ ...line(), channel: "cash", countedCents: 8100, countedBy: "demo-human" }), "");
});

test("manual intention cannot unlock a viewer or approved row and only the explicit action exposes editing", () => {
  assert.deepEqual(stoneCountEditState(line(), true, false), { locked: true, canAssume: true });
  assert.deepEqual(stoneCountEditState(line(), true, true), { locked: false, canAssume: false });
  assert.deepEqual(stoneCountEditState(line(), false, true), { locked: true, canAssume: false });
  assert.doesNotMatch(render(line(), false), /<button/);
  assert.match(render(line(), true, true), /Contagem manual · aguardando salvar/);
  assert.doesNotMatch(render(line(), true, true), /<button/);
});

test("normal draft retains automatic origin; explicit same-value override serializes only allowed fields", () => {
  const value = line();
  assert.deepEqual(cashCountDraftInput(value), { id: value.id, countedCents: 5700 });
  assert.deepEqual(cashCountDraftInput(value, true), { id: value.id, countedCents: 5700, manualOverride: true });
  assert.deepEqual(cashCountDraftInput({ ...value, nativeConference: undefined }), { id: value.id, countedCents: 5700, reportedCents: 0 });
});

test("acknowledgement preserves unconfirmed, newer and other-date intents", () => {
  const value = line(), key = stoneManualDraftKey("demo_2026-11-28", value.id);
  const other = stoneManualDraftKey("demo_2026-11-29", value.id);
  const pending = new Map([[key, 1], [other, 2]]);
  const sent = captureStoneManualDraft(pending, "demo_2026-11-28", [value]);
  assert.deepEqual([...sent], [[key, 1]]);
  assert.throws(() => acknowledgeStoneManualDraft(pending, sent, "demo_2026-11-28", [value]), /não foi confirmada/);
  assert.equal(pending.size, 2);
  assert.throws(() => acknowledgeStoneManualDraft(pending, sent, "demo_2026-11-28", []), /não foi confirmada/);
  const human = { ...value, countedBy: "demo-human", stoneCountProof: { ...value.stoneCountProof!, status: "stale" as const, staleReason: "manual_count" as const } };
  pending.set(key, 3);
  acknowledgeStoneManualDraft(pending, sent, "demo_2026-11-28", [human]);
  assert.equal(pending.get(key), 3);
  acknowledgeStoneManualDraft(pending, new Map([[key, 3]]), "demo_2026-11-28", [human]);
  assert.deepEqual([...pending], [[other, 2]]);
});

test("editing during an override save sends the intention once and persists the newest human amount", async () => {
  const closureId = "demo_2026-11-28", key = stoneManualDraftKey(closureId, line().id);
  const pending = new Map([[key, 1]]);
  let draft = line(), revision = 1, committed: CashClosureLine | null = null;
  const writes: ReturnType<typeof cashCountDraftInput>[] = [];
  await persistLatestDraft({
    read: () => ({ revision, value: { line: draft, manual: captureStoneManualDraft(pending, closureId, [draft]) } }),
    persist: async snapshot => {
      writes.push(cashCountDraftInput(snapshot.line, snapshot.manual.has(key)));
      if (writes.length === 1) { draft = { ...draft, countedCents: 5800 }; revision++; }
      const human = { ...snapshot.line, countedBy: "demo-human", stoneCountProof: { ...snapshot.line.stoneCountProof!, status: "stale" as const, staleReason: "manual_count" as const } };
      acknowledgeStoneManualDraft(pending, snapshot.manual, closureId, [human]);
      return human;
    },
    commit: value => { committed = value; },
  });
  assert.deepEqual(writes, [{ id: draft.id, countedCents: 5700, manualOverride: true }, { id: draft.id, countedCents: 5800 }]);
  assert.equal((committed as CashClosureLine | null)?.countedCents, 5800);
  assert.equal(pending.size, 0);
});
