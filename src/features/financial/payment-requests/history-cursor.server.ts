import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { resolvePaymentDataKey } from "../beneficiaries/security.server";

const cursorSchema = z.object({ createdAt: z.string().datetime(), id: z.string().min(1).max(250).regex(/^[^/]+$/) }).strict();
export type PaymentRequestCursor = z.infer<typeof cursorSchema>;
type CursorScope = { workspaceId: string; from?: string; to?: string };

function associatedData(scope: CursorScope) {
  return Buffer.from(JSON.stringify(["payment-request-history-v1", scope.workspaceId, scope.from ?? null, scope.to ?? null]));
}

export function sealHistoryCursor(cursor: PaymentRequestCursor, scope: CursorScope) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", resolvePaymentDataKey(), iv);
  cipher.setAAD(associatedData(scope));
  const contents = Buffer.concat([cipher.update(JSON.stringify(cursor), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), contents]).toString("base64url");
}

export function parseHistoryCursor(token: string, scope: CursorScope) {
  const key = resolvePaymentDataKey();
  try {
    const contents = Buffer.from(token, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key, contents.subarray(0, 12));
    decipher.setAAD(associatedData(scope));
    decipher.setAuthTag(contents.subarray(12, 28));
    const payload = Buffer.concat([decipher.update(contents.subarray(28)), decipher.final()]);
    const result = cursorSchema.safeParse(JSON.parse(payload.toString("utf8")));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}
