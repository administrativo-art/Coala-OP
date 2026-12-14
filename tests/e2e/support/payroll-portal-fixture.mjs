import { createHash, randomUUID } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { Timestamp } from 'firebase-admin/firestore';
import { NextRequest } from 'next/server.js';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { assertFirestoreEmulatorSafety } from '../../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-e2e' });
if (!/^(?:127\.0\.0\.1|localhost):\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '')) {
  throw new Error('O percurso do portal exige Auth em loopback.');
}
enableServerOnlyTestImports('demo-coala-e2e');

const { adminApp, dbAdmin } = await import('../../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../../src/lib/firebase-rh-admin.ts');
const { defaultAdminPermissions, defaultGuestPermissions } = await import('../../../src/types/index.ts');
const { monthTotals, TIME_BANK_ALGORITHM_VERSION } = await import('../../../src/features/dp/time-bank/core.ts');
const { competenceDocument } = await import('../../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { mirrorSnapshotHash, MIRROR_RENDERER_VERSION } = await import('../../../src/features/dp/time-adjustments/mirror-core.ts');
const { payrollCycleId, prepareRegionalPayrollCycle } = await import('../../../src/features/dp/payroll-cycle/service.server.ts');
const { previewClosureRelease, releaseClosureToProvider } = await import('../../../src/features/service-portal/closure-server.ts');
const { authenticatePortalSession, hashPortalPassword } = await import('../../../src/features/service-portal/auth.server.ts');
const { analyzeStatementPageForReview, bindStatementIdentity, readStatementPage } = await import('../../../src/features/dp/payroll-cycle/review.server.ts');
const { payrollContactId } = await import('../../../src/features/dp/payroll-cycle/contact.server.ts');
const { composeRegionalStatement } = await import('../../../src/features/dp/payroll-cycle/statement-sources.server.ts');
const { authorizePortalPayrollUpload } = await import('../../../src/features/service-portal/payroll-portal-upload.server.ts');
const { portalPayrollUpload } = await import('../../../src/features/service-portal/payroll-portal-schemas.ts');
const { assertPortalOrigin, PORTAL_COOKIE } = await import('../../../src/features/service-portal/route-security.server.ts');
const { requireUser } = await import('../../../src/lib/auth-server.ts');

const sha = (value) => createHash('sha256').update(value).digest('hex');
const now = () => new Date();
const deps = { mainDb: dbAdmin, hrDb: hrDbAdmin, now };
const main = (collection, id) => dbAdmin.collection(collection).doc(id);
const rh = (collection, id) => hrDbAdmin.collection(collection).doc(id);
const live = '2099-04-01T12:00:00.000Z';

// Same frozen closure, fiscal employment and release prerequisites as dp-payroll-portal.test.mjs.
export async function seedPayrollPortalJourney(competence = '2026-02') {
  const start = competence + '-01';
  const [year, month] = competence.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const suffix = randomUUID().slice(0, 8);
  const workspaceId = 'coala', officeId = 'portal-e2e-office-' + suffix;
  const organizationId = 'portal-e2e-org-' + suffix, organizationKey = 'org:' + organizationId;
  const regionName = 'Regional Portal E2E ' + suffix;
  const password = 'Portal-E2E-' + randomUUID();
  const principal = { workspaceId, officeId, memberId: officeId + '-member', accountType: 'service_provider',
    profile: 'accounting', name: 'Contador sintético', email: 'contador-' + suffix + '@example.test' };
  const actorUid = 'portal-e2e-rh-' + suffix;
  const rhEmail = actorUid + '@example.test';
  const auth = getAuth(adminApp);
  await auth.createUser({ uid: actorUid, email: rhEmail, password });
  await auth.setCustomUserClaims(actorUid, { profileId: actorUid, sessionVersion: 0 });
  const permissions = JSON.parse(JSON.stringify(defaultGuestPermissions));
  permissions.dashboard.view = true;
  permissions.dp.view = true;
  Object.assign(permissions.dp.payroll, { view: true, sendToAccountant: true, sendCorrections: true, bindIdentity: true,
    approveStatement: true, confirmRubrics: true, reviewReceipts: true });
  await Promise.all([
    main('profiles', 'admin').update({ permissions: JSON.parse(JSON.stringify(defaultAdminPermissions)) }),
    main('profiles', actorUid).set({ name: 'RH Portal E2E', isDefaultAdmin: false, permissions }),
    main('users', actorUid).set({ username: 'RH Portal E2E', email: rhEmail, profileId: actorUid, isActive: true,
      sessionVersion: 0, unitAccessScope: 'all', profileCompliance: { status: 'complete', policyVersion: 1 } }),
    main('dp_unitOrganizations', organizationId).set({ workspaceId, name: regionName, active: true }),
    main('providerOffices', officeId).set({ id: officeId, workspaceId, name: 'Escritório sintético', active: true, sessionVersion: 0 }),
    main('providerMembers', principal.memberId).set({ ...principal, id: principal.memberId, active: true, status: 'active',
      sessionVersion: 0, password: await hashPortalPassword(password) }),
    main('providerPortalEmailLookups', sha(principal.email)).set({ memberId: principal.memberId }),
    rh('dp_payrollContacts', payrollContactId(workspaceId, organizationKey)).set({ workspaceId, organizationKey,
      accountantEntityId: organizationId + '-contact', version: 1 }),
  ]);
  const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, authenticatedActor: { uid: actorUid },
    userDoc: { id: actorUid, username: 'RH Portal E2E' }, viewAs: null, isDefaultAdmin: true,
    permissions: structuredClone(defaultAdminPermissions) };
  const closure = competenceDocument(hrDbAdmin, workspaceId, competence);
  const people = [{ cnpj: '11222333000181', uid: organizationId + '-person',
    unit: organizationId + '-unit', employee: organizationId + '-emp', registration: 'MAT-01', name: 'Ana Portal E2E' }];
  // A retry also gets its own immutable version, even in the same running emulator.
  const { version, frozen, manifestHash } = await hrDbAdmin.runTransaction(async (tx) => {
    const previous = await tx.get(closure);
    const version = Number(previous.get('organizationVersion') ?? 0) + 1;
    const frozen = closure.collection('versions').doc(String(version));
    const manifestHash = sha(JSON.stringify([workspaceId, competence, organizationKey, version]));
    tx.set(closure, { workspaceId, competence, status: 'open', organizationVersion: version,
      organizations: { [organizationKey]: { status: 'closed', version, manifestHash, peopleCount: people.length,
        unitIds: people.map((p) => p.unit), frozenDays: Object.fromEntries(people.map((p) => [p.uid, '1'.repeat(daysInMonth)])) } },
      completions: Object.fromEntries(people.map((p) => [p.uid, { version, parts: { [organizationKey]: version } }])) }, { merge: true });
    tx.create(frozen, { workspaceId, competence, organizationKey, status: 'closed', manifestHash });
    return { version, frozen, manifestHash };
  });
  const cycleId = payrollCycleId(workspaceId, competence, organizationKey, version);
  for (const p of people) {
    const policyId = p.uid + '-policy';
    const days = Array.from({ length: daysInMonth }, (_, index) => ({
      date: competence + '-' + String(index + 1).padStart(2, '0'), kind: index === 0 ? 'workday' : 'no_schedule',
      holiday: false, sunday: false, referenceMinutes: index === 0 ? 480 : null, plannedMinutes: index === 0 ? 480 : null,
      workedMinutes: index === 0 ? 540 : 0, consideredMinutes: index === 0 ? 540 : null, deltaMinutes: index === 0 ? 60 : null,
      toleranceApplied: false, abonoMinutes: 0, nightMinutes: 0, absences: [], unjustifiedAbsence: false,
      policy: { id: policyId, version: 1 }, issues: [],
      lines: index === 0 ? [{ nature: 'payroll_overtime', minutes: 60, reason: 'worked_more', ratePercent: 50 }] : [],
    }));
    const snapshot = { schemaVersion: 1, title: 'Espelho sintético', workspaceId, competence, closureVersion: version, manifestHash,
      employee: { uid: p.uid, name: p.name, cpf: '12345678901' }, employer: { legalName: p.name, cnpj: p.cnpj },
      generatedAt: now().toISOString(), clockSource: 'server',
      days: days.map((d, index) => ({ date: d.date, shift: index === 0 ? '08–18' : null,
        pairedMinutes: index === 0 ? 540 : 0, absences: [], punches: [] })),
      adjustments: [], absences: [], shiftSwaps: [], actors: {}, truncated: false,
      arpReading: { count: 0, maxNsr: 0, readAt: now().toISOString() } };
    const headId = sha(JSON.stringify([workspaceId, p.uid])), historyId = headId + '_r1';
    const writes = [
      main('users', p.uid).set({ workspaceId, username: p.name, hrEmployeeId: p.employee, unitId: p.unit, unitIds: [p.unit] }),
      main('dp_units', p.unit).set({ workspaceId, organizationId, name: p.name, cnpj: p.cnpj }),
      main('dp_employmentReferenceHeads', headId).set({ revision: 1, historyId }),
      main('dp_employmentReferenceHistories', historyId).set({ workspaceId, userId: p.uid, revision: 1, historyId, periods: [{
        validFrom: start, employmentRelationshipType: 'clt', employerUnitId: p.unit, unitId: p.unit, unitIds: [p.unit],
        jobFunctionIds: [], jobRoleName: null, jobFunctionNames: [], sourceDocumentId: 'demo-contract', sourceReason: 'Comprovação sintética',
        employer: { unitId: p.unit, unitName: p.name, cnpj: p.cnpj, address: 'Demo', identityStatus: 'catalog_identifiers_consistent_unverified' },
      }] }),
      main('dp_overtimePolicies', policyId).set({ id: policyId, name: 'Política teste', lineageId: policyId, version: 1,
        status: 'published', validFrom: start, applicability: { scope: { kind: 'company' }, collaboratorIds: [p.uid] },
        categories: [], timeBank: { enabled: true, allowNegativeBalance: true,
          cycle: { unit: 'month', length: 1, anchorDate: start, residualDestination: 'carry' } } }),
      rh('employees', p.employee).set({ workspaceId, auth_uid: p.uid, source_user_id: p.uid }),
      frozen.collection('people').doc(p.uid).set({ uid: p.uid, name: p.name, adjustments: [], absences: [], shiftSwaps: [] }),
      frozen.collection('mirrors').doc(p.uid).set({ snapshot, snapshotHash: mirrorSnapshotHash(snapshot), rendererVersion: MIRROR_RENDERER_VERSION }),
      frozen.collection('timeBank').doc(p.uid).set({ schemaVersion: 1, algorithmVersion: TIME_BANK_ALGORITHM_VERSION, uid: p.uid,
        competence, closureVersion: version, days, totals: monthTotals(days), inputHash: sha(p.uid), generatedAt: now().toISOString(),
        createdBy: actorUid, policies: [{ id: policyId, version: 1 }] }),
    ];
    await Promise.all(writes);
  }
  await prepareRegionalPayrollCycle(actor, { action: 'prepare', competence, organizationKey, closureVersion: version, operationId: randomUUID() }, deps);
  async function release(p, recipient = principal) {
    const grantId = `${recipient.memberId}-${p.registration}`;
    await main('providerPortalGrants', grantId).set({ id: grantId, workspaceId, officeId: recipient.officeId, memberId: recipient.memberId,
      employerUnitId: p.unit, competence, revokedAt: null, expiresAt: live, createdAt: now().toISOString() });
    const releaseDeps = { ...deps, readReadiness: async () => ({ version, people: people.map(({ uid }) => ({ uid, status: 'ready' })) }) };
    const selection = { grantId, employeeUid: p.uid, includePayslip: false };
    const proof = await previewClosureRelease(actor, selection, releaseDeps);
    const result = await releaseClosureToProvider(actor, { ...selection, requestId: randomUUID(),
      expectedSourceHash: proof.sourceHash, expectedEmploymentProofHash: proof.employmentProofHash }, releaseDeps);
    return { grantId, release: rh('providerClosureReleases', result.releaseId), grant: main('providerPortalGrants', grantId) };
  }
  const [person] = people;
  const individual = await release(person);
  const goalKioskId = organizationId + '-goal-kiosk', goalUnitId = organizationId + '-goal-unit';
  await Promise.all([
    main('dp_units', goalUnitId).set({ workspaceId, name: 'Execução de metas E2E', externalSource: 'kiosk', externalId: goalKioskId }),
    main('kiosks', goalKioskId).set({ workspaceId, pdvLinkManagedByUnitId: goalUnitId }),
  ]);
  const goal = main('goalPeriods', organizationId + '-goal');
  async function setGoalBonus(amount) {
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Premiação sintética inválida.');
    const stamp = Timestamp.now(), batch = dbAdmin.batch();
    // The seeded administrator represents the actor who closed Metas, independently of the RH reviewer.
    batch.set(goal, { kioskId: goalKioskId, status: 'closed', closedBy: 'e2e-admin', closedAt: stamp, updatedAt: stamp,
      startDate: Timestamp.fromDate(new Date(competence + '-01T03:00:00Z')),
      endDate: Timestamp.fromDate(new Date(nextMonth + 'T02:59:00Z')),
      closureSnapshot: { capturedAt: stamp, bonus: { version: 1, source: 'closure', methodId: 'bonus-e2e', capturedAt: stamp,
        participants: [{ employeeId: person.uid, bonusAmount: amount }] } } });
    batch.create(main('actionLogs', randomUUID()), { workspace_id: workspaceId, module: 'goals', action: 'goal_period_closed',
      user_id: 'e2e-admin', timestamp: stamp, ttl: Timestamp.fromMillis(stamp.toMillis() + 86_400_000),
      metadata: { period_id: goal.id, kiosk_id: goalKioskId } });
    await batch.commit();
  }
  await setGoalBonus(75.24);
  return { regionName, competence, cycleId, actor, person, principal, individual, rhEmail, password, cycle: rh('dp_payrollCycles', cycleId),
    disableRhPortalConfiguration: () => main('profiles', actorUid).update({ 'permissions.dp.payroll.sendToAccountant': false }),
    setGoalBonus };
}

export async function makePortalPdf(person) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText(`Competencia 02/2026 Matricula ${person.registration} R001 100,00`, { x: 40, y: 700, font, size: 12 });
  return Buffer.from(await doc.save());
}

/**
 * Test bridge for the services guarded against external providers in demo mode.
 * Only Storage and transcription are fakes. Auth and all records still use Firebase emulators.
 */
export function createPayrollProviderBridge({ cycleId, competence, person, principal, actor }) {
  const objects = new Map();
  const io = {
    ...deps,
    async saveFile(path, bytes) {
      const stored = objects.get(path);
      if (stored && !stored.equals(bytes)) throw new Error('O arquivo sintético mudou na retomada.');
      objects.set(path, Buffer.from(bytes));
    },
    async readFile(path) {
      const bytes = objects.get(path);
      if (!bytes) throw new Error('Objeto ausente no Storage de teste.');
      return bytes;
    },
    async suggest({ pageNumber }) {
      return { schemaVersion: 2, pageNumber, warnings: [], people: [{
        employerCnpj: person.cnpj, registration: person.registration, printedName: person.name,
        printedCompetence: competence, ambiguous: false, continuesOnNextPage: false,
        lines: [{ code: 'R001', description: 'Rubrica sintética', side: 'earning', reference: '1', amountCents: 10000, unreadable: false }],
        totals: [{ label: 'Total de proventos', amountCents: 10000 }, { label: 'Total de descontos', amountCents: 0 },
          { label: 'Líquido', amountCents: 10000 }], bases: [], warnings: [],
      }] };
    },
  };
  function fixtureOnly(input) {
    if (input.cycleId !== cycleId) throw new Error('Ciclo fora da fixture do portal.');
  }

  async function dispatch(route) {
    const source = route.request(), url = new URL(source.url());
    const method = source.method(), headers = await source.allHeaders();
    const request = new NextRequest(url, { method, headers: { ...headers, host: url.host }, body: method === 'GET' ? undefined : source.postDataBuffer() });
    let value;
    if (url.pathname.endsWith('/upload')) {
      assertPortalOrigin(request);
      const member = await authenticatePortalSession(request.cookies.get(PORTAL_COOKIE)?.value ?? '');
      if (member.memberId !== principal.memberId) throw new Error('Membro fora da fixture do portal.');
      const input = portalPayrollUpload.parse(Object.fromEntries(url.searchParams));
      fixtureOnly(input);
      value = await (await authorizePortalPayrollUpload(member, input, io,
        () => authenticatePortalSession(request.cookies.get(PORTAL_COOKIE)?.value ?? ''))).receive(request);
    } else {
      const operator = await requireUser(request);
      if (operator.decoded.uid !== actor.decoded.uid) throw new Error('RH fora da fixture do portal.');
      if (url.pathname.endsWith('/sources')) {
        if (method !== 'POST') return route.fallback();
        const input = source.postDataJSON();
        fixtureOnly(input);
        value = await composeRegionalStatement(operator, input, io);
      } else if (method === 'GET') {
        const input = Object.fromEntries(url.searchParams);
        fixtureOnly(input);
        value = await readStatementPage(operator, input, io);
      } else {
        const { action, ...input } = source.postDataJSON();
        fixtureOnly(input);
        if (action === 'analyze') value = await analyzeStatementPageForReview(operator, input, io);
        else if (action === 'bind_identity') value = await bindStatementIdentity(operator, input, io);
        else return route.fallback();
      }
    }
    return route.fulfill({ json: value });
  }
  return async (route) => {
    try {
      await dispatch(route);
    } catch (cause) {
      await route.fulfill({ status: 409, json: { error: { message: cause.safeMessage ?? cause.message, code: cause.code } } });
      throw cause;
    }
  };
}
