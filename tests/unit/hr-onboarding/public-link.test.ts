import assert from "node:assert/strict";
import test from "node:test";

import {
  allowedOnboardingResubmissionDocuments,
  closeOnboardingPublicLink,
  createOnboardingPublicLinkWindow,
  extendOnboardingPublicLink,
  ONBOARDING_PUBLIC_FORM_SUBMITTED_MESSAGE,
  onboardingInviteRenewable,
  onboardingPublicLinkClosedMessage,
  onboardingPublicLinkExpired,
  onboardingPublicLinkExpiresAt,
} from "../../../src/lib/hr/onboarding-public-link";
import { onboardingCtpsBlocksAdvance } from "../../../src/lib/hr/onboarding-ctps";

test("creates a public onboarding link valid for 72 hours", () => {
  const now = new Date("2026-07-16T12:00:00.000Z");
  const window = createOnboardingPublicLinkWindow(now);

  assert.equal(window.publicTokenExpiresAt, "2026-07-19T12:00:00.000Z");
  assert.equal(window.publicTokenExtensionUsed, false);
  assert.equal(onboardingPublicLinkExpired(window, now), false);
});

test("falls back to 72 hours from creation for legacy processes", () => {
  const data = { createdAt: "2026-07-16T12:00:00.000Z" };
  assert.equal(onboardingPublicLinkExpiresAt(data)?.toISOString(), "2026-07-19T12:00:00.000Z");
});

test("extends an active link once by 24 hours", () => {
  const data = {
    publicTokenExpiresAt: "2026-07-19T12:00:00.000Z",
    publicTokenExtensionUsed: false,
  };
  const extended = extendOnboardingPublicLink(data, new Date("2026-07-18T12:00:00.000Z"));
  assert.equal(extended, "2026-07-20T12:00:00.000Z");
  assert.equal(extendOnboardingPublicLink({ ...data, publicTokenExtensionUsed: true }), null);
});

test("an expired link receives 24 hours from the extension time", () => {
  const data = {
    publicTokenExpiresAt: "2026-07-16T11:00:00.000Z",
    publicTokenExtensionUsed: false,
  };
  const now = new Date("2026-07-16T12:00:00.000Z");
  assert.equal(onboardingPublicLinkExpired(data, now), true);
  assert.equal(extendOnboardingPublicLink(data, now), "2026-07-17T12:00:00.000Z");
});

test("closes the initial link after the form is submitted", () => {
  const now = new Date("2026-08-24T20:00:00.000Z");
  const closed = closeOnboardingPublicLink(now);

  assert.deepEqual(closed, {
    publicTokenClosedAt: "2026-08-24T20:00:00.000Z",
    publicTokenClosedReason: "form_submitted",
  });
  assert.equal(onboardingPublicLinkClosedMessage({ ...closed }), ONBOARDING_PUBLIC_FORM_SUBMITTED_MESSAGE);
  assert.equal(onboardingPublicLinkClosedMessage({ publicTokenClosedAt: null }), null);
});

test("shows the submitted message for legacy closures with a submitted form", () => {
  assert.equal(onboardingPublicLinkClosedMessage({
    publicTokenClosedAt: "2026-08-24T20:00:00.000Z",
    publicFormSubmittedAt: "2026-08-24T19:59:00.000Z",
  }), ONBOARDING_PUBLIC_FORM_SUBMITTED_MESSAGE);
});

test("devolve reprovados e obrigatórios que faltam, sem a CTPS nem opcionais", () => {
  const now = new Date("2026-08-25T12:00:00.000Z");
  const data = {
    publicFormSubmittedAt: "2026-08-24T12:00:00.000Z",
    publicTokenExpiresAt: "2026-08-27T12:00:00.000Z",
    currentStage: "document_review",
    documentResubmissionIds: ["ctps", "pis", "identity", "missing", "optional", "aso_admission"],
    documents: [
      { id: "ctps", status: "rejected" },
      { id: "identity", status: "approved" },
      { id: "pis", status: "rejected" },
      { id: "missing", status: "pending" },
      { id: "optional", status: "pending", required: false },
      { id: "residence", status: "rejected" },
      { id: "aso_admission", status: "rejected" },
    ],
  };
  assert.deepEqual(allowedOnboardingResubmissionDocuments(data, now).map(document => document.id), ["pis", "missing"]);
  for (const changed of [
    { currentStage: "accountant" }, { status: "cancelled" }, { employmentRelationshipType: "pj" },
    { publicTokenExpiresAt: now.toISOString() }, { publicTokenClosedAt: now.toISOString() },
    { documentResubmissionIds: [] },
  ]) {
    assert.deepEqual(allowedOnboardingResubmissionDocuments({ ...data, ...changed }, now), []);
  }
});

test("só gera link novo para convite vencido e ainda não enviado", () => {
  const now = new Date("2026-07-20T12:00:00.000Z");
  const expired = { publicTokenExpiresAt: "2026-07-19T12:00:00.000Z", currentStage: "documents" };

  assert.equal(onboardingInviteRenewable(expired, now), true);
  assert.equal(onboardingInviteRenewable({ ...expired, publicTokenExtensionUsed: true }, now), true);
  for (const blocked of [
    { publicTokenExpiresAt: "2026-07-21T12:00:00.000Z" },
    { publicFormSubmittedAt: "2026-07-18T12:00:00.000Z" },
    { publicTokenClosedAt: "2026-07-18T12:00:00.000Z" },
    { documentResubmissionIds: [] },
    { documentDiscard: { status: "pending" } },
    { employmentRelationshipType: "pj" },
    { status: "cancelled" },
    { status: "completed" },
  ]) assert.equal(onboardingInviteRenewable({ ...expired, ...blocked }, now), false, JSON.stringify(blocked));
});

test("número da CTPS só trava o avanço até a conferência", () => {
  const submitted = { publicFormSubmittedAt: "2026-07-18T12:00:00.000Z", employmentRelationshipType: "clt", publicFormAnswers: {} };

  assert.equal(onboardingCtpsBlocksAdvance({ ...submitted, currentStage: "document_review" }), true);
  assert.equal(onboardingCtpsBlocksAdvance(submitted), true);
  for (const currentStage of ["accountant", "signature_preparation", "signature", "integration"]) {
    assert.equal(onboardingCtpsBlocksAdvance({ ...submitted, currentStage }), false, currentStage);
  }
});
