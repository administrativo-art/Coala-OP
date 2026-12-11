import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { personClosureView } from '@/features/dp/time-adjustments/closure-view';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import { mirrorSnapshotHash, type MirrorSnapshot } from '@/features/dp/time-adjustments/mirror-core';
import { readEmploymentHeadVersionForSystem } from '@/features/dp/employment-reference/service.server';
import type { EmploymentHistory } from '@/features/dp/employment-reference/resolve';

import { assertCurrentPayrollTeam } from './launch-team.server';
import type { RegionalPayrollCycle } from './model';
import { ownPayrollPreviewQuerySchema, releasePayrollPreviewSchema, releaseReadinessSchema } from './model';
import { assertPayslipCoverage } from './payslip-coverage.server';
import { assertPayrollCyclePermission } from './service.server';
import { payrollRubricCatalogId, statementPrintedPersonSchema } from './statement';
import { payrollSemanticHash as digest } from './semantic-hash';
import { coveredPayrollUnits } from './preview-units';
import { deliverPayrollNotice } from './payroll-notification.server';
import { currentPayrollPreview, payrollPreviewId } from './preview-head.server';
import { sealedPayrollAntecedent } from './delivery.server';
import { assertNoPriorPayrollEffect, payrollMaterialTreatment } from './rectification-effects.server';

const fail = (code: string, safeMessage: string, kind: 'CONFLICT' | 'AUTHORIZATION' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage });
export { payrollPreviewId };
const receiptId = (cycleId: string, uid: string) => digest([cycleId, uid]);
const approvedReceipts = (db: Firestore, workspaceId: string, uid: string, competence: string, cycleId: string) =>
  db.collection('dp_payrollReceipts').where('workspaceId', '==', workspaceId)
    .where('uid', '==', uid).where('competence', '==', competence).where('cycleId', '==', cycleId)
    .where('status', '==', 'approved').limit(2);
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  coverage: typeof assertPayslipCoverage };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(), coverage: assertPayslipCoverage };
type Part = { status?: string; version?: number; manifestHash?: string; unitIds?: string[]; frozenDays?: Record<string, string> };

/** One completed month, with every frozen part validated. No first/maximum regional version fallback. */
async function completeMonth(deps: Dependencies, workspaceId: string, competence: string, uid: string,
  expectedVersion: number) {
  const closure = await competenceDocument(deps.hrDb, workspaceId, competence).get();
  const data = closure.data() as { workspaceId?: string; status?: string; version?: number;
    organizations?: Record<string, Part>; completions?: Record<string, { version: number; parts: Record<string, number> } | null> } | undefined;
  const view = personClosureView(data, uid);
  if (!data || data.workspaceId !== workspaceId || view?.status !== 'closed' || view.version !== expectedVersion)
    throw fail('DP_PAYROLL_PREVIEW_MONTH_INCOMPLETE', 'O fechamento completo da pessoa mudou ou ainda não terminou.');
  const completion = data.organizations ? data.completions?.[uid] : null;
  const parts = completion?.parts ?? { whole: expectedVersion };
  if (data.organizations && (!completion || completion.version !== expectedVersion || !Object.keys(parts).length
    || Object.entries(parts).some(([key, version]) => data.organizations?.[key]?.status !== 'closed'
      || data.organizations?.[key]?.version !== version || !data.organizations?.[key]?.frozenDays?.[uid])))
    throw fail('DP_PAYROLL_PREVIEW_PARTS_CHANGED', 'Uma parte congelada do mês mudou.');
  const person = await closure.ref.collection('versions').doc(String(expectedVersion)).collection('people').doc(uid).get();
  if (!person.exists || person.get('uid') !== uid || data.organizations && Object.keys(parts).length > 1
    && person.get('completes') !== true)
    throw fail('DP_PAYROLL_PREVIEW_PERSON_MISSING', 'O mês reunido da pessoa não está disponível.');
  const mirror = await closure.ref.collection('versions').doc(String(expectedVersion)).collection('mirrors').doc(uid).get();
  const snapshot = mirror.get('snapshot') as MirrorSnapshot | undefined;
  if (!mirror.exists || !snapshot || snapshot.workspaceId !== workspaceId || snapshot.competence !== competence
    || snapshot.employee.uid !== uid || snapshot.closureVersion !== expectedVersion
    || mirrorSnapshotHash(snapshot) !== mirror.get('snapshotHash') || snapshot.truncated)
    throw fail('DP_PAYROLL_PREVIEW_MIRROR_MISSING', 'Gere e confira o espelho completo antes de disponibilizar o contracheque.');
  const partManifest = Object.entries(parts).sort(([a], [b]) => a.localeCompare(b)).map(([key, version]) => ({ key, version,
    hash: key === 'whole' ? String((view as { manifestHash?: string }).manifestHash ?? '')
      : String(data.organizations?.[key]?.manifestHash ?? '') }));
  if (partManifest.some((part) => !part.hash)) throw fail('DP_PAYROLL_PREVIEW_PARTS_CHANGED', 'Manifesto do fechamento incompleto.');
  return { closureRef: closure.ref, person, mirror, completion: parts, partManifest, organizations: data.organizations,
    snapshot, mirrorHash: String(mirror.get('snapshotHash')) };
}

export async function loadPayrollPreviewSource(actor: ServerUserContext, cycleId: string, uid: string,
  expectedClosureVersion?: number, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const [cycle, user] = await Promise.all([deps.hrDb.collection('dp_payrollCycles').doc(cycleId).get(),
    deps.mainDb.collection('users').doc(uid).get()]);
  const competence = String(cycle.get('competence') ?? ''), employeeId = String(user.get('hrEmployeeId') ?? '');
  if (!cycle.exists || cycle.get('workspaceId') !== actor.workspace_id || !/^[A-Za-z0-9_-]{1,180}$/.test(uid)
    || !user.exists || user.get('workspaceId') && user.get('workspaceId') !== actor.workspace_id
    || !/^[A-Za-z0-9_-]{1,180}$/.test(employeeId))
    throw fail('DP_PAYROLL_PREVIEW_SOURCE_MISSING', 'Fonte da pessoa indisponível.');
  await assertCurrentPayrollTeam(deps.hrDb, cycle.data() as RegionalPayrollCycle);
  const employee = await deps.hrDb.collection('employees').doc(employeeId).get();
  if (!employee.exists || employee.get('auth_uid') !== uid || !((cycle.get('subjectKeys') ?? []) as string[]).includes(`main.users:${uid}`))
    throw fail('DP_PAYROLL_PREVIEW_OWNER_INVALID', 'Vínculo da pessoa com a regional não comprovado.');
  if (user.get('isActive') === false) throw fail('DP_PAYROLL_PREVIEW_OWNER_INVALID', 'Titular inativo; confira antes de disponibilizar.');
  const selected = await approvedReceipts(deps.hrDb, actor.workspace_id, uid, competence, cycle.id).get();
  if (selected.size > 1) throw fail('DP_PAYROLL_PREVIEW_MULTIPLE_RECEIPTS', 'Há dois recibos aprovados no ciclo vigente.');
  const receipt = selected.docs[0];
  if (!receipt || receipt.id !== receiptId(cycle.id, uid))
    throw fail('DP_PAYROLL_PREVIEW_SOURCE_STALE', 'O recibo aprovado deste ciclo está indisponível.');
  const versionId = String(receipt.get('versionId') ?? ''), statementId = String(receipt.get('approvedStatementVersionId') ?? '');
  if ([versionId, statementId, receipt.get('pageId'), receipt.get('bindingId'), receipt.get('derivedDocumentId')]
    .some((id) => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,180}$/.test(id)))
    throw fail('DP_PAYROLL_PREVIEW_SOURCE_STALE', 'As referências do recibo precisam de conferência.');
  const [page, artifact, statement, binding] = await Promise.all([
    deps.hrDb.collection('dp_payrollReceiptPages').doc(String(receipt.get('pageId') ?? '')).get(),
    deps.hrDb.collection('employeeDocuments').doc(String(receipt.get('derivedDocumentId') ?? '')).get(),
    deps.hrDb.collection('dp_payrollStatementVersions').doc(statementId).get(),
    deps.hrDb.collection('dp_payrollIdentityBindings').doc(String(receipt.get('bindingId') ?? '')).get(),
  ]);
  if (!receipt.exists || receipt.get('workspaceId') !== actor.workspace_id || receipt.get('uid') !== uid
    || receipt.get('employeeId') !== employeeId || receipt.get('status') !== 'approved'
    || !(receipt.get('subjectKeys') as string[] | undefined)?.includes(`main.users:${uid}`)
    || !(receipt.get('subjectKeys') as string[] | undefined)?.includes(`hr.employees:${employeeId}`)
    || cycle.get('approvedStatementVersionId') !== statementId
    || cycle.get('approvedStatementHash') !== receipt.get('approvedStatementHash')
    || page.get('versionId') !== versionId || page.get('analysisHash') !== receipt.get('analysisHash')
    || page.get('visualHash') !== receipt.get('attestedVisualHash')
    || artifact.get('workspaceId') !== actor.workspace_id || artifact.get('status') !== 'stored'
    || artifact.get('accessPolicyId') !== 'ADMIN_ONLY' || artifact.get('contentHash') !== receipt.get('derivedHash')
    || !String(artifact.get('storagePath') ?? '').startsWith(`hr/payroll-cycles/${actor.workspace_id}/${cycle.id}/people/${uid}/receipts/${versionId}/`)
    || artifact.get('sourceVisualHash') !== page.get('visualHash')
    || statement.get('workspaceId') !== actor.workspace_id || statement.get('cycleId') !== cycle.id
    || statement.get('status') !== 'approved' || statement.get('statementHash') !== cycle.get('approvedStatementHash')
    || binding.get('uid') !== uid || binding.get('employeeId') !== employeeId
    || binding.get('version') !== receipt.get('bindingVersion'))
    throw fail('DP_PAYROLL_PREVIEW_SOURCE_STALE', 'Recibo, extrato ou vínculo mudou desde a conferência.');
  const printed = statementPrintedPersonSchema.safeParse((page.get('suggestion') as { people?: unknown[] } | undefined)?.people?.[0]);
  if (!printed.success || printed.data.employerCnpj !== binding.get('employerCnpj')
    || printed.data.printedCompetence !== competence
    || printed.data.employerCnpj !== receipt.get('employerCnpj') && receipt.get('employerCnpj')
    || printed.data.ambiguous || printed.data.continuesOnNextPage || printed.data.warnings.length)
    throw fail('DP_PAYROLL_PREVIEW_PRINTED_INVALID', 'Dados impressos do recibo inconsistentes.');
  const month = await completeMonth(deps, actor.workspace_id, competence, uid,
    expectedClosureVersion ?? Number(cycle.get('closureVersion')));
  if (month.snapshot.employer.cnpj !== printed.data.employerCnpj)
    throw fail('DP_PAYROLL_PREVIEW_EMPLOYER_MISMATCH', 'Empregador do espelho e do recibo divergem; confira o histórico fiscal.');
  const head = await readEmploymentHeadVersionForSystem({ workspaceId: actor.workspace_id, userId: uid, database: deps.mainDb });
  if (!head || head.historyId !== binding.get('employmentHistoryId') || head.revision !== binding.get('employmentRevision'))
    throw fail('DP_PAYROLL_PREVIEW_EMPLOYMENT_STALE', 'Histórico fiscal publicado mudou desde a conferência.');
  const historyDoc = await deps.mainDb.collection('dp_employmentReferenceHistories').doc(head.historyId).get();
  const history = historyDoc.data() as EmploymentHistory | undefined;
  const unitIds = history && history.workspaceId === actor.workspace_id && history.historyId === head.historyId
    && history.revision === head.revision ? coveredPayrollUnits(history, competence, uid,
      printed.data.employerCnpj!, month.partManifest, month.organizations) : null;
  if (!unitIds) throw fail('DP_PAYROLL_PREVIEW_UNITS_UNPROVEN', 'Unidades da pessoa no mês não estão comprovadas pelas partes congeladas e histórico fiscal.');
  return { deps, cycle, receipt, page, artifact, statement, binding, user, employee, employeeId, competence, printed: printed.data, month, unitIds };
}

export async function readPayrollReleaseReadiness(actor: ServerUserContext, raw: unknown,
  injected: Partial<Dependencies> = {}) {
  const parsed = releaseReadinessSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'releaseReceipts');
  const source = await loadPayrollPreviewSource(actor, parsed.cycleId, parsed.uid, undefined, deps);
  await assertOrganizationAccess(actor, deps.mainDb, String(source.cycle.get('organizationKey')) as ClosureOrganizationKey,
    (source.cycle.get('unitIds') ?? []) as string[]);
  await deps.coverage(actor.workspace_id, source.unitIds);
  const { preview: existing, revision } = await currentPayrollPreview(deps.hrDb, actor.workspace_id, source.competence, parsed.uid);
  if (existing.exists && (existing.get('workspaceId') !== actor.workspace_id || existing.get('uid') !== parsed.uid
    || existing.get('competence') !== source.competence))
    throw fail('DP_PAYROLL_PREVIEW_SOURCE_STALE', 'Prévia pessoal inconsistente; confira antes de disponibilizar.');
  return { cycleId: source.cycle.id, uid: parsed.uid, receiptVersionId: source.receipt.get('versionId'),
    receiptHash: source.receipt.get('receiptHash'), visualHash: source.page.get('visualHash'),
    closureVersion: source.month.snapshot.closureVersion, expectedCycleRevision: source.cycle.get('revision'),
    expectedPreviewRevision: revision, existingPreviewId: existing.id, existingStatus: existing.exists ? existing.get('status') : null,
    replacesPreview: existing.exists && existing.get('receiptId') !== source.receipt.id };
}

/** Human release freezes a new edition and advances the person's monthly head atomically. */
export async function releasePayrollPreview(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = releasePayrollPreviewSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'releaseReceipts');
  const source = await loadPayrollPreviewSource(actor, input.cycleId, input.uid, input.closureVersion, deps);
  await assertOrganizationAccess(actor, deps.mainDb, String(source.cycle.get('organizationKey')) as ClosureOrganizationKey,
    (source.cycle.get('unitIds') ?? []) as string[]);
  if (source.cycle.get('revision') !== input.expectedCycleRevision || source.receipt.get('versionId') !== input.receiptVersionId
    || source.receipt.get('receiptHash') !== input.receiptHash || source.page.get('visualHash') !== input.visualHash)
    throw fail('DP_PAYROLL_PREVIEW_CAS', 'A fonte mudou. Atualize a prévia.');
  const unitIds = source.unitIds;
  await deps.coverage(actor.workspace_id, unitIds);
  const manifest = (source.statement.get('rubricManifest') ?? []) as Array<{ id: string; version: number; evidenceHash: string }>;
  if (manifest.length > 500) throw fail('DP_PAYROLL_PREVIEW_RUBRIC_LIMIT', 'Catálogo excede o limite da prévia.');
  const rubricIds = [...new Set(source.printed.lines.map((line) => payrollRubricCatalogId(actor.workspace_id,
    source.printed.employerCnpj!, line.code ?? '')))];
  if (rubricIds.some((id) => !manifest.find((item) => item.id === id)))
    throw fail('DP_PAYROLL_PREVIEW_RUBRIC_STALE', 'Confirmações públicas da rubrica não estão completas.');
  const events = await Promise.all(rubricIds.map((id) => {
    const pinned = manifest.find((item) => item.id === id)!;
    return deps.hrDb.collection('dp_payrollRubricEvents').doc(`${id}_${pinned.version}`).get();
  }));
  if (events.some((event, index) => !event.exists || event.get('workspaceId') !== actor.workspace_id
    || event.get('evidenceHash') !== manifest.find((item) => item.id === rubricIds[index])!.evidenceHash))
    throw fail('DP_PAYROLL_PREVIEW_RUBRIC_STALE', 'Explicação histórica da rubrica indisponível.');
  const publicRubrics = Object.fromEntries(events.map((event, index) => [rubricIds[index], {
    version: event.get('version'), explanation: event.get('explanation') ?? null,
    calculationCoverage: 'not_validated' as const }]));
  const lines = source.printed.lines.map((line) => ({ ...line,
    publicExplanation: publicRubrics[payrollRubricCatalogId(actor.workspace_id, source.printed.employerCnpj!, line.code ?? '')]?.explanation ?? null }));
  const freeze = { schemaVersion: 1, workspaceId: actor.workspace_id, uid: input.uid, employeeId: source.employeeId,
    competence: source.competence, cycleId: source.cycle.id, receiptId: source.receipt.id,
    receiptVersionId: input.receiptVersionId, receiptHash: input.receiptHash, visualHash: input.visualHash,
    derivedDocumentId: source.artifact.id, derivedHash: String(source.artifact.get('contentHash')),
    statementVersionId: source.statement.id, statementHash: String(source.statement.get('statementHash')),
    employerCnpj: source.printed.employerCnpj, closureVersion: input.closureVersion,
    closureParts: source.month.partManifest, mirrorHash: source.month.mirrorHash,
    mirrorSnapshot: source.month.snapshot, printed: { ...source.printed, lines },
    rubricManifest: manifest.filter((item) => rubricIds.includes(item.id)), unitIds };
  const previewHash = digest(freeze);
  const id = digest([actor.workspace_id, source.competence, `main.users:${input.uid}`, previewHash]);
  const ref = deps.hrDb.collection('dp_payrollPersonPreviews').doc(id);
  const pinned = [source.receipt, source.page, source.artifact, source.statement, source.binding, source.employee, source.month.person, source.month.mirror];
  const rechecked = await loadPayrollPreviewSource(actor, input.cycleId, input.uid, input.closureVersion, deps);
  if (!rechecked.user.updateTime?.isEqual(source.user.updateTime!) || !rechecked.binding.updateTime?.isEqual(source.binding.updateTime!)
    || digest(rechecked.unitIds) !== digest(unitIds))
    throw fail('DP_PAYROLL_PREVIEW_CAS', 'A identidade fiscal ou as unidades mudaram durante a conferência.');
  const result = await deps.hrDb.runTransaction(async (tx) => {
    const [currentHead, existing, cycle, closure, selected, ...fresh] = await Promise.all([
      currentPayrollPreview(deps.hrDb, actor.workspace_id, source.competence, input.uid, tx), tx.get(ref),
      tx.get(source.cycle.ref), tx.get(source.month.closureRef),
      tx.get(approvedReceipts(deps.hrDb, actor.workspace_id, input.uid, source.competence, input.cycleId)),
      ...pinned.map((doc) => tx.get(doc.ref))]);
    await assertCurrentPayrollTeam(deps.hrDb, cycle.data() as RegionalPayrollCycle, tx, closure);
    const previous = currentHead.preview;
    const same = previous.exists && previous.get('previewHash') === previewHash;
    const current = personClosureView(closure.data() as { status?: string; version?: number; organizations?: Record<string, Part>;
      completions?: Record<string, { version: number; parts: Record<string, number> } | null> } | undefined, input.uid);
    if (cycle.get('revision') !== input.expectedCycleRevision || selected.size !== 1 || selected.docs[0].id !== source.receipt.id
      || fresh.some((doc, index) => !doc.updateTime?.isEqual(pinned[index].updateTime!))
      || current?.status !== 'closed' || current.version !== input.closureVersion)
      throw fail('DP_PAYROLL_PREVIEW_CAS', 'A fonte mudou durante a disponibilização.');
    if (same) return { previewId: previous.id, previewHash, replayed: true };
    if (existing.exists || currentHead.revision !== (input.expectedPreviewRevision ?? 0))
      throw fail('DP_PAYROLL_PREVIEW_CAS', 'A versão vigente mudou. Confira antes de disponibilizar.');
    if (previous.exists) {
      const predecessor = source.receipt.get('supersedesReceipt');
      if (previous.get('employeeId') !== source.employeeId || predecessor?.id !== previous.get('receiptId')
        || predecessor?.receiptHash !== previous.get('receiptHash'))
        throw fail('DP_PAYROLL_PREVIEW_PREDECESSOR', 'O recibo vigente precisa comprovar a substituição do anterior.');
    }
    const antecedent = await sealedPayrollAntecedent(deps.hrDb, tx, cycle, input.uid);
    if (previous.exists && antecedent && previous.get('cycleId') !== antecedent.cycleId) throw payrollMaterialTreatment();
    if (antecedent || previous.exists) {
      await assertNoPriorPayrollEffect(deps.hrDb, tx, { workspaceId: actor.workspace_id, uid: input.uid, competence: source.competence, employeeId: source.employeeId,
        cycleId: antecedent?.cycleId ?? previous.get('cycleId'), closureVersion: antecedent?.closureVersion ?? previous.get('closureVersion') },
      { previewId: previous.exists ? previous.id : undefined });
    }
    const at = deps.now().toISOString();
    const version = currentHead.revision + 1;
    const subjectKeys = [`main.users:${input.uid}`, `hr.employees:${source.employeeId}`];
    const actorKeys = [`main.users:${actor.decoded.uid}`];
    tx.create(ref, { ...freeze, id, previewHash, status: 'available', operationId: input.operationId,
      version, supersedes: previous.exists ? previous.id : null,
      signatureStatus: 'not_started', conversationStatus: 'none', noticePending: true,
      createdAt: at, releasedBy: actor.decoded.uid, subjectKeys, actorKeys });
    tx.set(currentHead.head.ref, { workspaceId: actor.workspace_id, competence: source.competence, uid: input.uid,
      employeeId: source.employeeId, currentPreviewId: id, currentPreviewHash: previewHash,
      revision: version, unitIds, subjectKeys, actorKeys, updatedAt: at });
    if (previous.exists) tx.update(previous.ref, { supersededBy: id, noticePending: false });
    tx.create(deps.hrDb.collection('dp_payrollPersonPreviewEvents').doc(`${id}_released`), {
      workspaceId: actor.workspace_id, previewId: id, action: 'released', previewHash, at,
      recipientUid: input.uid, notificationKind: 'released', notificationStatus: 'pending',
      subjectKeys, actorKeys, unitIds, version, supersedes: previous.exists ? previous.id : null });
    return { previewId: id, previewHash, replayed: false };
  });
  const notice = deps.hrDb.collection('dp_payrollPersonPreviewEvents').doc(`${result.previewId}_released`);
  if (!result.replayed || (await notice.get()).exists)
    await deliverPayrollNotice(notice, actor.workspace_id, input.uid, 'released', deps);
  return result;
}

export async function readOwnPayrollPreview(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = ownPayrollPreviewQuerySchema.parse(raw), deps = { ...defaults, ...injected }, uid = actor.decoded.uid;
  if (actor.viewAs || !/^[A-Za-z0-9_-]{1,180}$/.test(uid))
    throw fail('DP_PAYROLL_PREVIEW_OWNER_DENIED', 'Consulte apenas seus contracheques.', 'AUTHORIZATION');
  const user = await deps.mainDb.collection('users').doc(uid).get();
  const employeeId = String(user.get('hrEmployeeId') ?? '');
  const employee = employeeId ? await deps.hrDb.collection('employees').doc(employeeId).get() : null;
  if (!user.exists || user.get('workspaceId') && user.get('workspaceId') !== actor.workspace_id
    || !employee?.exists || employee.get('auth_uid') !== uid)
    throw fail('DP_PAYROLL_PREVIEW_OWNER_DENIED', 'Vínculo do titular indisponível.', 'AUTHORIZATION');
  const own = (doc: FirebaseFirestore.DocumentSnapshot) => doc.exists && doc.get('workspaceId') === actor.workspace_id
    && doc.get('uid') === uid && doc.get('employeeId') === employeeId
    && (doc.get('subjectKeys') as string[] | undefined)?.includes(`main.users:${uid}`)
    && (doc.get('subjectKeys') as string[] | undefined)?.includes(`hr.employees:${employeeId}`);
  if (input.view === 'detail') {
    const doc = input.previewId ? await deps.hrDb.collection('dp_payrollPersonPreviews').doc(input.previewId).get()
      : (await currentPayrollPreview(deps.hrDb, actor.workspace_id, input.competence!, uid)).preview;
    if (!doc.exists) return { status: 'not_available' as const };
    if (!own(doc) || doc.get('competence') !== input.competence)
      throw fail('DP_PAYROLL_PREVIEW_OWNER_DENIED', 'Prévia não pertence ao titular.', 'AUTHORIZATION');
    const printed = doc.get('printed') as { lines: unknown[]; bases: unknown[]; totals: unknown[] };
    const mirror = doc.get('mirrorSnapshot') as MirrorSnapshot;
    return { status: doc.get('status'), previewId: doc.id, version: doc.get('version') ?? 1,
      supersedes: doc.get('supersedes') ?? null, supersededBy: doc.get('supersededBy') ?? null,
      previewHash: doc.get('previewHash'), competence: input.competence,
      employerCnpj: doc.get('employerCnpj'), receiptVersionId: doc.get('receiptVersionId'),
      printed: { lines: printed.lines, bases: printed.bases, totals: printed.totals },
      point: { days: mirror.days, employer: mirror.employer, truncated: mirror.truncated },
      conversationStatus: doc.get('conversationStatus') ?? 'none', signatureStatus: doc.get('signatureStatus') ?? 'not_started' };
  }
  if (input.view === 'notices') {
    const cursor = input.cursor ? await deps.hrDb.collection('dp_payrollPersonPreviews').doc(input.cursor).get() : null;
    if (cursor && !own(cursor)) throw fail('DP_PAYROLL_PREVIEW_CURSOR_INVALID', 'Atualize seus avisos pessoais.');
    let query = deps.hrDb.collection('dp_payrollPersonPreviews').where('workspaceId', '==', actor.workspace_id)
      .where('uid', '==', uid).where('noticePending', '==', true)
      .orderBy('competence', 'desc').orderBy('__name__').limit(input.limit + 1);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    if (page.docs.some((doc) => !own(doc))) throw fail('DP_PAYROLL_PREVIEW_OWNER_DENIED', 'Fonte pessoal inconsistente.', 'AUTHORIZATION');
    const rows = page.docs.slice(0, input.limit);
    const heads = await deps.hrDb.runTransaction((tx) => Promise.all(rows.map((doc) =>
      currentPayrollPreview(deps.hrDb, actor.workspace_id, doc.get('competence'), uid, tx))), { readOnly: true });
    return { items: rows.filter((doc, index) => heads[index].preview.id === doc.id).map((doc) => ({ competence: doc.get('competence'),
      previewHash: doc.get('previewHash'), signatureStatus: doc.get('signatureStatus') ?? 'not_started',
      conversationStatus: doc.get('conversationStatus') ?? 'none' })),
      nextCursor: page.size > input.limit ? page.docs[input.limit - 1].id : null,
      hasMore: page.size > input.limit };
  }
  const cursor = input.cursor ? await deps.hrDb.collection('dp_payrollPersonPreviews').doc(input.cursor).get() : null;
  if (cursor && (!own(cursor) || !String(cursor.get('competence') ?? '').startsWith(`${input.year}-`)))
    throw fail('DP_PAYROLL_PREVIEW_CURSOR_INVALID', 'Atualize seus contracheques.');
  const months = Array.from({ length: 12 }, (_, i) => `${input.year}-${String(i + 1).padStart(2, '0')}`)
    .filter((month) => !cursor || month > cursor.get('competence'));
  const heads = await deps.hrDb.runTransaction((tx) => Promise.all(months.map((month) =>
    currentPayrollPreview(deps.hrDb, actor.workspace_id, month, uid, tx))), { readOnly: true });
  const page = heads.map(({ preview }) => preview).filter((doc) => doc.exists);
  if (page.some((doc) => !own(doc))) throw fail('DP_PAYROLL_PREVIEW_OWNER_DENIED', 'Fonte pessoal inconsistente.', 'AUTHORIZATION');
  return { items: page.slice(0, input.limit).map((doc) => ({ competence: doc.get('competence'), previewId: doc.id,
    version: doc.get('version') ?? 1,
    status: doc.get('status'), previewHash: doc.get('previewHash'), signatureStatus: doc.get('signatureStatus') ?? 'not_started',
    conversationStatus: doc.get('conversationStatus') ?? 'none' })),
    nextCursor: page.length > input.limit ? page[input.limit - 1].id : null };
}
