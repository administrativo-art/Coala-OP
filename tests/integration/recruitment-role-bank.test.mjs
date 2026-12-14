import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
import { enableServerOnlyTestImports } from "../helpers/server-only-runtime.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository" });
enableServerOnlyTestImports("demo-coala-repository");
const { authAdmin, dbAdmin } = await import("../../src/lib/firebase-admin.ts");
const { hrDbAdmin } = await import("../../src/lib/firebase-rh-admin.ts");
const PASSWORD = "synthetic-password-123";
async function signIn(email) {
  const response = await fetch(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password: PASSWORD,
        returnSecureToken: true,
      }),
    },
  );
  const token = (await response.json()).idToken;
  assert.ok(token);
  return token;
}
async function actor(uid, { isDefaultAdmin = false, permissions = {} } = {}) {
  const email = `${uid}@example.test`;
  await authAdmin.createUser({ uid, email, password: PASSWORD });
  await authAdmin.setCustomUserClaims(uid, {
    profileId: uid,
    sessionVersion: 0,
  });
  await Promise.all([
    dbAdmin
      .collection("profiles")
      .doc(uid)
      .set({ isDefaultAdmin, permissions }),
    dbAdmin
      .collection("users")
      .doc(uid)
      .set({
        username: `Ator ${uid}`,
        email,
        profileId: uid,
        isActive: true,
        sessionVersion: 0,
        profileCompliance: { status: "complete", policyVersion: 1 },
      }),
  ]);
  return signIn(email);
}
const request = (method, path, token, body) =>
  new NextRequest(`http://localhost${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    },
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
const none = { params: Promise.resolve({}) };
const payload = async (response) => response.json();

const bank =
  await import("../../src/app/api/hr/recruitment/bank-decision/route.ts");
const talent = await import("../../src/app/api/hr/talent/route.ts");
const apply = await import("../../src/app/api/hr/apply/route.ts");
const form =
  await import("../../src/app/api/hr/recruitment/forms/talent-pool/public/route.ts");

test(
  "Inscrição, envio, decisão, recandidatura e isolamento por cargo",
  { timeout: 120000 },
  async () => {
    const admin = await actor("bank-review-admin", { isDefaultAdmin: true });
    const roleId = "bank-attendant",
      other = "bank-manager";
    const question = {
      id: "skill",
      type: "text",
      text: "Atividades anteriores",
      required: true,
      active: true,
      weight: "medium",
      scored: false,
      eliminatory: false,
    };
    for (const id of [roleId, other])
      await hrDbAdmin
        .collection("jobRoles")
        .doc(id)
        .set({ name: id, publicTitle: id, formQuestions: [question] });
    const publicForm = await form.GET(
      request(
        "GET",
        "/api/hr/recruitment/forms/talent-pool/public?role=" + roleId,
      ),
      none,
    );
    assert.equal(publicForm.status, 200);
    assert.equal((await publicForm.json()).questions[0].id, "skill");
    const signup = (body) =>
      talent.POST(
        request("POST", "/api/hr/talent", null, {
          name: "Pessoa sintética",
          email: "bank-test@example.test",
          consentAccepted: true,
          formAnswers: { skill: "Atendimento" },
          roleId,
          ...body,
        }),
        none,
      );
    const first = await signup({});
    assert.equal(first.status, 201, JSON.stringify(await first.clone().json()));
    const id = (await first.json()).id;
    const ref = hrDbAdmin.collection("candidates").doc(id);
    const change = (stage, revision, target = roleId, token = admin) =>
      bank.POST(
        request("POST", "/api/hr/recruitment/bank-decision", token, {
          stage,
          roleId: target,
          candidates: [{ id, revision }],
          openingId: null,
          note: "Parecer de teste",
        }),
        none,
      );
    assert.equal((await change("review", 1, roleId, null)).status, 401);
    assert.equal((await change("review", 1, other)).status, 400);
    assert.equal((await change("review", 1)).status, 200);
    assert.equal((await change("reserve", 1)).status, 409);
    assert.equal((await change("discarded", 2)).status, 200);
    assert.equal(
      (await signup({ formAnswers: { skill: "Atendimento e vendas" } })).status,
      200,
    );
    const d = (await ref.get()).get("bankDecisions")[roleId];
    assert.deepEqual(
      d.history.map((e) => e.stage),
      ["pending", "review", "discarded", "pending"],
    );
    assert.equal(d.history[2].actor, "bank-review-admin");
    assert.deepEqual((await ref.get()).get("bankReviewerIds"), [
      "bank-review-admin",
    ]);
    const openingId = "bank-opening";
    await hrDbAdmin.collection("jobOpenings").doc(openingId).set({
      slug: openingId,
      status: "open",
      jobRoleId: roleId,
      jobRoleName: "Atendente",
      title: "Atendente",
      slots: 3,
    });
    const submit = () =>
      apply.POST(
        request("POST", "/api/hr/apply", null, {
          slug: openingId,
          email: "bank-test@example.test",
          name: "Pessoa sintética",
          consentAccepted: true,
        }),
        none,
      );
    const applied = await submit();
    assert.equal(
      applied.status,
      201,
      JSON.stringify(await applied.clone().json()),
    );
    assert.equal((await submit()).status, 409);
    assert.equal((await change("discarded", 4)).status, 200);
    assert.equal((await submit()).status, 201);
    assert.equal((await submit()).status, 409);
    const applications = await hrDbAdmin
      .collection("applications")
      .where("candidateId", "==", id)
      .get();
    assert.equal(applications.size, 2);
    assert.equal(
      (await ref.get()).get("bankDecisions")[roleId].stage,
      "pending",
    );
    const candidateApi =
      await import("../../src/app/api/hr/candidates/[id]/route.ts");
    const listApi = await import("../../src/app/api/hr/candidates/route.ts");
    const reader = await actor("bank-review-reader", {
      permissions: { recruitment: { view: true } },
    });
    const listed = await listApi.GET(
      request("GET", "/api/hr/candidates", reader),
      none,
    );
    assert.equal(
      listed.status,
      200,
      JSON.stringify(await listed.clone().json()),
    );
    assert.ok((await listed.json()).some((c) => c.id === id));
    const currentRevision = (await ref.get()).get("bankDecisions")[roleId]
      .revision;
    assert.equal(
      (await change("reserve", currentRevision, roleId, reader)).status,
      403,
    );
    assert.equal((await change("reserve", currentRevision)).status, 200);
    const target = "reserve-opening";
    await hrDbAdmin
      .collection("jobOpenings")
      .doc(target)
      .set({ jobRoleId: roleId, title: "Atendente B", status: "open" });
    const link = () =>
      candidateApi.PATCH(
        request("PATCH", "/api/hr/candidates/" + id, admin, {
          reactivateToOpeningId: target,
          transferFromOpeningId: openingId,
          reactivateToStage: "screening",
          reuseCandidateData: true,
        }),
        { params: Promise.resolve({ id }) },
      );
    const linked = await link();
    assert.equal(
      linked.status,
      200,
      JSON.stringify(await linked.clone().json()),
    );
    assert.equal((await link()).status, 409);
    assert.equal((await ref.get()).get("jobOpeningId"), target);
    assert.equal(
      (await ref.get()).get("bankDecisions")[roleId].stage,
      "reserve",
    );
  },
);
