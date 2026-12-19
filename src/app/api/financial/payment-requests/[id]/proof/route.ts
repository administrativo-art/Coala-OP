import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getStorage } from "firebase-admin/storage";

import { paymentRequestSensitiveEnforcer } from "@/features/financial/payment-requests/sensitive-action-access.server";
import { adminApp } from "@/lib/firebase-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";
import { AppError } from "@/lib/observability/app-error";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";

export const runtime = "nodejs";

const contract = defineSecurityContract({
  schemaVersion: 1, id: "financial.payment-requests.proof", version: 1,
  surface: { method: "GET", path: "/api/financial/payment-requests/[id]/proof" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "financial.payment-requests.view-proof" },
  resourceScope: { kind: "unit" }, additionalGuarantees: ["workspace-scoped"],
  input: { kind: "none" }, effects: { mode: "read", audit: "none" }, errorExposure: "sanitized",
});

function proofUnavailable() {
  return new AppError({ code: "PAYMENT_PROOF_NOT_FOUND", kind: "NOT_FOUND", safeMessage: "Comprovante ainda não disponível." });
}

export const GET = secureRoute({
  contract, enforcer: paymentRequestSensitiveEnforcer(contract, "viewProof"),
}, async ({ security: { resource: payment } }) => {
  const path = `financial/payment-proofs/${payment.id}/comprovante-pagamento.pdf`;
  if (payment.proofStoragePath !== path) throw proofUnavailable();

  const { proofGeneration, proofSha256 } = payment;
  const pinned = proofGeneration != null || proofSha256 != null;
  if (pinned && (!/^[1-9][0-9]*$/.test(proofGeneration ?? "") || !/^[a-f0-9]{64}$/.test(proofSha256 ?? ""))) {
    throw proofUnavailable();
  }
  const file = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket)
    .file(path, pinned ? { generation: proofGeneration } : undefined);
  const [contents] = await file.download();
  if (pinned && createHash("sha256").update(contents).digest("hex") !== proofSha256) throw proofUnavailable();
  return new NextResponse(new Uint8Array(contents), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="Comprovante de pagamento.pdf"',
      "Cache-Control": "private, no-store",
    },
  });
});
