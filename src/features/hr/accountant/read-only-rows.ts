import type { OnboardingProcess } from "@/types";

function civilDate(value: unknown) {
  if (typeof value !== "string") return "";
  const [year, month, day] = value.slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : "";
}

/** O que a pessoa informou, para conferir ao lado de cada arquivo. */
export function accountantReadOnlyRows(
  item: { id: string; kind: string },
  process: Pick<OnboardingProcess, "publicFormAnswers" | "candidateName" | "asoWorkflow">,
): [string, string][] {
  const answers = (process.publicFormAnswers ?? {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  if (item.kind === "aso") {
    const appointment = process.asoWorkflow?.appointment;
    return [
      ["Nome", text(answers.fullName) || text(process.candidateName)],
      ["Data do exame", civilDate(appointment?.date)],
      ["Situação", process.asoWorkflow?.asoDocument?.status === "approved" ? "Aprovado pelo RH" : "Aguardando"],
    ];
  }
  if (item.id === "identity_document") return [["Nome completo", text(answers.fullName)], ["CPF", text(answers.cpf)]];
  if (item.id === "civil_certificate") return [["Estado civil informado", text(answers.maritalStatus)]];
  const child = /^child_(\d+)_/.exec(item.id);
  if (child) {
    const children = Array.isArray(answers.children) ? (answers.children as Record<string, unknown>[]) : [];
    const entry = children[Number(child[1]) - 1];
    return entry ? [["Nome do filho", text(entry.name)], ["Data de nascimento", civilDate(entry.birthDate) || text(entry.birthDate)]] : [];
  }
  return [];
}
