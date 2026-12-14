import type { Candidate, JobRole } from "@/types";

export const bankStages = [
  "pending",
  "aligned",
  "question",
  "reserve",
  "review",
  "discarded",
] as const;
export type BankStage = (typeof bankStages)[number];
export const bankLabels: Record<BankStage, string> = {
  pending: "A avaliar",
  aligned: "Com aderência",
  question: "Em dúvida",
  reserve: "Reserva aprovada",
  review: "Em avaliação",
  discarded: "Descartados",
};
export const viabilityLevels = [
  "A confirmar",
  "Compatível",
  "Incompatível",
] as const;
export const fitLevels = [
  "A avaliar",
  "Atende",
  "Atende parcialmente",
  "Precisa desenvolver",
] as const;
export type Assessment = {
  viability: (typeof viabilityLevels)[number];
  fit: (typeof fitLevels)[number];
};
export type BankEvent = {
  stage: BankStage;
  assessment?: Assessment;
  at: string;
  actor: string;
  note: string;
  openingId: string | null;
};
export type BankDecision = {
  stage: BankStage;
  revision: number;
  history: BankEvent[];
  openingId: string | null;
};
export type BankSubmission = Pick<
  Candidate,
  "formAnswers" | "formQuestionSnapshot" | "recruitmentScore"
> & { submittedAt: string; unitPreference?: string | null };
export function belongsToRole(
  c: Candidate,
  role: Pick<JobRole, "id" | "name" | "publicTitle">,
) {
  if (
    c.bankSubmissions?.[role.id] ||
    c.bankDecisions?.[role.id] ||
    c.jobRoleId === role.id
  )
    return true;
  const preference = c.talentPool?.rolePreference;
  if (!preference) return false;
  const labels = preference.split(",").map((value) =>
    value
      .trim()
      .replace(/^Cargo\s*·\s*/i, "")
      .toLocaleLowerCase("pt-BR"),
  );
  return [role.name, role.publicTitle].some(
    (value) => value && labels.includes(value.toLocaleLowerCase("pt-BR")),
  );
}
export function decisionFor(c: Candidate, roleId: string): BankDecision {
  return (
    c.bankDecisions?.[roleId] ?? {
      stage:
        (c.jobRoleId === roleId || c.jobRoleId === "talent_pool") &&
        (c.status === "rejected" || c.status === "withdrawn")
          ? "discarded"
          : "pending",
      revision: 0,
      history: [],
      openingId: null,
    }
  );
}
export function addDecision(
  previous: BankDecision,
  event: BankEvent,
): BankDecision {
  return {
    stage: event.stage,
    revision: previous.revision + 1,
    openingId: event.openingId,
    history: [...previous.history, event],
  };
}
