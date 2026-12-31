import "server-only";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { expenseBoletoAttachmentId } from "../payment-requests/expense-boleto";
import type { BarcodeBankPaymentRequest } from "../payment-requests/types";
import { financialInboxSettingsReference } from "./automation-settings.server";
import { archivedBoletoGenerationIsCurrent, verifyArchivedBoletoPdf } from "./existing-expense-boleto-proof.server";
import { hasReciprocalInboxStatementEvidence } from "./payment-evidence.server";
import { canCommitFinancialInboxAnalysis } from "./analysis-commit-policy";
import {
  currentExpenseBoletoTarget,
  EXISTING_EXPENSE_BOLETO_DEFAULT_STATUS,
  expenseBoletoStillMatches,
  inboxBoletoEvidenceAgrees,
  inboxBoletoResolutionConflicts,
  readCanonicalExpenseBoleto,
  storedInboxBoletoPdfs,
  storedInboxPdfHashes,
  type ExistingExpenseBoletoConfirmation,
} from "./existing-expense-boleto";
import { assessLinkedBoletoVersions } from "./linked-boleto-versions";
import { planFinancialInboxPaymentProjection } from "./payment-projection";
import { maskPaymentBarcode } from "./parser";
import { FINANCIAL_INBOX_RESOLUTION_VERSION, identifiedFinancialInboxResolution } from "./resolution-contract";
import { buildFinancialInboxSearchTerms, FINANCIAL_INBOX_SEARCH_INDEX_VERSION } from "./search-index";
import { hasVerifiedInboxSender, triageFinancialInboxMessage } from "./triage-policy";
import type { FinancialInboxMessage } from "./types";

type AnalysisEvidence = {
  claimId: string;
  expected: FinancialInboxMessage;
  message: FinancialInboxMessage;
};

type RecognitionParams = {
  messageId: string;
  workspaceId: string;
  actorId: string;
} & ({ confirmation: ExistingExpenseBoletoConfirmation; analysis?: never }
  | { confirmation?: never; analysis: AnalysisEvidence });

export async function recognizeExistingExpenseBoleto(params: RecognitionParams) {
  const { confirmation, analysis, workspaceId, actorId } = params;
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(params.messageId);
  const candidateScope = financialDbAdmin.collection("expenseBoletoAttachments").where("workspaceId", "==", workspaceId);
  const at = new Date().toISOString();
  return financialDbAdmin.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(messageRef);
    if (!snapshot.exists || snapshot.get("workspaceId") !== workspaceId) return { outcome: "not_found" } as const;
    const current = { ...snapshot.data(), id: snapshot.id } as FinancialInboxMessage;
    if (current.rawArchiveOperation
      || (analysis ? current.documentAnalysisOperation?.id !== analysis.claimId : current.documentAnalysisOperation)
      || (analysis && !canCommitFinancialInboxAnalysis(analysis.expected, current))) return { outcome: "message_conflict" } as const;

    const message = analysis?.message ?? current;
    const alreadyRecognized = current.paymentRequestSourceType === "expense_boleto";
    const previouslyIdentified = current.status === "identified" && current.resolution?.kind === "reminder";
    if (!alreadyRecognized && !previouslyIdentified && !EXISTING_EXPENSE_BOLETO_DEFAULT_STATUS.includes(current.status)) {
      return { outcome: "message_conflict" } as const;
    }
    const hashes = storedInboxPdfHashes(message);
    const files = storedInboxBoletoPdfs(message);
    if (hashes.length > 1) {
      const assessment = assessLinkedBoletoVersions(message, files);
      if (analysis && assessment === "needs_extraction") return { outcome: "needs_extraction" } as const;
      if (assessment !== "equivalent" || hashes.includes(null)) return { outcome: "ambiguous_evidence" } as const;
    }
    const usableHashes = hashes.filter((hash): hash is string => hash !== null);
    if (confirmation && !usableHashes.includes(confirmation.sha256)) return { outcome: "document_conflict" } as const;
    if (!usableHashes.length) return { outcome: "no_match" } as const;
    const archiveScope = "financial-inbox/" + workspaceId + "/" + message.id + "/";
    if (files.some(file => !file.storagePath?.startsWith(archiveScope) || file.storagePath.includes(".."))
      || (hashes.length === 1 && new Set(files.map(file => file.storagePath)).size !== 1)) {
      return { outcome: "ambiguous_evidence" } as const;
    }
    if (analysis) {
      const settings = await transaction.get(financialInboxSettingsReference(workspaceId));
      if (settings.get("mode") !== "document_identity") return { outcome: "manual_mode" } as const;
    }
    const byHash = usableHashes.length === 1
      ? await transaction.get(candidateScope.where("sha256", "==", usableHashes[0]).limit(2))
      : await transaction.get(candidateScope.where("sha256", "in", usableHashes).limit(2));
    if (byHash.size > 1) return { outcome: "ambiguous_evidence" } as const;
    const candidate = byHash.docs[0];
    if (!candidate) return { outcome: "no_match" } as const;
    const sha256 = candidate.get("sha256");
    if (confirmation && confirmation.sha256 !== sha256) return { outcome: "document_conflict" } as const;
    const matchingFiles = files.filter(file => file.sha256 === sha256);
    const incomingFile = matchingFiles[0];
    if (!incomingFile?.storagePath || new Set(matchingFiles.map(file => file.storagePath)).size !== 1) {
      return { outcome: "ambiguous_evidence" } as const;
    }
    const incoming = await verifyArchivedBoletoPdf(incomingFile.storagePath, sha256);
    if (!incoming) return { outcome: "document_conflict" } as const;

    const attachment = readCanonicalExpenseBoleto(candidate.data());
    if (!attachment || attachment.workspaceId !== workspaceId
      || candidate.id !== expenseBoletoAttachmentId(attachment.expenseId, attachment.installmentNumber)
      || attachment.sha256 !== sha256
      || (confirmation && (confirmation.expenseId !== attachment.expenseId
        || confirmation.installmentNumber !== (attachment.installmentNumber ?? null)
        || confirmation.sha256 !== attachment.sha256))) return { outcome: "document_conflict" } as const;

    const expense = (await transaction.get(financialDbAdmin.collection("expenses").doc(attachment.expenseId))).data();
    if (!expense || expense.workspaceId !== workspaceId) return { outcome: "expense_conflict" } as const;
    const installmentNumber = attachment.installmentNumber ?? null;
    const target = currentExpenseBoletoTarget(expense, installmentNumber);
    if (!target || (confirmation && target.paymentRequestId !== confirmation.paymentRequestId)) return { outcome: "expense_conflict" } as const;

    const requestSnapshot = await transaction.get(financialDbAdmin.collection("bankPaymentRequests").doc(target.paymentRequestId));
    if (!requestSnapshot.exists) return { outcome: "expense_conflict" } as const;
    const request = { ...requestSnapshot.data(), id: requestSnapshot.id } as BarcodeBankPaymentRequest;
    if (!expenseBoletoStillMatches({ attachment, expense, target, request })
      || !inboxBoletoEvidenceAgrees(current.classification, attachment, expense.supplier)
      || !inboxBoletoEvidenceAgrees(message.classification, attachment, expense.supplier)
      || inboxBoletoResolutionConflicts(current, attachment.expenseId, installmentNumber, request.id)
      || (current.obligationId && current.obligationId !== expense.obligationId)
      || (current.bankTransactionId && current.bankTransactionId !== request.interRequestId
        && current.bankTransactionId !== request.id)
      || (current.statementTransactionId && current.statementTransactionId !== request.statementTransactionId)) {
      return { outcome: "expense_conflict" } as const;
    }

    const proof = "pdf_sha256" as const;
    const canonical = await verifyArchivedBoletoPdf(candidate.get("storagePath"), attachment.sha256);
    if (!canonical) return { outcome: "document_conflict" } as const;
    const reciprocalStatementMatch = await hasReciprocalInboxStatementEvidence({
      transaction, request, expense, target, installment: installmentNumber != null,
    });
    const [incomingCurrent, canonicalCurrent] = await Promise.all([
      archivedBoletoGenerationIsCurrent(incoming),
      archivedBoletoGenerationIsCurrent(canonical),
    ]);
    if (!incomingCurrent || !canonicalCurrent) return { outcome: "document_conflict" } as const;

    const classification: FinancialInboxMessage["classification"] = {
      ...message.classification,
      financeLikely: true,
      marketingLikely: false,
      documentType: message.classification.documentType === "other" ? "charge" : message.classification.documentType,
      confidence: "high",
      barcode: attachment.barcode,
      barcodeMasked: maskPaymentBarcode(attachment.barcode),
      amountCents: attachment.amountCents,
      dueDate: attachment.dueDate,
      competence: attachment.competenceMonth,
    };
    const resolution = alreadyRecognized && current.resolution
      ? current.resolution
      : identifiedFinancialInboxResolution({
          kind: "reminder", targetType: "expense", targetId: attachment.expenseId, installmentNumber,
          financialState: "payment_prepared", mode: analysis ? "automatic" : "manual",
          confidence: "high", reasons: [proof], at, by: actorId,
        });
    const projection = planFinancialInboxPaymentProjection({
      message: { ...message, classification, resolution }, request, observedAt: at, reciprocalStatementMatch,
    });
    const result = {
      outcome: alreadyRecognized ? "already_applied" as const : "matched" as const,
      proof,
      expenseId: attachment.expenseId,
      installmentNumber,
      paymentRequestId: request.id,
      requestStatus: request.status,
      status: alreadyRecognized ? current.status : projection.patch.status,
      bankState: alreadyRecognized ? current.bankState ?? null : projection.patch.bankState,
      financialState: alreadyRecognized ? current.resolution?.financialState ?? null
        : (projection.patch.resolution as FinancialInboxMessage["resolution"])?.financialState ?? null,
    };
    if (confirmation?.dryRun || alreadyRecognized) return result;

    transaction.update(messageRef, {
      ...projection.patch,
      classification,
      triage: triageFinancialInboxMessage({
        classification, senderDomain: message.senderDomain, attachments: message.attachments,
        senderAuthenticated: hasVerifiedInboxSender(message),
      }),
      resolutionContractVersion: FINANCIAL_INBOX_RESOLUTION_VERSION,
      paymentRequestId: request.id,
      paymentRequestSourceType: "expense_boleto",
      statementTransactionId: reciprocalStatementMatch ? request.statementTransactionId ?? null : null,
      searchTerms: buildFinancialInboxSearchTerms({ ...message, classification }),
      searchIndexVersion: FINANCIAL_INBOX_SEARCH_INDEX_VERSION,
      searchIndexedAt: at,
      ...(analysis ? {
        attachments: message.attachments,
        archiveWarnings: message.archiveWarnings,
        linkResolution: message.linkResolution ?? null,
        documentAnalysisOperation: null,
      } : {}),
    });
    transaction.create(messageRef.collection("events").doc("existing-expense-boleto-recognized"), {
      type: "CHARGE_IDENTIFIED_AS_EXISTING",
      at,
      actorId,
      workspaceId,
      expenseId: attachment.expenseId,
      installmentNumber,
      paymentRequestId: request.id,
      proof,
      inboxGeneration: incoming.generation,
      canonicalGeneration: canonical.generation,
      status: result.status,
    });
    return result;
  }, { maxAttempts: 3 });
}
