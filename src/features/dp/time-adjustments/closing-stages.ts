import type { ClosingPhase } from "./closing-progress";

/**
 * Etapas de cada pessoa depois do mês fechado, a partir da situação que o servidor já calcula. O servidor não informa
 * se a pessoa foi liberada ao contador, por isso liberação e retorno aparecem juntos.
 */
export const CLOSING_STAGES = [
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

export const closingStage = (phase: ClosingPhase | null | undefined) => CLOSING_STAGES.find((stage) => stage.key === (phase ? STAGE_OF[phase] : "unknown"))!;

/** Texto da etapa da pessoa aberta. Com o fechamento geral concluído, quem assinou não aguarda mais nada. */
export const closingStageStep = (phase: ClosingPhase, finalized: boolean) =>
  phase === "signed" && finalized ? "Fechamento geral concluído" : closingStage(phase).step;

/** Agrupa a lista na ordem das etapas, sem etapa vazia. */
export function groupByClosingStage<T>(people: T[], phaseOf: (person: T) => ClosingPhase | null | undefined) {
  return CLOSING_STAGES.map((stage) => ({ stage, people: people.filter((person) => closingStage(phaseOf(person)).key === stage.key) }))
    .filter((group) => group.people.length);
}
