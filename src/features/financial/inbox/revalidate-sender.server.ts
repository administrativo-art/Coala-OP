import "server-only";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { retrieveReceivedEmail } from "./ingest.server";
import { resendSenderMailbox } from "./resend-mailbox";
import { financialInboxSenderAuthentication } from "./triage-policy";

function revalidatableSource(snapshot: FirebaseFirestore.DocumentSnapshot, workspaceId: string) {
  if (!snapshot.exists || snapshot.get("workspaceId") !== workspaceId || snapshot.get("provider") !== "resend"
    || snapshot.get("status") === "ignored" || snapshot.get("status") === "archived"
    || snapshot.get("rawArchiveOperation") || snapshot.get("documentAnalysisOperation")) return null;

  const providerEmailId: unknown = snapshot.get("providerEmailId");
  const fromAddress: unknown = snapshot.get("fromAddress");
  const senderDomain: unknown = snapshot.get("senderDomain");
  const messageId: unknown = snapshot.get("messageId");
  const status: unknown = snapshot.get("senderAuthentication.status");
  const hasProviderResult = snapshot.get("senderAuthentication.source") === "resend";
  if ((hasProviderResult && (status === "pass" || status === "fail"))
    || typeof providerEmailId !== "string" || !providerEmailId
    || typeof fromAddress !== "string" || typeof senderDomain !== "string"
    || !fromAddress.endsWith("@" + senderDomain)) return null;

  return { providerEmailId, fromAddress, senderDomain, messageId, inconclusive: hasProviderResult && status === "unknown" };
}

export async function revalidateFinancialInboxSender(id: string, workspaceId: string) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) return;

  const reference = financialDbAdmin.collection("financialInboxMessages").doc(id);
  const source = revalidatableSource(await reference.get(), workspaceId);
  if (!source) return;

  const received = await retrieveReceivedEmail(source.providerEmailId, apiKey).catch(() => null);
  const mailbox = resendSenderMailbox(received?.from);
  if (!received || received.id !== source.providerEmailId
    || mailbox?.address !== source.fromAddress || mailbox.domain !== source.senderDomain
    || (source.messageId && (typeof received.message_id !== "string" || received.message_id.trim() !== source.messageId))) return;

  const senderAuthentication = financialInboxSenderAuthentication(received.authentication?.dmarc, mailbox.domain);
  await financialDbAdmin.runTransaction(async (transaction) => {
    const current = revalidatableSource(await transaction.get(reference), workspaceId);
    if (!current || current.providerEmailId !== source.providerEmailId || current.fromAddress !== source.fromAddress
      || current.senderDomain !== source.senderDomain || current.messageId !== source.messageId
      || (current.inconclusive && senderAuthentication.status === "unknown")) return;
    transaction.update(reference, { senderAuthentication, updatedAt: new Date().toISOString() });
  });
}
