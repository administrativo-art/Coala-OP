import 'server-only';

import type { DocumentSnapshot, Firestore, Transaction } from 'firebase-admin/firestore';
import type { z } from 'zod';
import { readRosterHistories, resolveRosterEmploymentOnDate } from '@/features/dp/employment-reference/service.server';
import { competenceRange } from '@/features/dp/time-adjustments/closure-core';
import { mirrorSnapshotHash, type MirrorSnapshot } from '@/features/dp/time-adjustments/mirror-core';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { legacyClosureAccessAudit, recipientScope, type ClosureReleaseProof } from '@/features/service-portal/closure-exposure.server';
import type { ProviderClosureRelease } from '@/features/service-portal/closure-types';
import { AppError } from '@/lib/observability/app-error';
import type { deliveryConfirmationSchema, RegionalPayrollCycle } from './model';
import { currentPayrollPreview } from './preview-head.server';
import { assertNoPriorPayrollEffect, payrollMaterialTreatment } from './rectification-effects.server';
import { payrollCycleId, payrollSemanticHash as hash } from './semantic-hash';

const MAX_PEOPLE = 500;
// DNF expansion repeats workspace/competence/kind for every UID. Keep the
// expanded filters plus ordering below Firestore's 100-component limit.
const BATCH = 20;
const PAGE = 61;
const MAX_PROOFS = 1024;
const MAX_BYTES = 700 * 1024;
const TOTAL_EVIDENCE_BYTES = 5 * 1024 * 1024;
const TOTAL_DISCOVERY_READS = 3100;
const safeId = /^[A-Za-z0-9_-]{1,180}$/;
const digest = /^[a-f0-9]{64}$/;
const cnpj = /^\d{14}$/;
const subjects = 'main.users:';
const exposure = 'accountant_exposure';
type Databases = { hrDb: Firestore; mainDb: Firestore };
type Cycle = Pick<RegionalPayrollCycle, 'id' | 'workspaceId' | 'competence' | 'closureVersion' | 'closureManifestHash' | 'unitIds' | 'subjectKeys' | 'revision'>;
export type FiscalLine = { uid: string; employerUnitId: string; employerCnpj: string; proofHash: string;
  releaseId?: string; grantId?: string; displayName?: string };
export type DeliveryConfirmation = z.infer<typeof deliveryConfirmationSchema>;
export type DeliveryReference = { cycleId: string; closureVersion: number; revision: number; exposureId: string; hash: string };
export type DeliveryRow = FiscalLine & { antecedent: DeliveryReference | null; copyOf: string | null;
  confirmation: Omit<DeliveryConfirmation, 'uid' | 'antecedentHash'> | null };
export type DeliveryManifest = { channel: 'email' | 'portal'; recipient: string[]; cycleId: string; workspaceId: string;
  competence: string; closureVersion: number; closureManifestHash: string; rows: DeliveryRow[] };
type DeliveryEvent = { id: string; manifest: DeliveryManifest; manifestHash: string; revision: number };
const conflict = (code: string, safeMessage: string) => new AppError({ code: 'DP_PAYROLL_DELIVERY_' + code, kind: 'CONFLICT', safeMessage });
const legacyConflict = () => conflict('ANTECEDENT_UNPROVEN',
  'Há exposição anterior sem prova suficiente ou com efeito incerto. Confira remessa, empregador fiscal e lançamento com o escritório.');
const sameEmployer = (a: FiscalLine, b: FiscalLine) => a.employerUnitId === b.employerUnitId && a.employerCnpj === b.employerCnpj;

export function readDeliveryEvent(doc: DocumentSnapshot, cycle: Cycle, channel?: DeliveryManifest['channel']): DeliveryEvent {
  const manifest = doc.get('deliveryManifest') as DeliveryManifest | undefined;
  const manifestHash = doc.get('deliveryManifestHash');
  if (doc.get('action') !== exposure || !manifest || manifest.workspaceId !== cycle.workspaceId
    || manifest.competence !== cycle.competence || manifest.cycleId !== cycle.id || manifest.closureVersion !== cycle.closureVersion
    || manifest.closureManifestHash !== cycle.closureManifestHash || channel && manifest.channel !== channel
    || !['email', 'portal'].includes(manifest.channel) || !digest.test(manifestHash) || hash(manifest) !== manifestHash
    || !Array.isArray(manifest.rows) || !manifest.rows.length || manifest.rows.length > MAX_PEOPLE
    || new Set(manifest.rows.map((row) => row.uid)).size !== manifest.rows.length
    || manifest.rows.some((row) => !cycle.subjectKeys.includes(subjects + row.uid)
      || !cnpj.test(row.employerCnpj) || !safeId.test(row.employerUnitId) || !digest.test(row.proofHash))) throw legacyConflict();
  return { id: doc.id, manifest, manifestHash, revision: Number(doc.get('revision')) };
}

export function portalFiscalLine({ release, manifestHash }: ClosureReleaseProof): FiscalLine {
  return { uid: release.employeeUid, employerUnitId: release.employerUnitId, employerCnpj: release.content.employer.cnpj,
    proofHash: hash([manifestHash, release.id, release.contentHash, release.sourceHash, release.employmentProofHash]),
    grantId: release.grantId, releaseId: release.id };
}

export function portalDeliveryRow(event: DeliveryEvent, proof: ClosureReleaseProof) {
  const line = portalFiscalLine(proof);
  const row = event.manifest.rows.find((item) => item.uid === line.uid);
  return row && row.grantId === line.grantId && row.releaseId === line.releaseId
    && sameEmployer(row, line) && row.proofHash === line.proofHash && (!row.antecedent || row.confirmation) ? row : null;
}

export async function readPortalSeal(db: Firestore, tx: Transaction, cycle: Cycle & {
  portalEnableId?: string; portalMemberId?: string; portalOfficeId?: string;
}, principal: Parameters<typeof recipientScope>[0]) {
  const deny = () => new AppError({ code: 'DP_PAYROLL_PORTAL_SCOPE', kind: 'AUTHORIZATION', safeMessage: 'Acesso atual ao portal indisponível.' });
  if (!digest.test(cycle.portalEnableId ?? '') || cycle.workspaceId !== principal.workspaceId
    || cycle.portalMemberId !== principal.memberId || cycle.portalOfficeId !== principal.officeId) throw deny();
  const doc = await tx.get(db.collection('dp_payrollCycleEvents').doc(cycle.portalEnableId!));
  if (doc.get('action') !== exposure || doc.get('workspaceId') !== cycle.workspaceId
    || doc.get('competence') !== cycle.competence || doc.get('cycleId') !== cycle.id
    || doc.get('recipientMemberId') !== principal.memberId) throw deny();
  const event = readDeliveryEvent(doc, cycle, 'portal');
  if (hash(event.manifest.recipient) !== hash(recipientScope(principal))) throw deny();
  return event;
}

export async function fiscalLines(deps: Databases, tx: Transaction, cycle: Cycle, uids: string[]) {
  if (!uids.length || uids.length > MAX_PEOPLE || new Set(uids).size !== uids.length
    || uids.some((uid) => !safeId.test(uid) || !cycle.subjectKeys.includes(subjects + uid))) throw legacyConflict();
  const version = competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence).collection('versions').doc(String(cycle.closureVersion));
  const [users, histories, versionDoc, ...mirrors] = await Promise.all([
    deps.mainDb.getAll(...uids.map((uid) => deps.mainDb.collection('users').doc(uid))),
    readRosterHistories(deps.mainDb, cycle.workspaceId, uids), tx.get(version),
    ...uids.map((uid) => tx.get(version.collection('mirrors').doc(uid))),
  ]);
  if (versionDoc.get('workspaceId') !== cycle.workspaceId || versionDoc.get('competence') !== cycle.competence
    || versionDoc.get('manifestHash') !== cycle.closureManifestHash) throw legacyConflict();
  const { end } = competenceRange(cycle.competence);
  return uids.map((uid, index): FiscalLine => {
    const mirror = mirrors[index], snapshot = mirror.get('snapshot') as MirrorSnapshot | undefined;
    const user = users[index].data(), history = histories.get(uid);
    if (!user || user.workspaceId && user.workspaceId !== cycle.workspaceId || !history || !snapshot || snapshot.truncated
      || snapshot.workspaceId !== cycle.workspaceId || snapshot.competence !== cycle.competence
      || snapshot.employee.uid !== uid || snapshot.closureVersion !== cycle.closureVersion
      || snapshot.manifestHash !== cycle.closureManifestHash || mirror.get('snapshotHash') !== mirrorSnapshotHash(snapshot)) throw legacyConflict();
    const employerCnpj = String(snapshot.employer.cnpj ?? '').replace(/\D/g, '');
    const employers = new Set<string>();
    for (let day = 1; day <= Number(end.slice(-2)); day++) {
      const date = cycle.competence + '-' + String(day).padStart(2, '0');
      if (!history.periods.some((period) => period.validFrom <= date && (!period.validTo || period.validTo >= date))) continue;
      const resolved = resolveRosterEmploymentOnDate(history, user, date);
      if (resolved.status !== 'matched' || resolved.period.employer.cnpj.replace(/\D/g, '') !== employerCnpj
        || !safeId.test(resolved.period.employerUnitId)) throw legacyConflict();
      employers.add(resolved.period.employerUnitId);
    }
    if (!cnpj.test(employerCnpj) || employers.size !== 1) throw legacyConflict();
    const employerUnitId = [...employers][0];
    return { uid, employerUnitId, employerCnpj, displayName: String(snapshot.employee.name).slice(0, 120),
      proofHash: hash([history, user.contractualDataPeriods, user.scheduledContractChange, user.operationalUnitPeriods,
        user.operationalUnitCutoverDate, employerUnitId, employerCnpj, mirror.get('snapshotHash')]) };
  });
}

function deliveryReference(event: DeliveryEvent, row: DeliveryRow): DeliveryReference {
  return { cycleId: event.manifest.cycleId, closureVersion: event.manifest.closureVersion, revision: event.revision,
    exposureId: event.id, hash: hash([event.manifestHash, row.uid, row.employerUnitId, row.employerCnpj, event.revision]) };
}

function possibleLegacyExposure(doc: DocumentSnapshot) {
  return Boolean(doc.get('portalEnabledAt') || doc.get('portalEnableId') || doc.get('sendState')
    || doc.get('latestReceiptVersionId') || doc.get('latestStatementVersionId') || doc.get('status') !== 'prepared');
}

function individualReleaseCandidates(db: Firestore, workspaceId: string, competence: string, uids: string[]) {
  return db.collection('providerClosureReleases').where('workspaceId', '==', workspaceId)
    .where('competence', '==', competence).where('employeeUid', 'in', uids)
    .select('employeeUid', 'closureVersion', 'deliveryProtocol').limit(uids.length * 10 + 1);
}

export async function assertCommonDeliveryList(db: Firestore, workspaceId: string, competence: string,
  people: Array<{ uid: string; version: number }>) {
  if (people.length > MAX_PEOPLE) throw conflict('LIMIT', 'A lista excede o limite de pessoas.');
  let reads = 0;
  for (let offset = 0; offset < people.length; offset += BATCH) {
    const batch = people.slice(offset, offset + BATCH);
    const docs = await db.collection('dp_payrollCycles').where('workspaceId', '==', workspaceId)
      .where('competence', '==', competence).where('subjectKeys', 'array-contains-any', batch.map(({ uid }) => subjects + uid))
      .select('closureVersion', 'subjectKeys', 'status', 'portalEnableId', 'portalEnabledAt', 'sendState',
        'latestReceiptVersionId', 'latestStatementVersionId').limit(PAGE).get();
    const individual = await individualReleaseCandidates(db, workspaceId, competence, batch.map(({ uid }) => uid)).get();
    reads += Math.max(1, docs.size) + Math.max(1, individual.size);
    if (reads > MAX_PROOFS || individual.size >= batch.length * 10 + 1 || individual.docs.some((doc) => doc.get('deliveryProtocol') !== 'monthly_seal_v1'))
      throw conflict('COMMON_LIST_BLOCKED', 'Há liberação individual anterior nesta lista. Confira a origem no ciclo de folha.');
    if (docs.size >= PAGE || docs.docs.some((doc) => possibleLegacyExposure(doc) && batch.some(({ uid, version }) =>
      doc.get('closureVersion') !== version && doc.get('subjectKeys').includes(subjects + uid))))
      throw conflict('COMMON_LIST_BLOCKED', 'Há remessa anterior nesta lista. Use a conferência de retificação no ciclo de folha.');
  }
}

async function legacyFiscalProof(deps: Databases, tx: Transaction, scope: Pick<Cycle, 'workspaceId' | 'competence' | 'closureVersion' | 'closureManifestHash'>, line: FiscalLine,
  proof: { historyId: string; revision: number; employerUnitId: string; employerCnpj: string }, takeProof: () => void) {
  if (!safeId.test(proof.historyId) || !Number.isSafeInteger(proof.revision)
    || !safeId.test(proof.employerUnitId) || !cnpj.test(proof.employerCnpj)) throw legacyConflict();
  takeProof(); takeProof();
  const versionRef = competenceDocument(deps.hrDb, scope.workspaceId, scope.competence)
    .collection('versions').doc(String(scope.closureVersion));
  const [mirror, historyDoc] = await Promise.all([tx.get(versionRef.collection('mirrors').doc(line.uid)),
    deps.mainDb.collection('dp_employmentReferenceHistories').doc(proof.historyId).get()]);
  const snapshot = mirror.get('snapshot') as MirrorSnapshot | undefined;
  const history = historyDoc.data();
  if (!snapshot || snapshot.truncated || snapshot.employee.uid !== line.uid || snapshot.workspaceId !== scope.workspaceId
    || snapshot.competence !== scope.competence || snapshot.closureVersion !== scope.closureVersion
    || snapshot.manifestHash !== scope.closureManifestHash || snapshot.employer.cnpj !== proof.employerCnpj
    || mirrorSnapshotHash(snapshot) !== mirror.get('snapshotHash') || history?.workspaceId !== scope.workspaceId
    || history?.userId !== line.uid || history?.revision !== proof.revision || history?.historyId !== proof.historyId
    || !Array.isArray(history?.periods)) throw legacyConflict();
  const range = competenceRange(scope.competence);
  const periods = history.periods.filter((period) => period.validFrom <= range.end && (!period.validTo || period.validTo >= range.start));
  if (!periods.length || periods.some((period) => period.employerUnitId !== proof.employerUnitId
    || period.employer?.cnpj !== proof.employerCnpj)) throw legacyConflict();
  return { fiscalHash: hash([proof, history, mirror.get('snapshotHash')]), matches: sameEmployer(line, { ...line, ...proof }) };
}

async function legacyPortalReference(deps: Databases, tx: Transaction, doc: DocumentSnapshot, line: FiscalLine, takeProof: () => void) {
  const enableId = doc.get('portalEnableId'), member = doc.get('portalMemberId'), office = doc.get('portalOfficeId');
  if (!digest.test(enableId) || !safeId.test(member) || !safeId.test(office)) throw legacyConflict();
  takeProof();
  const enable = await tx.get(deps.hrDb.collection('dp_payrollCycleEvents').doc(enableId)), at = enable.get('at');
  if (enable.get('action') !== 'portal_enabled' || enable.get('workspaceId') !== doc.get('workspaceId')
    || enable.get('cycleId') !== doc.id || enable.get('recipientMemberId') !== member || enable.get('officeId') !== office
    || at !== doc.get('portalEnabledAt') || !Number.isFinite(Date.parse(at))) throw legacyConflict();
  const releases = await tx.get(deps.hrDb.collection('providerClosureReleases').where('workspaceId', '==', doc.get('workspaceId'))
    .where('competence', '==', doc.get('competence')).where('employeeUid', '==', line.uid)
    .where('memberId', '==', member).where('closureVersion', '==', doc.get('closureVersion')).limit(3));
  releases.docs.forEach(takeProof);
  if (releases.size !== 1) throw legacyConflict();
  const release = releases.docs[0].data() as ProviderClosureRelease;
  if (release.id !== releases.docs[0].id || release.officeId !== office || !safeId.test(release.grantId)
    || release.createdAt > at || release.content.employee.uid !== line.uid || release.content.competence !== doc.get('competence')
    || release.content.closureVersion !== doc.get('closureVersion') || release.content.employer.unitId !== release.employerUnitId
    || hash(release.content) !== release.contentHash || !digest.test(release.sourceHash) || !digest.test(release.employmentProofHash))
    throw legacyConflict();
  takeProof();
  const grant = await deps.mainDb.collection('providerPortalGrants').doc(release.grantId).get();
  if (grant.get('workspaceId') !== doc.get('workspaceId') || grant.get('memberId') !== member || grant.get('officeId') !== office
    || grant.get('competence') !== doc.get('competence') || grant.get('employerUnitId') !== release.employerUnitId
    || !(grant.get('createdAt') <= release.createdAt) || !(grant.get('expiresAt') > at)
    || grant.get('revokedAt') && grant.get('revokedAt') <= at) throw legacyConflict();
  const fiscal = await legacyFiscalProof(deps, tx, doc.data() as Cycle, line, { historyId: release.historyId, revision: release.historyRevision,
    employerUnitId: release.employerUnitId, employerCnpj: release.content.employer.cnpj }, takeProof);
  return { reference: { cycleId: doc.id, closureVersion: doc.get('closureVersion'), revision: enable.get('revision'),
    exposureId: enableId, hash: hash([doc.id, enableId, enable.get('revision'), at, member, office, release.id,
      release.contentHash, release.sourceHash, grant.id, fiscal.fiscalHash]) }, matches: fiscal.matches };
}

// Authenticated approved returns or a proven historical portal release can pin a legacy launch.
async function legacyReference(deps: Databases, tx: Transaction, doc: DocumentSnapshot, line: FiscalLine, takeProof: () => void) {
  if (['preparing_send', 'send_uncertain'].includes(doc.get('status'))) throw payrollMaterialTreatment();
  takeProof();
  const receipt = await tx.get(deps.hrDb.collection('dp_payrollReceipts').doc(hash([doc.id, line.uid])));
  const bindingId = receipt.get('bindingId'), statementId = receipt.get('approvedStatementVersionId');
  if (!receipt.exists || receipt.get('status') !== 'approved') {
    if (doc.get('sendState') && !doc.get('sendState.exposureId')) throw legacyConflict();
    return legacyPortalReference(deps, tx, doc, line, takeProof);
  }
  if (receipt.get('workspaceId') !== doc.get('workspaceId')
    || receipt.get('cycleId') !== doc.id || receipt.get('uid') !== line.uid || receipt.get('competence') !== doc.get('competence')
    || !digest.test(bindingId) || !digest.test(statementId) || statementId !== doc.get('approvedStatementVersionId')
    || !digest.test(receipt.get('receiptHash'))) throw legacyConflict();
  takeProof(); takeProof();
  const [binding, statement] = await Promise.all([
    tx.get(deps.hrDb.collection('dp_payrollIdentityBindings').doc(bindingId)),
    tx.get(deps.hrDb.collection('dp_payrollStatementVersions').doc(statementId)),
  ]);
  const origin = statement.get('origin');
  if (statement.get('workspaceId') !== doc.get('workspaceId') || statement.get('cycleId') !== doc.id
    || statement.get('status') !== 'approved' || statement.get('statementHash') !== receipt.get('approvedStatementHash')
    || binding.get('workspaceId') !== doc.get('workspaceId') || binding.get('statementVersionId') !== statementId
    || binding.get('uid') !== line.uid || binding.get('employeeId') !== receipt.get('employeeId')
    || binding.get('version') !== receipt.get('bindingVersion') || !safeId.test(binding.get('employmentHistoryId'))
    || !Number.isSafeInteger(binding.get('employmentRevision')) || !cnpj.test(binding.get('employerCnpj'))
    || !safeId.test(binding.get('fiscalEmployerUnitId')) || !(origin?.kind === 'email' && origin.providerEmailId && doc.get('sendState.providerId')
      || origin?.kind === 'portal' && origin.memberId === doc.get('portalMemberId') && origin.officeId === doc.get('portalOfficeId')
        && digest.test(origin.coverageHash))) throw legacyConflict();
  const fiscal = await legacyFiscalProof(deps, tx, doc.data() as Cycle, line, { historyId: binding.get('employmentHistoryId'),
    revision: binding.get('employmentRevision'), employerUnitId: binding.get('fiscalEmployerUnitId'),
    employerCnpj: binding.get('employerCnpj') }, takeProof);
  return { reference: { cycleId: doc.id, closureVersion: doc.get('closureVersion'), revision: doc.get('revision'),
    exposureId: statementId, hash: hash([doc.id, doc.get('revision'), receipt.id, receipt.get('receiptHash'),
      binding.id, binding.get('version'), fiscal.fiscalHash, origin]) }, matches: fiscal.matches };
}

async function individualLegacyReferences(deps: Databases, tx: Transaction, cycle: Cycle, line: FiscalLine,
  sealed: DeliveryEvent[], candidates: DocumentSnapshot[], takeProof: () => void) {
  if (candidates.length > 10) throw conflict('LIMIT', 'Há muitas liberações individuais para conferir nesta competência.');
  const result = new Map<string, { reference: DeliveryReference; evidence: string }>();
  for (const candidate of candidates) {
    const version = candidate.get('closureVersion');
    if (!Number.isSafeInteger(version) || version < 1 || version > cycle.closureVersion) throw legacyConflict();
    if (candidate.get('deliveryProtocol') === 'monthly_seal_v1') continue;
    if (candidate.get('deliveryProtocol') !== undefined) throw legacyConflict();
    // A sealed individual row already gives the exposure and ancestry for this exact release.
    if (sealed.some((event) => event.manifest.channel === 'portal' && event.manifest.closureVersion === version
      && event.manifest.rows.some((row) => row.uid === line.uid && row.releaseId === candidate.id))) continue;
    takeProof(); takeProof();
    const versionRef = competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence).collection('versions').doc(String(version));
    const [full, origin] = await tx.getAll(candidate.ref, versionRef);
    const release = full.data() as ProviderClosureRelease | undefined;
    const manifestHash = origin.get('manifestHash'), organization = origin.get('organizationKey');
    if (!release || release.id !== full.id || release.workspaceId !== cycle.workspaceId || release.competence !== cycle.competence
      || release.closureVersion !== version || release.employeeUid !== line.uid || !safeId.test(release.grantId)
      || !safeId.test(release.memberId) || !safeId.test(release.officeId) || !digest.test(manifestHash)
      || origin.get('workspaceId') != null && origin.get('workspaceId') !== cycle.workspaceId
      || origin.get('competence') != null && origin.get('competence') !== cycle.competence
      || organization != null && !/^(none|(org|unit):[A-Za-z0-9_-]{1,128})$/.test(organization)
      || release.content?.employee.uid !== line.uid || release.content.closureVersion !== version
      || release.content.competence !== cycle.competence || release.content.employer.unitId !== release.employerUnitId
      || hash(release.content) !== release.contentHash || !digest.test(release.sourceHash) || !digest.test(release.employmentProofHash))
      throw legacyConflict();
    takeProof();
    const grant = (await deps.mainDb.collection('providerPortalGrants').doc(release.grantId).get()).data();
    const audit = grant && await legacyClosureAccessAudit(deps.mainDb, release, grant, takeProof);
    if (!audit) throw legacyConflict();
    const fiscal = await legacyFiscalProof(deps, tx, { ...cycle, closureVersion: version, closureManifestHash: manifestHash }, line,
      { historyId: release.historyId, revision: release.historyRevision, employerUnitId: release.employerUnitId,
        employerCnpj: release.content.employer.cnpj }, takeProof);
    if (fiscal.matches) {
      const cycleId = payrollCycleId(cycle.workspaceId, cycle.competence, organization ?? 'legacy', version);
      const evidence = hash([release.contentHash, release.sourceHash, release.employmentProofHash, fiscal.fiscalHash]);
      const other = result.get(cycleId);
      if (other && other.evidence !== evidence) throw legacyConflict();
      if (!other) result.set(cycleId, { evidence, reference: {
        cycleId, closureVersion: version, revision: 1, exposureId: hash(['individual-legacy', cycle.workspaceId, audit.id]),
        hash: hash([cycleId, release.id, evidence, grant.id, audit.id, audit.get('at'), release.memberId, release.officeId]) } });
    } else if (release.employerUnitId === line.employerUnitId || release.content.employer.cnpj === line.employerCnpj) throw legacyConflict();
  }
  return [...result.values()].map(({ reference }) => reference);
}

export async function deliveryPlan(deps: Databases, tx: Transaction, cycle: Cycle, lines: FiscalLine[],
  channel: DeliveryManifest['channel'], recipient: string[]) {
  if (!lines.length || lines.length > MAX_PEOPLE || new Set(lines.map((line) => line.uid)).size !== lines.length
    || lines.some((line) => !cycle.subjectKeys.includes(subjects + line.uid) || !safeId.test(line.employerUnitId)
      || !cnpj.test(line.employerCnpj) || !digest.test(line.proofHash))) throw legacyConflict();
  const guard = await tx.get(deps.hrDb.collection('dp_payrollDeliveryGuards').doc(hash([cycle.workspaceId, cycle.competence])));
  const guardRevision = guard.exists ? Number(guard.get('revision')) : 0;
  if (guard.exists && (guard.get('workspaceId') !== cycle.workspaceId || guard.get('competence') !== cycle.competence
    || !Number.isSafeInteger(guardRevision) || guardRevision < 1)) throw legacyConflict();
  const scope = (collection: FirebaseFirestore.CollectionReference) => collection
    .where('workspaceId', '==', cycle.workspaceId).where('competence', '==', cycle.competence);
  const legacyTeam = await tx.get(scope(deps.hrDb.collection('dp_payrollCycles'))
    .select('subjectKeys', 'status', 'portalEnabledAt', 'portalEnableId', 'sendState', 'latestReceiptVersionId', 'latestStatementVersionId')
    .limit(PAGE));
  if (legacyTeam.size >= PAGE) throw conflict('LIMIT', 'Há muitos ciclos nesta competência. Confira o histórico com o RH.');
  if (legacyTeam.docs.some((doc) => possibleLegacyExposure(doc) && (!Array.isArray(doc.get('subjectKeys'))
    || !doc.get('subjectKeys').length || doc.get('subjectKeys').some((key: unknown) => typeof key !== 'string'
      || !key.startsWith(subjects) || !safeId.test(key.slice(subjects.length)))))) throw legacyConflict();
  const cycles = new Map<string, DocumentSnapshot>(), eventRefs = new Map<string, FirebaseFirestore.DocumentReference>();
  let evidenceBytes = 0;
  let reads = Math.max(1, legacyTeam.size) + (channel === 'email' ? 2 + lines.length * 4 : 1);
  const checkLimit = () => {
    if (reads > TOTAL_DISCOVERY_READS) throw conflict('LIMIT', 'A conferência excedeu o limite de leituras. Consulte o RH.');
  };
  for (let offset = 0; offset < lines.length; offset += BATCH) {
    const keys = lines.slice(offset, offset + BATCH).map((line) => subjects + line.uid);
    const [cyclePage, eventPage] = await Promise.all([
      tx.get(scope(deps.hrDb.collection('dp_payrollCycles')).where('subjectKeys', 'array-contains-any', keys)
        .select('workspaceId', 'competence', 'subjectKeys', 'unitIds', 'status', 'closureVersion', 'closureManifestHash', 'revision',
          'portalEnabledAt', 'portalEnableId', 'portalMemberId', 'portalOfficeId', 'sendState', 'latestReceiptVersionId',
          'latestStatementVersionId', 'approvedStatementVersionId').limit(PAGE)),
      tx.get(scope(deps.hrDb.collection('dp_payrollCycleEvents')).where('subjectKeys', 'array-contains-any', keys).where('action', '==', exposure)
        .select('cycleId', 'deliveryBytes').limit(PAGE)),
    ]);
    if (cyclePage.size >= PAGE || eventPage.size >= PAGE) throw conflict('LIMIT', 'Há muitas remessas nesta competência. Confira o histórico com o RH.');
    reads += Math.max(1, cyclePage.size) + Math.max(1, eventPage.size);
    checkLimit();
    for (const doc of cyclePage.docs) cycles.set(doc.id, doc);
    for (const doc of eventPage.docs) {
      const size = doc.get('deliveryBytes');
      if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES) throw legacyConflict();
      if (!eventRefs.has(doc.id)) evidenceBytes += size;
      eventRefs.set(doc.id, doc.ref);
    }
  }
  if (eventRefs.size > 60 || evidenceBytes > TOTAL_EVIDENCE_BYTES)
    throw conflict('LIMIT', 'As exposições de origem excedem o limite da conferência.');
  let proofs = eventRefs.size;
  reads += proofs;
  checkLimit();
  const takeProof = () => {
    reads++;
    checkLimit();
    if (++proofs > MAX_PROOFS) throw conflict('LIMIT', 'A conferência excedeu o limite de provas. Consulte o RH.');
  };
  const documents = eventRefs.size ? await tx.getAll(...eventRefs.values()) : [];
  if (documents.reduce((size, doc) => size + Buffer.byteLength(JSON.stringify(doc.get('deliveryManifest') ?? {})), 0) > TOTAL_EVIDENCE_BYTES)
    throw conflict('LIMIT', 'Os manifestos de origem excedem o limite da conferência.');
  const events = documents.map((doc) => {
    const owner = cycles.get(doc.get('cycleId'));
    if (!owner) throw legacyConflict();
    return readDeliveryEvent(doc, { ...owner.data(), id: owner.id } as Cycle);
  }).sort((a, b) => a.revision - b.revision || a.id.localeCompare(b.id));
  const intakeUncertain = new Set<string>();
  for (const doc of cycles.values()) {
    if (doc.id === cycle.id || possibleLegacyExposure(doc)) continue;
    takeProof();
    takeProof();
    const intake = await Promise.all([deps.hrDb.collection('dp_payrollStatementVersions'), deps.hrDb.collection('dp_payrollReceiptVersions')]
      .map((collection) => tx.get(collection.where('workspaceId', '==', cycle.workspaceId).where('cycleId', '==', doc.id)
        .where('status', 'in', ['receiving', 'archive_failed']).select('status').limit(1))));
    if (intake.some((page) => !page.empty)) intakeUncertain.add(doc.id);
  }
  const releasesByUid = new Map<string, DocumentSnapshot[]>();
  for (let offset = 0; offset < lines.length; offset += BATCH) {
    const uids = lines.slice(offset, offset + BATCH).map((line) => line.uid);
    takeProof();
    const page = await tx.get(individualReleaseCandidates(deps.hrDb, cycle.workspaceId, cycle.competence, uids));
    if (page.size >= uids.length * 10 + 1) throw conflict('LIMIT', 'Há muitas liberações individuais nesta competência.');
    for (const candidate of page.docs) {
      takeProof();
      const uid = candidate.get('employeeUid');
      const entries = releasesByUid.get(uid) ?? [];
      entries.push(candidate);
      releasesByUid.set(uid, entries);
    }
  }
  const result: DeliveryRow[] = [];
  for (const line of [...lines].sort((a, b) => a.uid.localeCompare(b.uid))) {
    const matching = events.flatMap((event) => {
      const row = event.manifest.rows.find((item) => item.uid === line.uid);
      if (!row) return [];
      if (!sameEmployer(row, line)) {
        if (row.employerCnpj === line.employerCnpj || row.employerUnitId === line.employerUnitId) throw legacyConflict();
        return [];
      }
      return [{ event, row }];
    });
    const sameCycle = matching.filter(({ event }) => event.manifest.cycleId === cycle.id);
    const first = sameCycle[0];
    const ownCycle = cycles.get(cycle.id);
    const ownSend = ownCycle?.get('sendState');
    if (channel === 'portal' && sameCycle.some(({ event }) => event.manifest.channel === 'email')
      && !ownSend?.providerId) throw payrollMaterialTreatment();
    let legacyCopy: string | null = null;
    if (ownCycle && channel === 'portal' && ownSend && !ownSend.exposureId) {
      if (!ownSend.providerId) throw payrollMaterialTreatment();
      const legacy = await legacyReference(deps, tx, ownCycle, line, takeProof);
      if (!legacy.matches) throw legacyConflict();
      legacyCopy = legacy.reference.exposureId;
    }
    if (ownCycle?.get('portalEnableId') && !events.some((event) => event.id === ownCycle.get('portalEnableId'))) {
      const legacy = await legacyPortalReference(deps, tx, ownCycle, line, takeProof);
      if (!legacy.matches) throw legacyConflict();
      legacyCopy = legacy.reference.exposureId;
    }
    const prior = new Map<string, DeliveryReference>();
    const predecessor = new Map<string, DeliveryReference | null>();
    for (const { event, row } of matching) {
      if (event.manifest.cycleId === cycle.id) continue;
      if (event.manifest.closureVersion >= cycle.closureVersion) throw legacyConflict();
      if (!prior.has(event.manifest.cycleId)) {
        prior.set(event.manifest.cycleId, deliveryReference(event, row));
        predecessor.set(event.manifest.cycleId, row.antecedent);
      }
    }
    for (const doc of cycles.values()) {
      if (doc.id === cycle.id || !doc.get('subjectKeys').includes(subjects + line.uid)) continue;
      if (intakeUncertain.has(doc.id)) throw legacyConflict();
      if (!possibleLegacyExposure(doc)) continue;
      const sealed = events.filter((event) => event.manifest.cycleId === doc.id);
      if (sealed.length) {
        // A reservation without a recorded provider outcome is possible exposure, with unresolved effects.
        const send = doc.get('sendState');
        if (send && (!send.exposureId || !send.providerId) && sealed.some((event) => event.manifest.channel === 'email'
          && event.manifest.rows.some((row) => row.uid === line.uid))) throw payrollMaterialTreatment();
        if ((!doc.get('portalEnableId') || sealed.some((event) => event.id === doc.get('portalEnableId')))
          && (!send || sealed.some((event) => event.id === send.exposureId))) continue;
      }
      const legacy = await legacyReference(deps, tx, doc, line, takeProof);
      if (legacy.matches && !prior.has(doc.id)) prior.set(doc.id, legacy.reference);
    }
    const individual = await individualLegacyReferences(deps, tx, cycle, line, events, releasesByUid.get(line.uid) ?? [], takeProof);
    for (const reference of individual) {
      if (reference.cycleId === cycle.id) {
        legacyCopy ??= reference.exposureId;
      } else if (!prior.has(reference.cycleId)) {
        prior.set(reference.cycleId, reference);
      }
    }
    const sorted = [...prior.values()].sort((a, b) => b.closureVersion - a.closureVersion);
    if (sorted.some((ref, index) => ref.closureVersion >= cycle.closureVersion
      || index + 1 < sorted.length && (ref.closureVersion <= sorted[index + 1].closureVersion
        || hash(predecessor.get(ref.cycleId)) !== hash(sorted[index + 1])))) throw legacyConflict();
    const antecedent = sorted[0] ?? null;
    if (first && hash(first.row.antecedent) !== hash(antecedent)) throw legacyConflict();
    const copied = sameCycle.find(({ event }) => event.manifest.channel === 'portal' || event.manifest.channel !== channel
      || hash(event.manifest.recipient) !== hash(recipient));
    result.push({ ...line, antecedent, copyOf: copied?.event.id ?? legacyCopy, confirmation: first?.row.confirmation ?? null });
  }
  const manifest = { workspaceId: cycle.workspaceId, competence: cycle.competence, cycleId: cycle.id,
    closureVersion: cycle.closureVersion, closureManifestHash: cycle.closureManifestHash, channel, recipient, rows: result };
  return { guard, guardRevision, manifest, proofBudget: takeProof,
    previewHash: hash([cycle.revision, guardRevision, manifest]) };
}

type Plan = Awaited<ReturnType<typeof deliveryPlan>>;
export function deliveryPreview(plan: Plan) {
  return { deliveryHash: plan.previewHash, rectifications: plan.manifest.rows.flatMap((row) => row.antecedent
    ? [{ uid: row.uid, employerCnpj: row.employerCnpj, antecedent: row.antecedent,
      confirmed: Boolean(row.confirmation), copy: Boolean(row.copyOf) }] : []) };
}
/** Recheck the antecedent at dependent effects, even when no previous receipt was approved. */
export async function sealedPayrollAntecedent(db: Firestore, tx: Transaction, cycle: DocumentSnapshot, uid: string) {
  const ids = [...new Set([cycle.get('portalEnableId'), cycle.get('sendState.exposureId')].filter(Boolean))];
  if (ids.some((id) => !digest.test(id))) throw payrollMaterialTreatment();
  const events = ids.length ? await tx.getAll(...ids.map((id) => db.collection('dp_payrollCycleEvents').doc(id))) : [];
  const rows = events.flatMap((event) => {
    if (!event.exists) throw payrollMaterialTreatment();
    if (event.id === cycle.get('portalEnableId') && event.get('action') === 'portal_enabled') return [];
    return readDeliveryEvent(event, cycle.data() as Cycle).manifest.rows.filter((row) => row.uid === uid);
  });
  const prior = rows.find((row) => row.antecedent)?.antecedent ?? null;
  if (rows.some((row) => hash(row.antecedent) !== hash(prior)) || prior && prior.closureVersion >= cycle.get('closureVersion'))
    throw payrollMaterialTreatment();
  return prior;
}

export async function confirmDelivery(deps: Databases, tx: Transaction, plan: Plan, confirmations: DeliveryConfirmation[] = []) {
  const supplied = new Map(confirmations.map((item) => [item.uid, item]));
  const rows = [];
  for (const row of plan.manifest.rows) {
    const human = supplied.get(row.uid);
    supplied.delete(row.uid);
    if (!row.antecedent) {
      if (human) throw legacyConflict();
      rows.push(row);
      continue;
    }
    if (human && human.antecedentHash !== row.antecedent.hash || !human && !row.confirmation)
      throw conflict('CONFIRMATION_REQUIRED', 'Confirme por pessoa a retificação e a conferência com o escritório.');
    const confirmation = human ? { launched: human.launched, reference: human.reference, reason: human.reason } : row.confirmation;
    if (row.confirmation && hash(row.confirmation) !== hash(confirmation)) throw legacyConflict();
    const receiptId = hash([row.antecedent.cycleId, row.uid]);
    plan.proofBudget();
    plan.proofBudget();
    const { preview } = await currentPayrollPreview(deps.hrDb, plan.manifest.workspaceId, plan.manifest.competence, row.uid, tx);
    const scope = { workspaceId: plan.manifest.workspaceId, competence: plan.manifest.competence, uid: row.uid };
    await assertNoPriorPayrollEffect(deps.hrDb, tx, { ...scope, cycleId: row.antecedent.cycleId,
      closureVersion: row.antecedent.closureVersion },
    { previewId: preview.get('receiptId') === receiptId ? preview.id : undefined, chargeRead: plan.proofBudget });
    if (preview.exists && preview.get('cycleId') !== plan.manifest.cycleId && preview.get('receiptId') !== receiptId) {
      await assertNoPriorPayrollEffect(deps.hrDb, tx, { ...scope, cycleId: preview.get('cycleId'),
        closureVersion: preview.get('closureVersion') }, { previewId: preview.id, chargeRead: plan.proofBudget });
    }
    rows.push({ ...row, confirmation });
  }
  if (supplied.size) throw legacyConflict();
  const manifest = { ...plan.manifest, rows };
  if (Buffer.byteLength(JSON.stringify(manifest)) > MAX_BYTES)
    throw conflict('LIMIT', 'A remessa excedeu o limite do manifesto. Confira com o RH.');
  return manifest;
}

export function writeDelivery(tx: Transaction, plan: Plan, manifest: DeliveryManifest, cycle: Cycle, actorUid: string, at: string,
  ref: FirebaseFirestore.DocumentReference, confirmationEvidence: { clientPreviewHash: string | null; confirmationHash: string }) {
  tx.set(plan.guard.ref, { workspaceId: cycle.workspaceId, competence: cycle.competence, revision: plan.guardRevision + 1, updatedAt: at });
  tx.create(ref, { workspaceId: cycle.workspaceId, competence: cycle.competence, cycleId: cycle.id,
    unitIds: cycle.unitIds, action: exposure, revision: cycle.revision + 1, at,
    actorKeys: [subjects + actorUid], subjectKeys: manifest.rows.map((row) => subjects + row.uid),
    ...(manifest.channel === 'portal' ? { recipientKey: 'main.providerMembers:' + manifest.recipient[2], recipientMemberId: manifest.recipient[2] } : {}),
    ...confirmationEvidence, deliveryManifest: manifest, deliveryManifestHash: hash(manifest),
    deliveryBytes: Buffer.byteLength(JSON.stringify(manifest)), exposureState: 'possible' });
}

export function publicDeliveryRow(row: DeliveryRow) {
  return { kind: row.antecedent ? 'rectification' as const : 'initial' as const,
    copy: Boolean(row.copyOf), previousVersion: row.antecedent?.closureVersion ?? null,
    previousCycleId: row.antecedent?.cycleId ?? null, launched: row.confirmation?.launched ?? null };
}

export function deliveryInstruction(row: ReturnType<typeof publicDeliveryRow>) {
  const prefix = row.copy ? 'Cópia da mesma instrução. Processe esta remessa uma única vez. ' : '';
  if (row.kind === 'initial') return prefix + 'Primeira remessa desta pessoa.';
  return prefix + `Retificação do fechamento v${row.previousVersion}, remessa ${row.previousCycleId}. ` +
    (row.launched ? 'Lançamento anterior confirmado. Ajustar o registro existente.' : 'Lançamento anterior conferido como pendente. Usar apenas esta versão.');
}
