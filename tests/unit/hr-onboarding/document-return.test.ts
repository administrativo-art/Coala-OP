import assert from "node:assert/strict";
import test from "node:test";
import { onboardingActionRequiresSameVersion } from "../../../src/lib/hr/onboarding-mutation-guard";
import { onboardingResubmissionOpen } from "../../../src/lib/hr/onboarding-public-link";
import { planOnboardingDocumentReturn } from "../../../src/lib/hr/onboarding-document-return";

const now = new Date("2026-12-29T20:00:00.000Z");
const doc = (id: string, status: string, required = true) => ({ id, label: id, status, required });
const submitted = {
  publicFormSubmittedAt: "2026-12-29T18:49:00.000Z",
  currentStage: "document_review",
  employmentRelationshipType: "clt",
  publicToken: "token-do-primeiro-envio",
  publicTokenClosedAt: "2026-12-29T18:49:00.000Z",
  publicFormAnswers: {},
  documents: [
    doc("identity_document", "approved"), doc("ctps", "rejected"), doc("pis", "rejected"),
    doc("address_proof", "rejected"), doc("cnh", "pending", false),
  ],
};

test("devolve só o que falta, pede número e série e abre um link novo", () => {
  const plan = planOnboardingDocumentReturn(submitted, () => "token-novo", now)!;
  assert.deepEqual(plan.update.documentResubmissionIds, ["pis", "address_proof"]);
  assert.equal(plan.update.publicToken, "token-novo");
  assert.equal(plan.items.at(-1), "Número e série da Carteira de Trabalho");
});

test("com o link de devolução aberto, mantém o endereço e renova o prazo", () => {
  const open = {
    ...submitted, publicToken: "token-aberto", publicTokenClosedAt: null,
    publicTokenExpiresAt: "2026-12-30T20:00:00.000Z", documentResubmissionIds: ["pis"],
  };
  const plan = planOnboardingDocumentReturn(open, () => "token-novo", now)!;
  assert.equal(plan.update.publicToken, "token-aberto");
  assert.ok(Date.parse(String(plan.update.publicTokenExpiresAt)) > Date.parse(open.publicTokenExpiresAt));
});

test("não devolve quando nada falta", () => {
  const complete = { ...submitted, documents: [doc("pis", "approved")], publicFormAnswers: { ctpsNumber: "1234567", ctpsSeries: "8909" } };
  assert.equal(planOnboardingDocumentReturn(complete, () => "x", now), null);
});

test("quando só faltam número e série, devolve pedindo a CTPS", () => {
  const plan = planOnboardingDocumentReturn({ ...submitted, documents: [doc("pis", "approved")] }, () => "token-ctps", now)!;
  assert.deepEqual(plan.update.documentResubmissionIds, []);
  assert.deepEqual(plan.items, ["Número e série da Carteira de Trabalho"]);
  const open = { ...submitted, documents: [doc("pis", "approved")], publicToken: "token-ctps", publicTokenClosedAt: null,
    publicTokenExpiresAt: "2026-12-30T20:00:00.000Z", documentResubmissionIds: [] };
  assert.equal(onboardingResubmissionOpen(open, now), true);
  assert.equal(onboardingResubmissionOpen({ ...open, publicFormAnswers: { ctpsNumber: "1", ctpsSeries: "2" } }, now), false);
});

test("criar o usuário não é barrado pela própria gravação no processo", () => {
  assert.equal(onboardingActionRequiresSameVersion("create_collaborator"), false);
  assert.equal(onboardingActionRequiresSameVersion("document_status"), true);
  assert.equal(onboardingActionRequiresSameVersion("allow_document_resubmission"), true);
});
