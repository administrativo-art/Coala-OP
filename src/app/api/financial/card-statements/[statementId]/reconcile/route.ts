import { cardResourceInScope } from "@/features/financial/card-statement-scope.server";
import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { AppError } from "@/lib/observability/app-error";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";

import { calculateFinancialObligationSummary, moneyToCents } from "@/features/financial/obligations/calculations";
import { cardStatementAllocationIntegrity } from "@/features/financial/lib/card-invoices";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ statementId: string }> };
type RawRecord = Record<string, any>;

function safeKey(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

function asTimestamp(value: unknown) {
  if (value instanceof Timestamp) return value;
  if (value && typeof (value as { toDate?: unknown }).toDate === "function") {
    return Timestamp.fromDate((value as { toDate: () => Date }).toDate());
  }
  const parsed = value ? new Date(value as string) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? Timestamp.fromDate(parsed) : null;
}

export const POST = secureRoute(employeeRoute<RouteContext>(
  "POST", "/api/financial/card-statements/[statementId]/reconcile", "financial.card-statements.post",
  actor => actor.isDefaultAdmin || actor.permissions.financial.cardStatements.reconcile,
), async ({ security, request, routeContext: context }) => {
  try {
    const actor = security.actor;
    if (!actor.isDefaultAdmin && !actor.permissions.financial?.cardStatements?.reconcile) {
      return NextResponse.json({ error: "Sem permissão para conciliar a fatura." }, { status: 403 });
    }
    const { statementId } = await context.params;
    const body = await request.json();
    const transactionId = typeof body.transactionId === "string" ? body.transactionId : "";
    const validKey = (key: unknown): key is string => typeof key === "string" && !!key.trim()
      && !key.includes("/") && key !== "." && key !== ".." && Buffer.byteLength(key) <= 1500;
    if (!validKey(transactionId)) return NextResponse.json({ error: "Transação bancária não informada." }, { status: 400 });

    const statementRef = financialDbAdmin.collection("cardStatements").doc(statementId);
    const bankTransactionRef = financialDbAdmin.collection("transactions").doc(transactionId);
    const result = await financialDbAdmin.runTransaction(async (transaction) => {
      const [statementSnapshot, bankTransactionSnapshot] = await Promise.all([
        transaction.get(statementRef),
        transaction.get(bankTransactionRef),
      ]);
      const unavailable = () => new AppError({code:"CARD_RECONCILIATION_UNAVAILABLE",kind:"NOT_FOUND",safeMessage:"Registro financeiro não encontrado."});
      const statement = statementSnapshot.data();
      const bankTransaction = bankTransactionSnapshot.data();
      if (!statement || !bankTransaction ||
        !await cardResourceInScope(transaction, actor, statement, "statement") ||
        !await cardResourceInScope(transaction, actor, bankTransaction, "debit")) throw unavailable();
      const replay = statement.status === "paid";
      if (!replay && statement.status !== "closed") throw new Error("Feche a fatura antes de conciliar o pagamento.");
      if (bankTransaction.cardStatementId && bankTransaction.cardStatementId !== statementId) throw unavailable();
      if (replay && (statement.linkedBankTransactionId !== transactionId || bankTransaction.cardStatementId !== statementId)) throw unavailable();
      if (bankTransaction.reversed === true || bankTransaction.auditStatus === "reversed") throw new Error("A transação bancária está estornada.");
      if (bankTransaction.direction !== "out") throw new Error("A transação selecionada não é uma saída bancária.");
      const officialTotalCents = moneyToCents(statement.officialTotal);
      const bankAmountCents = moneyToCents(Math.abs(Number(bankTransaction.amount) || 0));
      if (officialTotalCents <= 0) throw new Error("O total oficial da fatura é inválido.");
      if (Math.abs(officialTotalCents - bankAmountCents) > 5) {
        throw new Error("O pagamento difere do total oficial. Classifique juros, multa, desconto ou abatimento antes da conciliação.");
      }
      const allocations = Array.isArray(statement.allocations) ? statement.allocations as RawRecord[] : [];
      if (allocations.length === 0) throw new Error("A fatura não possui despesas alocadas.");
      const allocationIntegrity = cardStatementAllocationIntegrity(
        allocations.map((allocation) => ({
          lineId: String(allocation.lineId || ""),
          amount: Number(allocation.amount || 0),
          importFingerprint: String(allocation.importFingerprint || ""),
        })),
        Number(statement.officialTotal || 0),
        Number(statement.creditTotal || 0),
      );
      if (!allocationIntegrity.valid) throw new Error("As despesas e os créditos da fatura não correspondem ao total oficial.");

      if (allocations.some(row => !validKey(row.expenseId))) throw unavailable();
      const expenseIds = [...new Set(allocations.map((allocation) => String(allocation.expenseId || "")).filter(Boolean))];
      const expenseSnapshots = await Promise.all(
        expenseIds.map((expenseId) => transaction.get(financialDbAdmin.collection("expenses").doc(expenseId))),
      );
      for (const expense of expenseSnapshots) {
        if (!await cardResourceInScope(transaction, actor, expense.data(), "expense")) throw unavailable();
      }

      const obligationId = String(statement.obligationId || `obl_card_${safeKey(statementId)}`);
      const linkId = `link_card_${safeKey(`${statementId}:${transactionId}`)}`;
      const paymentId = `card_${safeKey(`${statementId}:${transactionId}`)}`;
      if (!validKey(obligationId) || (bankTransaction.obligationId && bankTransaction.obligationId !== obligationId)
        || (bankTransaction.obligationPaymentLinkId && bankTransaction.obligationPaymentLinkId !== linkId)
        || (bankTransaction.obligationPaymentId && bankTransaction.obligationPaymentId !== paymentId)) throw unavailable();
      const obligationRef = financialDbAdmin.collection("financialObligations").doc(obligationId);
      const [obligation, link, payment, event] = await transaction.getAll(obligationRef,
        financialDbAdmin.collection("obligationPaymentLinks").doc(linkId),
        financialDbAdmin.collection("payments").doc(paymentId), obligationRef.collection("events").doc(`card_${safeKey(transactionId)}`));
      if (obligation.exists && (!localWorkspaceRecord(obligation.data()) || obligation.get("sourceId") !== statementId
          || obligation.get("sourceType") !== "CARD_STATEMENT")) throw unavailable();
      if (replay) {
        if (!obligation.exists || !localWorkspaceRecord(link.data()) || !localWorkspaceRecord(payment.data())
          || payment.get("cardStatementId") !== statementId || payment.get("bankTransactionId") !== transactionId
          || link.get("obligationId") !== obligationId || link.get("bankTransactionId") !== transactionId
          || link.get("paymentId") !== paymentId) throw unavailable();
        return {idempotent:true,obligationId};
      }
      if (link.exists || payment.exists || event.exists || bankTransaction.cardStatementId
        || bankTransaction.obligationPaymentLinkId || bankTransaction.obligationPaymentId) throw unavailable();
      const paidAt = asTimestamp(bankTransaction.date) || Timestamp.now();
      const now = Timestamp.now();
      const forecastAmountCents = moneyToCents(
        Number(statement.provisionedTotal) > 0 ? statement.provisionedTotal : statement.projectedTotal,
      );
      const summary = calculateFinancialObligationSummary({
        forecastAmountCents: forecastAmountCents > 0 ? forecastAmountCents : null,
        actualAmountCents: officialTotalCents,
        paymentAllocations: [{
          id: linkId,
          paymentId,
          bankTransactionId: transactionId,
          expenseId: null,
          principalAmountCents: officialTotalCents,
          cashAmountCents: bankAmountCents,
          status: "MATCHED",
        }],
      });
      const actorPayload = { uid: actor.decoded.uid, name: actor.userDoc.username || null, email: actor.decoded.email || null };

      transaction.set(financialDbAdmin.collection("financialObligations").doc(obligationId), {
        workspaceId: actor.workspace_id,
        id: obligationId,
        obligationType: "CARD_STATEMENT",
        sourceType: "CARD_STATEMENT",
        sourceId: statementId,
        competenceKey: statement.monthKey || null,
        status: summary.obligationStatus,
        reconciliationStatus: summary.reconciliationStatus,
        summary,
        updatedAt: now,
        createdAt: now,
        createdBy: actorPayload,
      }, { merge: true });
      transaction.set(financialDbAdmin.collection("obligationPaymentLinks").doc(linkId), {
        workspaceId: actor.workspace_id,
        id: linkId,
        obligationId,
        paymentId,
        bankTransactionId: transactionId,
        expenseId: null,
        principalAmountCents: officialTotalCents,
        cashAmountCents: bankAmountCents,
        status: "MATCHED",
        origin: "CARD_STATEMENT",
        confidence: 1,
        confirmedAt: now,
        confirmedBy: actorPayload,
        createdAt: now,
        updatedAt: now,
      }, { merge: true });
      transaction.set(financialDbAdmin.collection("payments").doc(paymentId), {
        workspaceId: actor.workspace_id,
        obligationId,
        linkId,
        cardStatementId: statementId,
        bankTransactionId: transactionId,
        description: `Pagamento da fatura ${statement.key || statementId}`,
        paidAt,
        baseValue: officialTotalCents / 100,
        principalAmountCents: officialTotalCents,
        totalPaid: bankAmountCents / 100,
        cashAmountCents: bankAmountCents,
        splits: [],
        evidenceSource: "BANK_STATEMENT",
        status: "MATCHED",
        reconciliationStatus: summary.reconciliationStatus,
        settlementSummary: summary,
        confirmedAt: now,
        confirmedBy: actorPayload,
        createdAt: now,
        updatedAt: now,
      }, { merge: true });
      transaction.set(statementRef, {
        status: "paid",
        obligationId,
        settlementSummary: summary,
        linkedBankTransactionId: transactionId,
        linkedBankTransactionIds: FieldValue.arrayUnion(transactionId),
        settlements: FieldValue.arrayUnion({
          transactionId,
          amount: bankAmountCents / 100,
          paidAt: paidAt.toDate().toISOString().slice(0, 10),
        }),
        paidAt,
        paidBy: actor.decoded.uid,
        updatedAt: now,
      }, { merge: true });

      for (const expenseSnapshot of expenseSnapshots) {
        const expense = expenseSnapshot.data() ?? {};
        const expenseAllocations = allocations.filter((allocation) => allocation.expenseId === expenseSnapshot.id);
        const installmentNumbers = new Set(
          expenseAllocations
            .map((allocation) => Number(allocation.installmentNumber))
            .filter((number) => Number.isFinite(number) && number > 0),
        );
        const installments = Array.isArray(expense.installments) ? expense.installments as RawRecord[] : [];
        if (installmentNumbers.size === 0 && installments.length === 1) {
          installmentNumbers.add(Number(installments[0]?.number) || 1);
        }
        const nextInstallments = installments.map((installment, index) => installmentNumbers.has(Number(installment.number) || index + 1)
          ? {
              ...installment,
              status: "paid",
              paidAt,
              cardReconciliationStatus: "reconciled",
              cardStatementId: statementId,
              cardStatementKey: statement.key || null,
              cardStatementMonthKey: statement.monthKey || null,
              linkedBankTransactionId: transactionId,
            }
          : installment);
        const paidPrincipalCents = nextInstallments.length > 0
          ? nextInstallments.filter((installment) => ["paid", "cancelled"].includes(String(installment.status))).reduce((total, installment) => total + (installment.status === "paid" ? moneyToCents(installment.value) : 0), 0)
          : expenseAllocations.reduce((total, allocation) => total + moneyToCents(allocation.amount), 0);
        const expenseActualCents = moneyToCents(expense.totalValue);
        const fullyPaid = nextInstallments.length === 0 || nextInstallments.every((installment) => ["paid", "cancelled"].includes(String(installment.status)));
        const lineSummary = calculateFinancialObligationSummary({
          forecastAmountCents: expense.provisionedValue == null ? null : moneyToCents(expense.provisionedValue),
          actualAmountCents: expenseActualCents,
          paymentAllocations: paidPrincipalCents > 0 ? [{
            bankTransactionId: transactionId,
            expenseId: expenseSnapshot.id,
            principalAmountCents: paidPrincipalCents,
            cashAmountCents: paidPrincipalCents,
            status: "MATCHED",
          }] : [],
        });
        transaction.set(expenseSnapshot.ref, {
          ...(nextInstallments.length > 0 ? { installments: nextInstallments } : {}),
          ...(fullyPaid ? { status: "paid", paidAt } : { status: "partially_paid" }),
          paymentState: fullyPaid ? "paid" : "partially_paid",
          settlementScope: "CARD_LINE",
          latestCardStatementObligationId: obligationId,
          cardStatementObligationIds: FieldValue.arrayUnion(obligationId),
          settlementSummary: lineSummary,
          paidByCardStatement: true,
          cardStatementKey: statement.key || null,
          cardStatementId: statementId,
          linkedBankTransactionId: transactionId,
          linkedBankTransactionIds: FieldValue.arrayUnion(transactionId),
          updatedAt: now,
        }, { merge: true });
      }
      transaction.set(bankTransactionRef, {
        cardStatementId: statementId,
        obligationId,
        obligationPaymentLinkId: linkId,
        obligationPaymentId: paymentId,
        awaitingCardStatementReconciliation: false,
        updatedAt: now,
      }, { merge: true });
      transaction.set(financialDbAdmin.collection("financialObligations").doc(obligationId).collection("events").doc(`card_${safeKey(transactionId)}`), {
        workspaceId: actor.workspace_id,
        type: "CARD_STATEMENT_PAYMENT_MATCHED",
        obligationId,
        cardStatementId: statementId,
        bankTransactionId: transactionId,
        paymentId,
        linkId,
        actor: actorPayload,
        occurredAt: now,
      }, { merge: true });
      return { idempotent: false, obligationId, summary };
    });

    return NextResponse.json(result, { status: result.idempotent ? 200 : 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AppError) throw error;
    const message = "Falha ao conciliar a fatura.";
    return NextResponse.json({ error: message }, { status: message.includes("não encontrad") ? 404 : 400 });
  }
});
