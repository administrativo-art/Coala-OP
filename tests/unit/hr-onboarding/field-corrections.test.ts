import assert from "node:assert/strict";
import test from "node:test";

import { missingAccountantPrerequisites, onboardingIdentityReadyForClinic } from "../../../src/features/hr/accountant/workflow";
import { onboardingReturnReason } from "../../../src/lib/hr/employee-document-options";
import { planOnboardingDocumentReturn } from "../../../src/lib/hr/onboarding-document-return";
import { DEFAULT_ONBOARDING_DOCUMENTS, instantiateOnboardingDocuments } from "../../../src/lib/recruitment-onboarding";
import {
  correctionFieldValues,
  correctionsAfterFullSubmission,
  correctionValuesError,
  mergeCorrectionValues,
  onboardingCorrectionFields,
  onboardingFieldCorrectionsPending,
  requestedCorrectionFields,
  upsertFieldCorrection,
} from "../../../src/lib/hr/onboarding-field-corrections";

const answers = {
  fullName: "Pessoa Sintética",
  cpf: "000.000.000-00",
  pixKey: "antiga@example.test",
  ctpsNumber: "1", ctpsSeries: "2",
  children: [{ name: "Primeiro", birthDate: "2020-01-02" }, { name: "Segundo", birthDate: "2022-03-04" }],
};
const fields = onboardingCorrectionFields(answers, "clt");
const pick = (...ids: string[]) => fields.filter(field => ids.includes(field.id));

test("só os campos pedidos mudam; o resto continua como a pessoa enviou", () => {
  const merged = mergeCorrectionValues(answers, pick("pix", "child_2_name"), {
    pix: { pixKey: "nova@example.test", cpf: "111.111.111-11" },
    child_2_name: { name: "Corrigido" },
    fullName: { fullName: "Outra Pessoa" },
  });
  assert.equal(merged.pixKey, "nova@example.test");
  assert.equal(merged.cpf, answers.cpf);
  assert.equal(merged.fullName, answers.fullName);
  assert.deepEqual((merged.children as Array<{ name: string }>).map(child => child.name), ["Primeiro", "Corrigido"]);
  assert.deepEqual(correctionFieldValues(pick("child_2_name")[0], merged), { name: "Corrigido" });
});

test("campo obrigatório pedido não volta vazio", () => {
  assert.match(correctionValuesError(pick("pix"), { pixKey: " " }) ?? "", /Chave PIX/);
  assert.match(correctionValuesError(pick("cpf"), { cpf: "123" }) ?? "", /11 dígitos/);
  assert.equal(correctionValuesError(pick("notes"), { notes: "" }), null);
});

test("devolução leva junto documentos e campos marcados, sem repetir a CTPS", () => {
  const entries = ["pix", "ctps"].reduce(
    (list, id) => upsertFieldCorrection(list, { id, reason: "Informação incorreta", note: null, actorId: "rh", now: "2026-12-30T12:00:00.000Z" }),
    [] as ReturnType<typeof upsertFieldCorrection>,
  );
  const process = {
    employmentRelationshipType: "clt", currentStage: "document_review", status: "in_progress",
    publicFormSubmittedAt: "2026-12-29T12:00:00.000Z", publicFormAnswers: { ...answers, ctpsNumber: "", ctpsSeries: "" },
    documents: [{ id: "pis", label: "PIS / NIS", status: "approved", required: true }],
    fieldCorrections: entries,
  };
  const plan = planOnboardingDocumentReturn(process, () => "token-sintetico", new Date("2026-12-30T13:00:00.000Z"));
  assert.ok(plan);
  assert.deepEqual(plan.items, ["Chave PIX", "Carteira de Trabalho"]);
  assert.deepEqual((plan.update.fieldCorrections as Array<{ status: string }>).map(entry => entry.status), ["requested", "requested"]);
});

test("campo marcado segura o contador; identidade segura a clínica", () => {
  assert.equal(onboardingFieldCorrectionsPending({ currentStage: "document_review", fieldCorrections: [{ id: "pix", status: "answered" }] }), true);
  assert.equal(onboardingFieldCorrectionsPending({ currentStage: "accountant", fieldCorrections: [{ id: "pix", status: "answered" }] }), false);
  assert.ok(missingAccountantPrerequisites({ documents: [], asoApproved: true, fieldCorrectionsPending: true }).includes("conferência dos campos corrigidos"));

  // Documento do modelo padrão, para o teste não depender de um identificador inventado.
  const identity = (status: string) => ({
    documents: instantiateOnboardingDocuments(DEFAULT_ONBOARDING_DOCUMENTS, []).map(document => document.id === "identity_document" ? { ...document, status } : document),
  });
  assert.equal(onboardingIdentityReadyForClinic(identity("received")), false);
  assert.equal(onboardingIdentityReadyForClinic(identity("rejected")), false);
  assert.equal(onboardingIdentityReadyForClinic({ documents: [] }), false);
  assert.equal(onboardingIdentityReadyForClinic({ documents: [], processKind: "termination_aso" }), true);
  assert.equal(onboardingIdentityReadyForClinic(identity("approved")), true);
  assert.equal(onboardingIdentityReadyForClinic({ ...identity("approved"), fieldCorrections: [{ id: "cpf", status: "requested" }] }), false);
});

test("a pessoa lê o texto escrito para ela, nunca a nota interna antiga", () => {
  assert.equal(onboardingReturnReason({ status: "rejected", note: "anotação interna", personNote: "Envie o verso." }), "Envie o verso.");
  assert.doesNotMatch(onboardingReturnReason({ status: "rejected", note: "anotação interna" }), /anotação/);
});

test("IR do filho pede o CPF junto, sem repetir quando o CPF já foi pedido", () => {
  const entry = (id: string) => ({ id, status: "requested", reason: null, note: null, markedAt: null, markedBy: null });
  const inputs = (ids: string[]) => requestedCorrectionFields({ publicFormAnswers: answers, fieldCorrections: ids.map(entry) })
    .find(item => item.field.id === "child_1_incomeTaxDependent")!.field.inputs.map(input => input.key);
  assert.deepEqual(inputs(["child_1_incomeTaxDependent"]), ["incomeTaxDependent", "cpf"]);
  assert.deepEqual(inputs(["child_1_incomeTaxDependent", "child_1_cpf"]), ["incomeTaxDependent"]);
});

test("formulário reenviado inteiro não deixa marcação presa a um filho que saiu", () => {
  const entry = (id: string) => ({ id, status: "requested", reason: null, note: null, markedAt: null, markedBy: null });
  const after = correctionsAfterFullSubmission({ fieldCorrections: [entry("pix"), entry("child_2_name")] }, "2026-12-30T15:00:00.000Z");
  assert.deepEqual(after.map(item => [item.id, item.status]), [["pix", "answered"]]);
});
