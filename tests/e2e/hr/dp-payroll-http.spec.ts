import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { E2E_STOCK_MIN } from '../support/global-setup';

test('API real da folha aplica escopo, permissão, DTO mínimo e rejeita revisão forjada', async ({ request }) => {
  test.setTimeout(240_000);
  assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
  const app = getApps().find((entry) => entry.name === 'payroll-http-e2e')
    ?? initializeApp({ projectId: 'demo-coala-e2e' }, 'payroll-http-e2e');
  const auth = getAuth(app), db = getFirestore(app, 'coala'), hr = getFirestore(app, 'coala-rh');
  const uid = `payroll-http-${randomUUID().slice(0, 8)}`, email = `${uid}@coala.test`, password = `payroll-${randomUUID()}`;
  const profile = db.collection('profiles').doc(uid), user = db.collection('users').doc(uid);
  const employeeId = `${uid}-hr`, employee = hr.collection('employees').doc(employeeId);
  const competence = '2026-02', organizationKey = `unit:${E2E_STOCK_MIN.cdUnitId}`;
  const cycleId = createHash('sha256').update(`coala:${competence}:${organizationKey}:1`).digest('hex');
  const cycle = hr.collection('dp_payrollCycles').doc(cycleId), closure = hr.collection('ptrp_competenceClosures').doc(`coala_${competence}`);
  const frozen = closure.collection('versions').doc('1'), frozenPerson = frozen.collection('people').doc(uid);
  await auth.createUser({ uid, email, password });
  await auth.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await Promise.all([
    profile.set({ name: 'Folha HTTP E2E', isDefaultAdmin: false, permissions: { dashboard: { view: true },
      dp: { view: true, payroll: { view: true, bindIdentity: true } } } }),
    user.set({ username: 'Pessoa da equipe E2E', jobRoleName: 'Atendente demo', email, hrEmployeeId: employeeId, profileId: uid,
      isActive: true, sessionVersion: 0, unitAccessScope: 'selected', unitAccessUnitIds: [E2E_STOCK_MIN.cdUnitId],
      profileCompliance: { status: 'complete', policyVersion: 1 } }),
    employee.set({ auth_uid: uid, bizneo_employee_id: 'different-bizneo', cpf: '12345678909' }),
    closure.set({ workspaceId: 'coala', competence, organizations: { [organizationKey]: {
      status: 'closed', version: 1, manifestHash: 'e2e-manifest', unitIds: [E2E_STOCK_MIN.cdUnitId], peopleCount: 1, frozenDays: { [uid]: '1'.repeat(28) + '000' } } },
      completions: { [uid]: { version: 1, parts: { [organizationKey]: 1 } } } }),
    frozen.set({ workspaceId: 'coala', competence, organizationKey, manifestHash: 'e2e-manifest' }),
    frozenPerson.set({ uid }),
    cycle.set({ id: cycleId, workspaceId: 'coala', competence, organizationKey, closureVersion: 1,
      closureManifestHash: 'e2e-manifest', unitIds: [E2E_STOCK_MIN.cdUnitId], personCount: 1,
      subjectKeys: [`main.users:${uid}`], status: 'statement_review', macro: 'payroll', micro: 'review_statement', revision: 3 }),
  ]);
  try {
    const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
    expect(authHost).toBeTruthy();
    const signed = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
    expect(signed.ok).toBeTruthy();
    const idToken = (await signed.json() as { idToken: string }).idToken;
    const headers = { Authorization: `Bearer ${idToken}` };
    const context = await request.get(`/api/dp/payroll-cycles/context?competence=${competence}&limit=1`, { headers });
    expect(context.status()).toBe(200);
    expect((await context.json()).regions).toEqual([{ organizationKey, name: 'CD E2E', status: 'closed',
      closureVersion: 1, personCount: 1, cycleId }]);
    const candidates = await request.get(`/api/dp/payroll-cycles/statement/candidates?cycleId=${cycleId}&limit=1`, { headers });
    expect(candidates.status()).toBe(200);
    expect(await candidates.json()).toEqual({ candidates: [{ id: uid, username: 'Pessoa da equipe E2E', employeeId,
      jobRoleName: 'Atendente demo', cpfLastFour: '8909' }], nextCursor: null });
    for (const url of [
      `/api/dp/payroll-cycles/context?competence=${competence}&competence=2026-03`,
      `/api/dp/payroll-cycles/statement/candidates?cycleId=${cycleId}&cycleId=other`,
      `/api/dp/payroll-cycles/statement/analysis?cycleId=${cycleId}&page=1&page=2`,
      `/api/dp/payroll-contacts?organizationKey=${encodeURIComponent(organizationKey)}&organizationKey=unit:other`,
      `/api/dp/time-recording/closing-packages?competence=${competence}&competence=2026-03`,
    ]) {
      expect((await request.get(url, { headers })).status()).toBe(400);
    }
    const forged = await request.post('/api/dp/payroll-cycles/statement', { headers, data: {
      action: 'review_person', cycleId, version: 1, entryId: 'a'.repeat(64), identityBindingVersion: 1,
      statementHash: 'b'.repeat(64), acknowledged: true, explanation: 'Conferi.', operationId: randomUUID(),
      status: 'confirmed', printed: { lines: [] }, reviewedLineCount: 0,
    } });
    expect(forged.status()).toBe(400);
    const approve = await request.post('/api/dp/payroll-cycles/statement', { headers, data: {
      action: 'approve', cycleId, version: 1, statementHash: 'b'.repeat(64), expectedRevision: 3, operationId: randomUUID(),
    } });
    expect(approve.status()).toBe(403);
    const corrections = await request.post('/api/dp/payroll-cycles/corrections', { headers, data: {
      cycleId, version: 1, statementHash: 'b'.repeat(64), expectedRevision: 3, entryIds: ['a'.repeat(64)],
      message: 'Favor rever a rubrica demonstrada no extrato.', operationId: randomUUID(),
    } });
    expect(corrections.status()).toBe(403);
    // Pedido de recibos pela rota real: ler não grava; sem permissão de envio ou com entrada forjada nada sai.
    const receiptRequest = '/api/dp/payroll-cycles/receipt-request';
    const outbox = hr.collection('dp_payrollReceiptRequestOutbox').doc(`${cycleId}_1`);
    const receiptView = await request.get(`${receiptRequest}?cycleId=${cycleId}`, { headers });
    expect(receiptView.status()).toBe(200);
    expect(receiptView.headers()['cache-control']).toBe('private, no-store');
    expect(await receiptView.json()).toEqual({ state: 'not_approved', cycleRevision: 3, statement: null, recipient: null,
      contactVersion: null, blocker: null, sentAt: null, receiptsReceived: false, resume: null });
    expect((await request.get(`${receiptRequest}?cycleId=${cycleId}`)).status()).toBe(401);
    expect((await request.get(`${receiptRequest}?cycleId=${cycleId}&cycleId=other`, { headers })).status()).toBe(400);
    expect((await request.get(`${receiptRequest}?cycleId=${cycleId}&to=x`, { headers })).status()).toBe(400);
    const receiptBody = { cycleId, version: 1, statementHash: 'b'.repeat(64), approvalHash: 'c'.repeat(64), expectedRevision: 3,
      expectedContactVersion: 1, message: 'Extrato aprovado. Pode emitir os recibos, por favor?', confirmed: true, operationId: randomUUID() };
    expect((await request.post(receiptRequest, { headers, data: receiptBody })).status()).toBe(403);
    expect((await request.post(receiptRequest, { headers, data: { ...receiptBody, to: 'outro@example.test' } })).status()).toBe(400);
    expect((await request.post(`${receiptRequest}?cycleId=${cycleId}`, { headers, data: receiptBody })).status()).toBe(400);
    expect((await outbox.get()).exists).toBe(false);
    await user.update({ unitAccessUnitIds: [] });
    const outsideScope = await request.get(`/api/dp/payroll-cycles/statement/candidates?cycleId=${cycleId}`, { headers });
    expect(outsideScope.status()).toBe(403);
    expect((await request.get(`${receiptRequest}?cycleId=${cycleId}`, { headers })).status()).toBe(403);
  } finally {
    await Promise.all([auth.deleteUser(uid).catch(() => undefined), profile.delete(), user.delete(), employee.delete(), cycle.delete(), frozenPerson.delete(), frozen.delete(), closure.delete()]);
  }
});
