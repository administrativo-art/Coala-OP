import type { ClosingPhase } from "./closing-progress";

/**
 * Etapas de cada pessoa depois do mês fechado, a partir da situação que o servidor já calcula. Liberação e retorno só se
 * separam quando o servidor informa se há entrega ao contador na versão fechada; sem essa informação, aparecem juntos.
 */
export const CLOSING_STAGES = [
  { key: "accountant", title: "Liberar ao contador", step: "Etapa 4 de 7" },
  { key: "returned", title: "Retorno do contador", step: "Etapa 5 de 7" },
  { key: "return", title: "Contador e retorno", step: "Etapas 4 e 5 de 7" },
  { key: "signature", title: "Assinatura", step: "Etapa 6 de 7" },
  { key: "done", title: "Concluídas", step: "Aguarda o fechamento geral" },
  { key: "unknown", title: "Etapa não informada", step: "" },
] as const;
export type ClosingStageKey = (typeof CLOSING_STAGES)[number]["key"];

const STAGE_OF: Record<ClosingPhase, ClosingStageKey> = {
  awaiting_payslip: "return", awaiting_review: "return", divergent: "return", stale: "return", identity_pending: "return",
  // Sem acesso à conferência, o servidor não diz em que etapa o pacote ainda não enviado está.
  restricted: "unknown",
  ready: "signature", missing_contact: "signature", sending: "signature", awaiting_signature: "signature", overdue: "signature", refused: "signature", send_failed: "signature",
  signed: "done",
};

export function closingStage(phase: ClosingPhase | null | undefined, released?: boolean | null) {
  const base = phase ? STAGE_OF[phase] : "unknown";
  // Divergência só existe depois de um retorno conferido; nas demais, vale o que o servidor disse sobre a entrega.
  const key = base !== "return" || typeof released !== "boolean" ? base : released || phase === "divergent" ? "returned" : "accountant";
  return CLOSING_STAGES.find((stage) => stage.key === key)!;
}

/** Texto da etapa da pessoa aberta. Com o fechamento geral concluído, quem assinou não aguarda mais nada. */
export const closingStageStep = (phase: ClosingPhase, finalized: boolean, released?: boolean | null) =>
  phase === "signed" && finalized ? "Fechamento geral concluído" : closingStage(phase, released).step;

/** Agrupa a lista na ordem das etapas, sem etapa vazia. */
export function groupByClosingStage<T>(people: T[], phaseOf: (person: T) => ClosingPhase | null | undefined, releasedOf: (person: T) => boolean | null | undefined = () => undefined) {
  return CLOSING_STAGES.map((stage) => ({ stage, people: people.filter((person) => closingStage(phaseOf(person), releasedOf(person)).key === stage.key) }))
    .filter((group) => group.people.length);
}
