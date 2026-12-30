import { onboardingCorrectionFields, readFieldCorrections } from "@/lib/hr/onboarding-field-corrections";
import type { OnboardingProcess } from "@/types";

export type DataStageEvent = { at: string; text: string; failed?: boolean };

/** Acontecimentos do link e das mensagens, lidos do próprio processo. Mais recente primeiro. */
export function dataStageHistory(process: OnboardingProcess): DataStageEvent[] {
  const events: DataStageEvent[] = [];
  const add = (at: unknown, text: string, failed = false) => {
    if (typeof at === "string" && at) events.push({ at, text, ...(failed ? { failed } : {}) });
  };

  add(process.createdAt, "Integração criada");
  const link = process.publicLinkEmail;
  if (link) add(link.at, link.status === "failed" ? `E-mail do link não entregue${link.recipient ? ` para ${link.recipient}` : ""}` : `Link enviado por e-mail${link.recipient ? ` para ${link.recipient}` : ""}`, link.status === "failed");
  add(process.publicFormSubmittedAt, "Formulário e documentos enviados pela pessoa");
  const devolution = process.documentResubmissionEmail;
  if (devolution) add(devolution.at, devolution.status === "failed" ? "E-mail da devolução não entregue" : "E-mail da devolução enviado", devolution.status === "failed");

  const labels = new Map(onboardingCorrectionFields(process.publicFormAnswers, process.employmentRelationshipType).map(field => [field.id, field.label]));
  for (const entry of readFieldCorrections(process)) {
    const label = labels.get(entry.id) ?? entry.id;
    add(entry.markedAt, `Campo marcado para correção: ${label}`);
    add(entry.requestedAt, `Correção pedida à pessoa: ${label}`);
    add(entry.answeredAt, `Pessoa reenviou: ${label}`);
  }
  add(process.publicTokenClosedAt, "Link encerrado");

  return events.sort((a, b) => b.at.localeCompare(a.at));
}
