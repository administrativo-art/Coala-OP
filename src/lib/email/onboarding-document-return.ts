import "server-only";

import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { onboardingObjectKey } from "@/lib/hr/onboarding-upload-scope.server";
import { reportSystemError } from "@/lib/observability/reporter";

import { EMAIL_SENDERS, sendEmail } from "./resend";
import { renderCandidateLinkEmail, renderDocumentReturnEmail } from "./first-access-template";

const PUBLIC_ONBOARDING_URL = "https://vagas.coalashakes.com/onboarding";

type LinkEmailResult = { status: "accepted" | "failed"; communicationId: string | null };
type LinkEmailInput = {
  onboardingId: string;
  subjectKeys: string[];
  recipient: string;
  candidateName: string;
  token: string;
  expiresAt: string;
};

const publicUrl = (token: string) => `${PUBLIC_ONBOARDING_URL}/${encodeURIComponent(token)}`;
const deadlineLabel = (value: string) => new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Belem", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
}).format(new Date(value));

/** Não lança: a ação do RH já está gravada e o e-mail pode ser reenviado. */
async function deliver(input: LinkEmailInput, message: {
  documentId: string; category: string; subject: string; code: string; operation: string; html: string; text: string;
}): Promise<LinkEmailResult> {
  const ref = hrDbAdmin.collection("emailCommunications").doc(message.documentId);
  const now = new Date().toISOString();
  try {
    await ref.set({
      onboardingId: input.onboardingId,
      subjectKeys: input.subjectKeys,
      category: message.category,
      recipient: input.recipient,
      sender: EMAIL_SENDERS.formalization,
      subject: message.subject,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    }, { merge: true });
    const result = await sendEmail({ from: EMAIL_SENDERS.formalization, to: input.recipient, subject: message.subject, html: message.html, text: message.text });
    await ref.set({ status: "accepted", providerId: result.id, acceptedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, { merge: true });
    return { status: "accepted", communicationId: ref.id };
  } catch (error) {
    reportSystemError({ error, source: "hr-onboarding", operation: message.operation, kind: "TRANSIENT_EXTERNAL", code: message.code });
    await ref.set({ status: "failed", updatedAt: new Date().toISOString() }, { merge: true }).catch(() => undefined);
    return { status: "failed", communicationId: ref.id };
  }
}

/** Avisa a pessoa sobre a devolução. */
export async function sendOnboardingDocumentReturnEmail(input: LinkEmailInput & { items: string[] }): Promise<LinkEmailResult> {
  if (!input.recipient.includes("@")) return { status: "failed", communicationId: null };
  const deadline = deadlineLabel(input.expiresAt), actionUrl = publicUrl(input.token);
  return deliver(input, {
    documentId: `${input.onboardingId}_document_return_${onboardingObjectKey(`${input.token}:${input.expiresAt}`).slice(0, 24)}`,
    category: "onboarding_document_return",
    subject: "Coala Shakes: precisamos de alguns ajustes",
    operation: "document_return_email",
    code: "ONBOARDING_RETURN_EMAIL_FAILED",
    html: renderDocumentReturnEmail({ candidateName: input.candidateName, items: input.items, deadlineLabel: deadline, actionUrl }),
    text: [
      `Olá, ${input.candidateName}!`,
      "",
      "Para continuar a sua formalização, precisamos que você envie ou corrija:",
      ...input.items.map(item => `- ${item}`),
      "",
      `O motivo de cada item aparece no link: ${actionUrl}`,
      `Link individual disponível até ${deadline}. Não compartilhe este e-mail.`,
    ].join("\n"),
  });
}

/** Convite reenviado pelo RH ou correção de nome/CPF liberada: o link só chega por aqui. */
export async function sendOnboardingLinkEmail(input: LinkEmailInput & { kind: "invite" | "correction" }): Promise<LinkEmailResult> {
  if (!input.recipient.includes("@")) return { status: "failed", communicationId: null };
  const deadline = deadlineLabel(input.expiresAt), actionUrl = publicUrl(input.token);
  const correction = input.kind === "correction";
  const subject = correction ? "Coala Shakes: corrija seu nome ou CPF" : "Coala Shakes: seu link de formalização";
  const intro = correction
    ? "Liberamos a correção de nome e CPF no seu formulário."
    : "Este é o seu link para preencher a formalização. O que você já salvou continua lá.";
  return deliver(input, {
    // Cada reenvio é um registro novo.
    documentId: `${input.onboardingId}_public_link_${onboardingObjectKey(`${input.token}:${Date.now()}`).slice(0, 24)}`,
    category: "onboarding_public_link",
    subject,
    operation: "public_link_email",
    code: "ONBOARDING_LINK_EMAIL_FAILED",
    html: renderCandidateLinkEmail({ title: correction ? "Correção liberada" : "Sua formalização", candidateName: input.candidateName, intro, buttonLabel: "Abrir formulário", deadlineLabel: deadline, actionUrl }),
    text: [`Olá, ${input.candidateName}!`, "", intro, "", actionUrl, `Link individual disponível até ${deadline}. Não compartilhe este e-mail.`].join("\n"),
  });
}
