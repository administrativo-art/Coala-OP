import assert from "node:assert/strict";
import test from "node:test";
import { onboardingCtpsMissing } from "../../../src/lib/hr/onboarding-ctps";
import { keptOnboardingEmail } from "../../../src/lib/hr/onboarding-public-link";
import { redactOnboardingProcess } from "../../../src/features/hr/onboarding/process-redaction.server";

const admin = { isDefaultAdmin: true, permissions: {} } as unknown as Parameters<typeof redactOnboardingProcess>[1];

test("o link de pessoa física não chega ao RH, nem ao administrador; o de PJ continua", () => {
  const person = redactOnboardingProcess({ employmentRelationshipType: "clt", publicToken: "segredo" }, admin);
  assert.equal("publicToken" in person, false);
  assert.equal(person.hasPublicLink, true);
  assert.equal(redactOnboardingProcess({ employmentRelationshipType: "pj", publicToken: "segredo" }, admin).publicToken, "segredo");
  assert.equal(redactOnboardingProcess({ employmentRelationshipType: "clt" }, admin).hasPublicLink, false);
});

test("sem acesso a dados sensíveis, a CTPS preenchida não aparece como faltando", () => {
  const flags = { view: false, manage: false, review: false, generate: false, send: false, publish: false };
  const limited = { isDefaultAdmin: false, permissions: { hr: { formalization: {
    view: false, onboarding: flags, aso: flags, accountant: flags, documents: flags, consents: flags, sensitiveData: flags,
    companyDocuments: flags, templates: flags, signatures: flags,
  } } } } as unknown as Parameters<typeof redactOnboardingProcess>[1];
  const seen = redactOnboardingProcess({ employmentRelationshipType: "clt", publicFormAnswers: { ctpsNumber: "1", ctpsSeries: "2" } }, limited);
  assert.equal((seen.publicFormAnswers as Record<string, unknown>).ctpsNumber, undefined);
  assert.equal(seen.ctpsMissing, false);
  assert.equal(onboardingCtpsMissing(seen), false);
});

test("salvar o candidato não troca o e-mail que recebe o link", () => {
  assert.equal(keptOnboardingEmail("pessoa@example.test", "outro@example.test"), "pessoa@example.test");
  assert.equal(keptOnboardingEmail(null, undefined, "antes@example.test"), "antes@example.test");
  assert.equal(keptOnboardingEmail("", null), null);
});
