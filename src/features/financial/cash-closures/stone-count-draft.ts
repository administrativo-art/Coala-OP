import type { CashClosureDraftLineInput, CashClosureLine } from "./types";
import { cashCountOrigin } from "./stone-count-origin";

export const stoneManualDraftKey = (closureId: string, lineId: string) => JSON.stringify([closureId, lineId]);

export function stoneCountEditState(line: CashClosureLine, canEdit: boolean, manualPending: boolean) {
  const origin = cashCountOrigin(line).kind;
  const automaticStone = origin === "stone" || origin === "stone_stale";
  return { locked: !canEdit || (automaticStone && !manualPending), canAssume: canEdit && automaticStone && !manualPending };
}

export function captureStoneManualDraft(pending: ReadonlyMap<string, number>, closureId: string, lines: readonly CashClosureLine[]) {
  return new Map(lines.flatMap(line => {
    const key = stoneManualDraftKey(closureId, line.id);
    const revision = pending.get(key);
    return revision === undefined ? [] : [[key, revision] as const];
  }));
}

/** Only the explicit UI intent is serialized; provider proof and actors never leave the client as input. */
export function cashCountDraftInput(line: CashClosureLine, manualOverride = false): CashClosureDraftLineInput {
  return {
    id: line.id,
    ...(line.nativeConference || line.nativeConferenceMissing ? {} : { reportedCents: line.reportedCents }),
    countedCents: line.countedCents,
    ...(manualOverride ? { manualOverride: true as const } : {}),
  };
}

/** Acknowledges only the captured intent, preserving any newer request for the same line/context. */
export function acknowledgeStoneManualDraft(
  pending: Map<string, number>,
  sent: ReadonlyMap<string, number>,
  closureId: string,
  lines: readonly CashClosureLine[],
) {
  const returnedKeys = new Set(lines.map(line => stoneManualDraftKey(closureId, line.id)));
  if ([...sent.keys()].some(key => !returnedKeys.has(key))) {
    throw new Error("A contagem manual não foi confirmada. Seu rascunho foi preservado.");
  }
  for (const line of lines) {
    const key = stoneManualDraftKey(closureId, line.id);
    const revision = sent.get(key);
    if (revision === undefined) continue;
    if (line.stoneCountProof?.status !== "stale" || line.stoneCountProof.staleReason !== "manual_count") {
      throw new Error("A contagem manual não foi confirmada. Seu rascunho foi preservado.");
    }
    if (pending.get(key) === revision) pending.delete(key);
  }
}
