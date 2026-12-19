import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { interStatementTransactionDocumentId } from "@/lib/integrations/inter/statements.server";
import { strongestInterCreditObservation, type InterCreditEvidenceSide, type InterCreditObservation } from "./lib/inter-credit-pair";
import { interStatementStateRef, readInterCreditWindow, type InterCreditWindow, type StatementRange } from "./inter-statement-run.server";

export type InterCreditWindowRecord = {
  id: string;
  statementId: string;
  depositId: string;
  sides: Partial<Record<InterCreditEvidenceSide, InterCreditObservation>>;
};

type Reader = Pick<FirebaseFirestore.Transaction, "get">;
const journal = () => financialDbAdmin.collection("interStatementCreditControl");
const kind = "credit_window_observation";
const pageSize = 125;
const windowQuery = (accountId: string, windowId: string) =>
  journal().where("accountId", "==", accountId).where("kind", "==", kind).where("windowId", "==", windowId);
const journalRef = (accountId: string, windowId: string, decisionId: string) =>
  journal().doc(interStatementTransactionDocumentId(accountId, JSON.stringify([kind, windowId, decisionId])));

export async function interCreditWindowBlocks(
  reader: Reader, accountId: string, target: { statementId: string; depositId: string } | { decisionIds: string[] },
  snapshot?: FirebaseFirestore.DocumentSnapshot,
) {
  const state = snapshot ?? await reader.get(interStatementStateRef(accountId));
  // Active imports still serialize with financial decisions. After the lease,
  // the journal covers only the decisions and occurrences it identified.
  const window = readInterCreditWindow(state);
  if (state.get("activeAttempt") && ("statementId" in target || window?.phase !== "applying")) return true;
  if (!window) return false;
  if (window.phase === "reading") return true;
  if ("decisionIds" in target) {
    const rows = await Promise.all(target.decisionIds.map((id) => reader.get(journalRef(accountId, window.id, id))));
    return rows.some((row) => row.exists);
  }
  const query = windowQuery(accountId, window.id);
  const [statement, deposit] = await Promise.all([
    reader.get(query.where("statementId", "==", target.statementId).limit(1)),
    reader.get(query.where("depositId", "==", target.depositId).limit(1)),
  ]);
  return !statement.empty || !deposit.empty;
}

async function assertWindow(
  transaction: FirebaseFirestore.Transaction, accountId: string, attemptId: string, window: InterCreditWindow,
) {
  const reference = interStatementStateRef(accountId);
  const snapshot = await transaction.get(reference);
  const current = readInterCreditWindow(snapshot);
  if (snapshot.get("activeAttempt.id") !== attemptId || current?.id !== window.id || current.phase !== window.phase) {
    throw new Error("A execução perdeu a exclusividade da janela de decisões do Inter.");
  }
  return { reference, current };
}

export async function recoverIncompleteInterCreditWindow(
  accountId: string, attemptId: string, window: InterCreditWindow,
  suspend: (transaction: FirebaseFirestore.Transaction, decisions: FirebaseFirestore.DocumentSnapshot[]) => Promise<void>,
) {
  if (window.phase !== "reading" || window.id === attemptId) return;
  const decisions = financialDbAdmin.collection("interStatementCreditDecisions")
    .where("accountId", "==", accountId).orderBy(FieldPath.documentId()).limit(pageSize);
  let remaining = true;
  while (remaining) {
    remaining = await financialDbAdmin.runTransaction(async (transaction) => {
      const { reference, current } = await assertWindow(transaction, accountId, attemptId, window);
      if (current.recoveryCursor === null) return false;
      const page = await transaction.get(current.recoveryCursor ? decisions.startAfter(current.recoveryCursor) : decisions);
      if (!page.empty) await suspend(transaction, page.docs);
      const cursor = page.size === pageSize ? page.docs.at(-1)!.id : null;
      transaction.update(reference, { "creditValidation.recoveryCursor": cursor });
      return cursor !== null;
    });
  }
}

export async function reopenInterCreditWindow(accountId: string, attemptId: string, range: StatementRange) {
  return financialDbAdmin.runTransaction(async (transaction) => {
    const reference = interStatementStateRef(accountId);
    const snapshot = await transaction.get(reference);
    if (snapshot.get("activeAttempt.id") !== attemptId || readInterCreditWindow(snapshot)) {
      throw new Error("Não foi possível abrir a validação do extrato do Inter.");
    }
    const window: InterCreditWindow = { id: attemptId, range, phase: "reading" };
    transaction.update(reference, { creditValidation: window });
    return window;
  });
}

function observation(value: unknown): InterCreditObservation | undefined {
  return value === "consistent" || value === "inconclusive" || value === "contradictory" ? value : undefined;
}

export async function stageInterCreditWindow(
  accountId: string, attemptId: string, window: InterCreditWindow, records: InterCreditWindowRecord[],
) {
  for (let offset = 0; offset < records.length; offset += pageSize) {
    const page = records.slice(offset, offset + pageSize);
    await financialDbAdmin.runTransaction(async (transaction) => {
      await assertWindow(transaction, accountId, attemptId, window);
      const documents = await transaction.getAll(...page.map(({ id }) => journalRef(accountId, window.id, id)));
      for (const [index, document] of documents.entries()) {
        const record = page[index];
        const sides = { ...record.sides };
        for (const side of ["statement", "receipt"] as const) {
          const previous = observation(document.get(`sides.${side}`));
          const current = sides[side];
          const sameAttempt = document.get("stagedAttemptId") === attemptId;
          if (previous && current && (sameAttempt || previous === "contradictory")) {
            sides[side] = strongestInterCreditObservation(previous, current);
          } else if (!current && previous && (sameAttempt || previous !== "consistent")) {
            sides[side] = previous;
          }
        }
        transaction.set(document.ref, { ...record, sides, accountId, kind, windowId: window.id, stagedAttemptId: attemptId });
      }
    });
  }
  return financialDbAdmin.runTransaction(async (transaction) => {
    const { reference, current } = await assertWindow(transaction, accountId, attemptId, window);
    if (current.id !== attemptId && current.recoveryCursor !== null) {
      throw new Error("A proteção das decisões da janela interrompida não foi concluída.");
    }
    const staged: InterCreditWindow = { ...current, phase: "applying", sealedAttemptId: attemptId };
    transaction.update(reference, { creditValidation: staged });
    return staged;
  });
}

export async function drainInterCreditWindow(
  accountId: string, attemptId: string, window: InterCreditWindow,
  apply: (transaction: FirebaseFirestore.Transaction, records: InterCreditWindowRecord[]) => Promise<void>,
) {
  let remaining = true;
  while (remaining) {
    remaining = await financialDbAdmin.runTransaction(async (transaction) => {
      const { reference, current } = await assertWindow(transaction, accountId, attemptId, window);
      const page = await transaction.get(windowQuery(accountId, window.id).limit(pageSize));
      const records = page.docs.map((document) => {
        const record = document.data() as InterCreditWindowRecord & { stagedAttemptId?: string };
        if (!current.sealedAttemptId || record.stagedAttemptId === current.sealedAttemptId) return record;
        return {
          ...record,
          sides: Object.fromEntries(Object.entries(record.sides).filter(([, value]) => value !== "consistent")),
        };
      });
      if (records.length) await apply(transaction, records);
      for (const document of page.docs) transaction.delete(document.ref);
      if (page.size < pageSize) transaction.update(reference, { creditValidation: FieldValue.delete() });
      return page.size === pageSize;
    });
  }
}
