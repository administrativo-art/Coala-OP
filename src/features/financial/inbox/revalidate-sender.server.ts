import "server-only";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { retrieveReceivedEmail } from "./ingest.server";
import { extractEmailAddress } from "./parser";
import { financialInboxSenderAuthentication } from "./triage-policy";

export async function revalidateFinancialInboxSender(id: string, workspaceId: string) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return;

  const reference = financialDbAdmin.collection("financialInboxMessages").doc(id);
  const snapshot = await reference.get();
  const providerEmailId: unknown = snapshot.get("providerEmailId");
  const fromAddress: unknown = snapshot.get("fromAddress");
  const senderDomain: unknown = snapshot.get("senderDomain");
  const messageId: unknown = snapshot.get("messageId");
  if (!snapshot.exists || snapshot.get("workspaceId") !== workspaceId || snapshot.get("provider") !== "resend"
    || snapshot.get("senderAuthentication.source") === "resend"
    || snapshot.get("status") === "ignored" || snapshot.get("status") === "archived"
    || snapshot.get("rawArchiveOperation") || snapshot.get("documentAnalysisOperation")
    || typeof providerEmailId !== "string" || !providerEmailId
    || typeof fromAddress !== "string" || typeof senderDomain !== "string"
    || !fromAddress.endsWith("@" + senderDomain)) return;

  // Check the result for the same provider record and sender before updating the archived message.
  const received = await retrieveReceivedEmail(providerEmailId, apiKey).catch(() => null);
  if (!received || received.id !== providerEmailId || typeof received.from !== "string"
    || extractEmailAddress(received.from) !== fromAddress
    || (messageId && received.message_id?.trim() !== messageId)) return;

  const senderAuthentication = financialInboxSenderAuthentication(received.authentication?.dmarc, senderDomain);
  await financialDbAdmin.runTransaction(async (transaction) => {
    const current = await transaction.get(reference);
    if (!current.updateTime || !snapshot.updateTime?.isEqual(current.updateTime)) return;
    transaction.update(reference, { senderAuthentication, updatedAt: new Date().toISOString() });
  });
}
