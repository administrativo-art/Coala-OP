import assert from "node:assert/strict";
import test from "node:test";
import { applicableOnboardingDocuments, isOnboardingDocumentRequired } from "../../../src/features/hr/onboarding/document-applicability";
import { onboardingCtpsMissing, onboardingCtpsSuggestion, sanitizeCtpsNumber, sanitizeCtpsSeries } from "../../../src/lib/hr/onboarding-ctps";
import { DEFAULT_ONBOARDING_DOCUMENTS, mergeOnboardingDocumentModels } from "../../../src/lib/recruitment-onboarding";

const savedCtps = { id: "ctps", label: "Carteira de Trabalho (CTPS)", required: true, order: 2 };

test("não pede o anexo da CTPS, nem quando o cargo ou a função salvaram o modelo antigo", () => {
  const merged = mergeOnboardingDocumentModels([savedCtps], [savedCtps]);
  assert.equal(merged.some(document => document.id === "ctps"), false);
  assert.equal(DEFAULT_ONBOARDING_DOCUMENTS.some(document => document.id === "ctps"), false);
  assert.equal(merged.some(document => document.id === "pis"), true);
});

test("processo antigo não exige a CTPS e mantém só o arquivo que ainda vale", () => {
  assert.equal(isOnboardingDocumentRequired(savedCtps), false);
  const visible = (status: string) => applicableOnboardingDocuments([{ id: "ctps", status }], {}).length;
  assert.equal(visible("pending"), 0);
  assert.equal(visible("approved"), 1);
  assert.equal(visible("rejected"), 0);
});

test("número e série substituem o anexo para CLT e aprendiz", () => {
  assert.equal(sanitizeCtpsNumber(" 123.456-7 "), "123.456-7");
  assert.equal(sanitizeCtpsSeries("0001/ma"), "0001/ma");
  assert.equal(sanitizeCtpsSeries(" - "), "");
  assert.equal(sanitizeCtpsNumber("9".repeat(40)).length, 30);
  assert.equal(onboardingCtpsMissing({ employmentRelationshipType: "clt", publicFormAnswers: {} }), true);
  assert.equal(onboardingCtpsMissing({ employmentRelationshipType: "clt", publicFormAnswers: { ctpsNumber: "1234567", ctpsSeries: "8909" } }), false);
  assert.equal(onboardingCtpsMissing({ employmentRelationshipType: "internship", publicFormAnswers: {} }), false);
  assert.equal(onboardingCtpsMissing({ employmentRelationshipType: "pj" }), false);
});

test("sugestão da CTPS vem da leitura do anexo antigo e fica vazia sem leitura", () => {
  const documents = [{ id: "ctps", status: "rejected", extractedFields: { ctpsNumber: " 0012345 ", ctpsSeries: "001-MA" } }];
  assert.deepEqual(onboardingCtpsSuggestion({ documents }), { number: "0012345", series: "001-MA" });
  assert.deepEqual(onboardingCtpsSuggestion({ documents: [{ id: "ctps" }] }), { number: "", series: "" });
});
