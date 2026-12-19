import { Timestamp } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { statementIdentityForEntry, type InterStatementEntry } from "@/lib/integrations/inter/statements.server";
import {
  checkInterCreditHistory, creditDocuments, interCreditDecisionRef, interCreditReceiptAliasRef, interCreditReceiptRef,
  interCreditLedgerMatches, interLedgerIndexRef, interStatementCreditReviewRef, proveCashDepositLedger, readInterLedgerAccountWorkspace,
} from "./inter-statement-ledger-index.server";
import {
  combineCreditIdentity, coversCreditKeys, creditKeys, creditLocatorKeys, distinctCreditIdentity, readCanonicalCredit, readCumulativeStatementCreditIdentity,
  verifyCanonicalCredit, creditIdentity, strictCreditCents, type CanonicalInterCredit,
} from "./lib/inter-credit-identity";

import {
  classifyInterCreditObservation, interCreditPairTransition, interCreditPairWindowTransition, strongestInterCreditObservation,
  recoverySuspendedSides, type InterCreditEvidenceSide, type InterCreditObservation,
} from "./lib/inter-credit-pair";

import type { InterCreditWindowRecord } from "./inter-credit-window.server";

const validId = /^[a-zA-Z0-9_-]{1,240}$/;
// Bounds each side of confirmation and every later dispute, including rows
// that contain conflicting references to several occurrences.
export const MAX_INTER_CREDIT_DECISIONS = 20;

function observationKeys(accountId: string, observed: Record<string, string[]>, includeRequest: boolean) {
  return [...new Set(Object.entries(observed).flatMap(([type, values]) => values.flatMap((value) =>
    creditLocatorKeys(creditIdentity(accountId, { [type]: value }), includeRequest))))];
}

export async function readInterObservationLocators(
  transaction: FirebaseFirestore.Transaction, accountId: string, observed: Record<string, string[]>,
) {
  const bankKeys = observationKeys(accountId, observed, false);
  const receiptKeys = observationKeys(accountId, observed, true);
  const [bankAliases, receiptAliases] = await Promise.all([
    bankKeys.length ? transaction.getAll(...bankKeys.map((key) =>
      financialDbAdmin.collection("bankStatementIdentities").doc(key))) : [],
    receiptKeys.length ? transaction.getAll(...receiptKeys.map((key) => interCreditReceiptAliasRef(accountId, key))) : [],
  ]);
  return { bankAliases, receiptAliases, receiptIds: [...new Set(receiptAliases.flatMap((row) => {
    const id = row.get("receiptId");
    return row.get("kind") === "deposit_receipt_alias" && row.get("accountId") === accountId && typeof id === "string" && validId.test(id)
      ? [id] : [];
  }))] };
}

const decisionsCollection = () => financialDbAdmin.collection("interStatementCreditDecisions");
const statementEvents = () => financialDbAdmin.collection("bankStatementEvents");

function decisionPointers(value: unknown): string[] | null {
  return Array.isArray(value) && value.length <= MAX_INTER_CREDIT_DECISIONS
    && value.every((id) => typeof id === "string" && validId.test(id))
    ? [...new Set(value)] : null;
}

function readPair(
  snapshot: FirebaseFirestore.DocumentSnapshot, accountId: string, workspaceId: string,
  statementId?: string, depositId?: string,
) {
  const pair = snapshot.data();
  if (!pair || pair.accountId !== accountId || pair.workspaceId !== workspaceId
    || typeof pair.statementOccurrenceId !== "string" || !validId.test(pair.statementOccurrenceId)
    || typeof pair.depositOccurrenceId !== "string" || !validId.test(pair.depositOccurrenceId)
    || interCreditDecisionRef(accountId, pair.statementOccurrenceId, pair.depositOccurrenceId).id !== snapshot.id
    || (statementId && pair.statementOccurrenceId !== statementId)
    || (depositId && pair.depositOccurrenceId !== depositId)) return null;
  return pair;
}

function planPairTransition(
  transaction: FirebaseFirestore.Transaction, decision: FirebaseFirestore.DocumentSnapshot,
  side: InterCreditEvidenceSide, observation: InterCreditObservation,
) {
  const current = { status: decision.get("status"), suspendedSides: decision.get("suspendedSides") };
  const next = interCreditPairTransition(current, side, observation);
  const recovery = recoverySuspendedSides(decision.get("recoverySuspendedSides"));
  const status = next?.status ?? current.status;
  const sides = next?.suspendedSides ?? current.suspendedSides;
  const stillRecoverable = recovery.filter((part) => status === "suspended" && Array.isArray(sides) && sides.includes(part)
    && !(part === side && observation === "inconclusive"));
  return {
    active: status === "confirmed",
    apply: () => {
      if (next || recovery.length !== stillRecoverable.length) transaction.update(decision.ref, {
        ...(next ?? {}), recoverySuspendedSides: stillRecoverable,
        lastObservation: { side, result: observation, at: Timestamp.now() },
      });
    },
  };
}

async function readCurrentStatementProof(
  transaction: FirebaseFirestore.Transaction, accountId: string, statementId: string, approved: CanonicalInterCredit,
) {
  const review = await transaction.get(interStatementCreditReviewRef(accountId, statementId));
  const resolved = review.get("resolvedEventId");
  const validReview = review.get("accountId") === accountId && review.get("origin") === "statement" && review.get("occurrenceId") === statementId;
  const eventId = validReview && typeof resolved === "string" && validId.test(resolved) ? resolved : statementId;
  const [event, posting, ledger] = await transaction.getAll(statementEvents().doc(eventId), creditDocuments({
    accountId, origin: "statement", occurrenceId: eventId, amount: approved.amountCents / 100,
  }).posting, financialDbAdmin.collection("transactions").doc(eventId));
  const eventDate = event.get("date");
  const day = eventDate instanceof Timestamp
    ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem", dateStyle: "short" }).format(eventDate.toDate()) : eventDate;
  if ((event.exists && (event.get("accountId") !== accountId || event.get("provider") !== "inter" || event.get("direction") !== "in"
    || event.get("linkedTransactionId") !== eventId || day !== approved.date
    || !interCreditLedgerMatches(ledger.data(), accountId, approved.amountCents, "statement")))
    || (!event.exists && (!validReview || review.get("statementDate") !== approved.date))) return null;
  const current = readCumulativeStatementCreditIdentity(accountId, {
    event: event.data(), auxiliaries: [validReview ? review.data() : undefined, posting.data()],
  });
  const identity = current && combineCreditIdentity(current, approved.identity);
  return identity ? { ...approved, identity } : null;
}

export async function reserveInterCreditReceipt(
  transaction: FirebaseFirestore.Transaction, input: {
    accountId: string; depositId: string; batchId: string; chargeId: string; workspaceId: string;
    decisionId: string; posted: boolean; evidence: CanonicalInterCredit; statementEvidence: CanonicalInterCredit;
  },
) {
  const ref = interCreditReceiptRef(input.workspaceId, input.accountId, input.depositId);
  const snapshot = await transaction.get(ref);
  const prior = snapshot.data();
  const known = prior && readCanonicalCredit(prior.evidence);
  const evidence = !prior ? input.evidence : known && verifyCanonicalCredit(known, input.evidence);
  if (!evidence || (known && !coversCreditKeys(input.evidence.identity, creditKeys(known.identity)))
    || !distinctCreditIdentity(input.statementEvidence.identity, evidence.identity)
    || (prior && (prior.kind !== "deposit_receipt" || prior.accountId !== input.accountId || prior.depositId !== input.depositId
      || prior.batchId !== input.batchId || prior.chargeId !== input.chargeId || prior.workspaceId !== input.workspaceId
      || !Array.isArray(prior.decisionIds) || !prior.decisionIds.every((id: unknown) => typeof id === "string" && validId.test(id))))) return false;
  const priorIds: string[] = prior?.decisionIds ?? [];
  if (priorIds.length >= MAX_INTER_CREDIT_DECISIONS && !priorIds.includes(input.decisionId)) return false;
  const aliasRefs = creditLocatorKeys(evidence.identity, true).map((key) => interCreditReceiptAliasRef(input.accountId, key));
  const [pointers, decisions, history] = await Promise.all([
    transaction.getAll(...aliasRefs),
    priorIds.length ? transaction.getAll(...priorIds.map((id) => decisionsCollection().doc(id))) : [],
    checkInterCreditHistory(transaction, input.accountId, evidence.identity, input.posted ? input.depositId : undefined),
  ]);
  if (history !== "clear" || pointers.some((doc) => doc.exists && (doc.get("receiptId") !== ref.id
    || doc.get("kind") !== "deposit_receipt_alias" || doc.get("accountId") !== input.accountId || doc.get("workspaceId") !== input.workspaceId))) {
    return false;
  }
  const updates = await Promise.all(decisions.map(async (decision) => {
    if (decision.id === input.decisionId) return null;
    const pair = readPair(decision, input.accountId, input.workspaceId, undefined, input.depositId);
    const approved = readCanonicalCredit(pair?.statementEvidence);
    if (!pair || !approved || pair.status === "disputed") return null;
    const statement = await readCurrentStatementProof(transaction, input.accountId, pair.statementOccurrenceId, approved);
    if (!statement) return planPairTransition(transaction, decision, "statement", "inconclusive");
    return distinctCreditIdentity(statement.identity, evidence.identity) ? null
      : planPairTransition(transaction, decision, "receipt", "contradictory");
  }));
  for (const update of updates) update?.apply();
  transaction.set(ref, {
    kind: "deposit_receipt", accountId: input.accountId, depositId: input.depositId, batchId: input.batchId,
    chargeId: input.chargeId, workspaceId: input.workspaceId, evidence,
    decisionIds: [...new Set([...priorIds, input.decisionId])],
  }, { merge: true });
  for (const pointer of pointers) {
    if (!pointer.exists) transaction.create(pointer.ref, { kind: "deposit_receipt_alias", accountId: input.accountId, workspaceId: input.workspaceId, receiptId: ref.id });
  }
  return true;
}

export async function resolveConfirmedInterReceipt(
  transaction: FirebaseFirestore.Transaction, accountId: string, credit: CanonicalInterCredit | null,
  eventId: string, locators: Awaited<ReturnType<typeof readInterObservationLocators>>,
) {
  if (locators.receiptAliases.some((row) => row.exists && (row.get("kind") !== "deposit_receipt_alias"
    || row.get("accountId") !== accountId || !locators.receiptIds.includes(row.get("receiptId"))))) return { kind: "unavailable" as const };
  if (!locators.receiptIds.length) return { kind: "unknown" as const };
  if (locators.receiptIds.length !== 1 || !credit) return { kind: "review" as const, collision: undefined };
  const [receipt, workspaceId] = await Promise.all([
    transaction.get(decisionsCollection().doc(locators.receiptIds[0])),
    readInterLedgerAccountWorkspace(transaction, accountId),
  ]);
  const data = receipt.data();
  const observed = readCanonicalCredit(data?.evidence);
  const depositId = data?.depositId;
  const ids = decisionPointers(data?.decisionIds);
  if (!data || data.kind !== "deposit_receipt" || data.accountId !== accountId || typeof depositId !== "string" || !validId.test(depositId)
    || !workspaceId || data.workspaceId !== workspaceId || interCreditReceiptRef(workspaceId, accountId, depositId).id !== receipt.id
    || !ids?.length || !observed) return { kind: "unavailable" as const };
  const canonical = verifyCanonicalCredit(credit, observed);
  if (!canonical) return { kind: "review" as const, collision: undefined };
  const target = data.linkedEventId ?? eventId;
  if (typeof target !== "string" || !validId.test(target)) return { kind: "unavailable" as const };
  const enriched = Object.keys(canonical.identity).length !== Object.keys(observed.identity).length;
  const canonicalAliases = creditLocatorKeys(canonical.identity, true).map((key) => interCreditReceiptAliasRef(accountId, key));
  const bankLocators = creditLocatorKeys(canonical.identity).map((key) => financialDbAdmin.collection("bankStatementIdentities").doc(key));
  const [ledger, index, decisions, allPointers, bankPointers, history] = await Promise.all([
    transaction.get(financialDbAdmin.collection("transactions").doc(depositId)),
    transaction.get(interLedgerIndexRef(accountId, depositId)),
    transaction.getAll(...ids.map((id) => decisionsCollection().doc(id))),
    transaction.getAll(...canonicalAliases),
    transaction.getAll(...bankLocators),
    !data.linkedEventId || enriched ? checkInterCreditHistory(transaction, accountId, canonical.identity, depositId) : "clear",
  ]);
  if (history === "incomplete") return { kind: "unavailable" as const };
  if (history === "overlap") {
    const strong = await checkInterCreditHistory(transaction, accountId, canonical.identity, depositId, false);
    return { kind: "review" as const, collision: strong === "overlap" ? "history" as const : undefined };
  }
  if (bankPointers.some((pointer) => pointer.exists && (pointer.get("accountId") !== accountId || pointer.get("eventId") !== target))
    || allPointers.some((pointer) => pointer.exists && (pointer.get("receiptId") !== receipt.id || pointer.get("accountId") !== accountId
      || pointer.get("workspaceId") !== workspaceId || pointer.get("kind") !== "deposit_receipt_alias"))) {
    return { kind: "review" as const, collision: "alias" as const };
  }
  const activeIds = decisions.flatMap((decision) =>
    readPair(decision, accountId, workspaceId, undefined, depositId)?.status === "confirmed" ? [decision.id] : []);
  function persistEvidence(linkedEventId?: string) {
    if ((linkedEventId && data?.linkedEventId !== linkedEventId) || enriched) {
      transaction.update(receipt.ref, { ...(linkedEventId ? { linkedEventId } : {}), evidence: canonical });
    }
    for (const pointer of allPointers) if (!pointer.exists) transaction.create(pointer.ref, {
      kind: "deposit_receipt_alias", accountId, workspaceId, receiptId: receipt.id,
    });
  }
  if (!ledger.exists) return { kind: "waiting" as const, keepEvidence: () => persistEvidence() };
  const deposit = ledger.data() ?? {};
  const charge = typeof data.chargeId === "string" && validId.test(data.chargeId)
    ? await transaction.get(financialDbAdmin.collection("interCobrancas").doc(data.chargeId)) : null;
  const date = deposit.date instanceof Timestamp ? deposit.date.toDate() : null;
  const ledgerDate = date && new Intl.DateTimeFormat("en-CA", { timeZone: "America/Belem", dateStyle: "short" }).format(date);
  if (!charge || !interCreditLedgerMatches(deposit, accountId, credit.amountCents, "deposit")
    || ledgerDate !== credit.date || deposit.interCobrancaId !== data.chargeId || deposit.cashDepositBatchId !== data.batchId
    || charge.get("workspaceId") !== data.workspaceId
    || typeof deposit.codigoSolicitacao !== "string"
    || observed.identity.codigoSolicitacao?.key !== creditIdentity(accountId, { codigoSolicitacao: deposit.codigoSolicitacao.trim() }).codigoSolicitacao?.key
    || !await proveCashDepositLedger(transaction, accountId, depositId, deposit, index.get("proof"))) {
    return { kind: "unavailable" as const };
  }
  if (!data.linkedEventId && !activeIds.length) return { kind: "waiting" as const, keepEvidence: () => persistEvidence() };
  return {
    kind: "linked" as const, ledgerId: depositId, receiptId: receipt.id, decisionIds: activeIds, eventId: target, evidence: canonical,
    bind: () => persistEvidence(target),
  };
}

export type InterCreditWindowObservation = {
  decisionId: string;
  statementId: string;
  depositId: string;
  side: InterCreditEvidenceSide;
  result: InterCreditObservation;
};

type Participant = { side: InterCreditEvidenceSide; id: string; proof?: CanonicalInterCredit; ids: string[] };

function observationMatches(
  accountId: string, observed: Record<string, string[]>, proof: CanonicalInterCredit,
) {
  const strong = Object.entries(observed).flatMap(([type, values]) => type === "codigoSolicitacao" ? []
    : values.map((value) => [type, creditIdentity(accountId, { [type]: value })[type]] as const));
  const protectedValues = Object.entries(proof.identity).flatMap(([type, key]) => type === "codigoSolicitacao" ? [] : [key.valueKey]);
  return {
    typed: strong.some(([type, reference]) => proof.identity[type]?.key === reference.key),
    crossed: strong.some(([, reference]) => protectedValues.includes(reference.valueKey)),
  };
}

/** Finds both sides independently. Locators identify subjects, never an authorization. */
export async function collectInterCreditObservations(
  transaction: FirebaseFirestore.Transaction, accountId: string, workspace: string,
  entry: InterStatementEntry, locators: Awaited<ReturnType<typeof readInterObservationLocators>>,
  options: { blocked: boolean; collision?: "history" },
): Promise<InterCreditWindowObservation[]> {
  const { observed } = statementIdentityForEntry(entry);
  if (!Object.keys(observed).length) return [];
  const participants = new Map<string, Participant>();
  const add = (participant: Participant) => {
    const key = `${participant.side}:${participant.id}`;
    const prior = participants.get(key);
    participants.set(key, { ...participant, ids: [...new Set([...(prior?.ids ?? []), ...participant.ids])] });
  };

  const eventIds = new Set<string>();
  const reviewIds = new Set<string>();
  for (const alias of locators.bankAliases) {
    if (alias.get("accountId") !== accountId) continue;
    const event = alias.get("eventId");
    const review = alias.get("pendingCreditId");
    if (typeof event === "string" && validId.test(event)) eventIds.add(event);
    if (typeof review === "string" && validId.test(review)) reviewIds.add(review);
  }
  if (!locators.receiptIds.length && !eventIds.size && !reviewIds.size) return [];
  const [events, reviews] = await Promise.all([
    eventIds.size ? transaction.getAll(...[...eventIds].map((id) => statementEvents().doc(id))) : [],
    reviewIds.size ? transaction.getAll(...[...reviewIds].map((id) => interStatementCreditReviewRef(accountId, id))) : [],
  ]);
  const receiptIds = new Set(locators.receiptIds);
  for (const event of events) {
    if (event.get("accountId") !== accountId || event.get("provider") !== "inter") continue;
    if (event.get("reconciliationMode") === "approved_inter_receipt") {
      const receipt = event.get("interCreditReceiptProofId");
      if (typeof receipt === "string" && validId.test(receipt)) receiptIds.add(receipt);
      continue;
    }
    if (event.get("direction") !== "in") continue;
    const amount = event.get("amount");
    if (typeof amount !== "number" || strictCreditCents(amount) === null) continue;
    const posting = await transaction.get(creditDocuments({ accountId, origin: "statement", occurrenceId: event.id, amount }).posting);
    if (posting.get("accountId") === accountId && posting.get("kind") === "posting") {
      add({ side: "statement", id: event.id, ids: decisionPointers(posting.get("decisionIds")) ?? [] });
    }
  }
  for (const review of reviews) {
    const id = review.get("occurrenceId");
    if (review.get("origin") === "statement" && review.get("accountId") === accountId && typeof id === "string" && validId.test(id)) {
      add({ side: "statement", id, ids: decisionPointers(review.get("decisionIds")) ?? [] });
    }
  }
  if (receiptIds.size) {
    const receipts = await transaction.getAll(...[...receiptIds].map((id) => decisionsCollection().doc(id)));
    for (const receipt of receipts) {
      const id = receipt.get("depositId");
      if (receipt.get("accountId") !== accountId || receipt.get("workspaceId") !== workspace || receipt.get("kind") !== "deposit_receipt"
        || typeof id !== "string" || !validId.test(id) || interCreditReceiptRef(workspace, accountId, id).id !== receipt.id) continue;
      add({ side: "receipt", id, proof: readCanonicalCredit(receipt.get("evidence")) ?? undefined,
        ids: decisionPointers(receipt.get("decisionIds")) ?? [] });
    }
  }

  const ids = [...new Set([...participants.values()].flatMap((participant) => participant.ids))];
  if (!ids.length) return [];
  if (ids.length > 450) throw new Error("Capacidade de revisão de crédito Inter excedida.");
  const decisions = await transaction.getAll(...ids.map((id) => decisionsCollection().doc(id)));
  const candidates = await Promise.all(decisions.flatMap((decision) => {
    const pair = readPair(decision, accountId, workspace);
    if (!pair) return [];
    return (["statement", "receipt"] as const).map(async (side) => {
      const id = side === "statement" ? pair.statementOccurrenceId : pair.depositOccurrenceId;
      const participant = participants.get(`${side}:${id}`);
      if (!participant?.ids.includes(decision.id)) return null;
      const approved = readCanonicalCredit(side === "statement" ? pair.statementEvidence : pair.depositEvidence);
      if (!approved) return null;
      const current = side === "statement"
        ? await readCurrentStatementProof(transaction, accountId, id, approved) : participant.proof;
      const matches = observationMatches(accountId, observed, current ?? approved);
      return {
        decisionId: decision.id, statementId: pair.statementOccurrenceId as string,
        depositId: pair.depositOccurrenceId as string, side, id, ...matches,
        result: current ? classifyInterCreditObservation(accountId, entry, current) : "inconclusive" as const,
      };
    });
  }));
  const located = candidates.filter((candidate) => candidate !== null);
  const anchored = located.filter((candidate) => candidate.typed);
  const conflictingOwners = new Set(anchored.map(({ side, id }) => `${side}:${id}`)).size > 1;
  return located.flatMap(({ decisionId, statementId, depositId, side, typed, crossed, result }) => {
    const other = located.find((candidate) => candidate.decisionId === decisionId && candidate.side !== side);
    // A weak locator does not suspend an independent pair when a different
    // occurrence is positively identified by the bank.
    if (!typed && !crossed && anchored.length) return [];
    let observation = result;
    if (result === "consistent") {
      const crossesPair = other?.crossed && other.side !== side;
      if (conflictingOwners || crossesPair || options.collision === "history") observation = "contradictory";
      else if (options.blocked) observation = "inconclusive";
    }
    return [{ decisionId, statementId, depositId, side, result: observation }];
  });
}

export function mergeInterCreditWindowObservations(observations: InterCreditWindowObservation[]) {
  const pairs = new Map<string, InterCreditWindowRecord>();
  for (const { decisionId, statementId, depositId, side, result } of observations) {
    const pair = pairs.get(decisionId) ?? { id: decisionId, statementId, depositId, sides: {} };
    pair.sides[side] = strongestInterCreditObservation(pair.sides[side], result);
    pairs.set(decisionId, pair);
  }
  return [...pairs.values()];
}

export async function applyInterCreditWindowObservations(
  transaction: FirebaseFirestore.Transaction, accountId: string,
  observations: InterCreditWindowRecord[],
) {
  if (!observations.length) return;
  const workspace = await readInterLedgerAccountWorkspace(transaction, accountId);
  if (!workspace) throw new Error("O vínculo da conta do Inter está indisponível para aplicar a janela.");
  const decisions = await transaction.getAll(...observations.map(({ id }) => decisionsCollection().doc(id)));
  for (const [index, decision] of decisions.entries()) {
    const { statementId, depositId, sides } = observations[index];
    const pair = readPair(decision, accountId, workspace, statementId, depositId);
    if (!pair) continue;
    const next = interCreditPairWindowTransition({ status: pair.status, suspendedSides: pair.suspendedSides }, sides);
    const recovery = recoverySuspendedSides(pair.recoverySuspendedSides);
    const status = next?.status ?? pair.status;
    const suspended = next?.suspendedSides ?? pair.suspendedSides;
    const stillRecoverable = recovery.filter((side) => status === "suspended" && Array.isArray(suspended)
      && suspended.includes(side) && sides[side] !== "inconclusive");
    if (next || recovery.length !== stillRecoverable.length) transaction.update(decision.ref, {
      ...(next ?? {}), recoverySuspendedSides: stillRecoverable, lastWindowObservation: { ...sides, at: Timestamp.now() },
    });
  }
}


export async function suspendDecisionsAfterIncompleteWindow(
  transaction: FirebaseFirestore.Transaction, accountId: string, decisions: FirebaseFirestore.DocumentSnapshot[],
) {
  const workspace = await readInterLedgerAccountWorkspace(transaction, accountId);
  if (!workspace) throw new Error("O vínculo da conta do Inter está indisponível para recuperar a janela.");
  const sides = { statement: "inconclusive", receipt: "inconclusive" } as const;
  for (const decision of decisions) {
    const pair = readPair(decision, accountId, workspace);
    if (!pair) continue;
    const next = interCreditPairWindowTransition({ status: pair.status, suspendedSides: pair.suspendedSides }, sides);
    if (next) transaction.update(decision.ref, {
      ...next, recoverySuspendedSides: [...new Set([
        ...recoverySuspendedSides(pair.recoverySuspendedSides),
        ...next.suspendedSides.filter((side) => !Array.isArray(pair.suspendedSides) || !pair.suspendedSides.includes(side)),
      ])].filter((side) => next.suspendedSides.includes(side)),
      lastWindowObservation: { ...sides, at: Timestamp.now() },
    });
  }
}
