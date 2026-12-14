import 'server-only';

import { createHash } from 'node:crypto';
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import { readEmploymentHeadVersionForSystem } from '@/features/dp/employment-reference/service.server';
import { validEmploymentHistory, type EmploymentHistory } from '@/features/dp/employment-reference/resolve';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { assertCurrentPayrollTeam } from './launch-team.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { canAccessUnit } from '@/lib/unit-access';
import { approveStatementSchema, bindStatementIdentitySchema, statementIdentityCandidatesSchema, statementPageQuerySchema, statementPersonReviewSchema, type RegionalPayrollCycle } from './model';
import { readPayrollPdfPages } from './pdf-pages.server';
import { analyzePrintedPerson, compareStatementFindings, manuallyAcceptableStatementFindings, payrollRubricCatalogId, statementApprovalGate, statementFindingId, statementPageSchema, suggestStatementPage, type Finding, type StatementPrintedPerson } from './statement';
import { payrollContactId } from './contact.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { assertPayrollCyclePermission } from './service.server';
import { checkFiscalEmployerForCompetence } from './fiscal-employer';
import { payrollSemanticHash } from './semantic-hash';
import { pageProvesCompetence } from './printed-competence';
import { GOAL_BONUS_SOURCE_CHANGED, goalBonusStatementCents, type GoalBonusComparison, type GoalBonusReference } from './goal-bonus';
import { readPayrollGoalBonuses } from './goal-bonus-reader.server';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, message: string, kind: 'CONFLICT' | 'DATA_INTEGRITY' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage: message });
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date; readFile: (path: string) => Promise<Buffer>;
  suggest: typeof suggestStatementPage };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(), suggest: suggestStatementPage,
  async readFile(path) { assertPayrollExternalProvider('storage'); return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; } };
const reviewId = (versionId: string, uid: string) => hash(`${versionId}:${uid}`);
const goalSourceChanged = () => fail(GOAL_BONUS_SOURCE_CHANGED,
  'A referência de Metas mudou. Recarregue a análise e registre uma nova conferência da pessoa antes de aprovar.');

function currentStatementBinding(binding: FirebaseFirestore.DocumentSnapshot, cycle: RegionalPayrollCycle,
  version: FirebaseFirestore.DocumentSnapshot) {
  const uid = binding.get('uid'), employeeId = binding.get('employeeId'), keys = binding.get('subjectKeys');
  return typeof uid === 'string' && typeof employeeId === 'string'
    && cycle.subjectKeys.includes(`main.users:${uid}`) && Array.isArray(keys)
    && keys.includes(`main.users:${uid}`) && keys.includes(`hr.employees:${employeeId}`)
    && binding.get('workspaceId') === cycle.workspaceId && binding.get('competence') === cycle.competence
    && binding.get('statementVersionId') === version.id && binding.get('statementHash') === version.get('statementHash');
}

function compareGoalBonus(reference: GoalBonusReference, lines: StatementPrintedPerson['lines'],
  input: { referenceHash: string; lineIndices: number[]; justification?: string } | undefined): GoalBonusComparison {
  if (input ? input.referenceHash !== reference.hash : reference.totalCents !== null) throw goalSourceChanged();
  if (reference.totalCents === null) {
    if (input?.lineIndices.length || input?.justification) throw goalSourceChanged();
    return { reference, lineIndices: [], statementCents: null, differenceCents: null, justification: null };
  }
  const lineIndices = [...input!.lineIndices].sort((a, b) => a - b);
  const statementCents = goalBonusStatementCents(lines, lineIndices);
  if (statementCents === null) throw fail('DP_PAYROLL_GOAL_LINES_INVALID', 'Selecione apenas linhas válidas dos proventos transcritos.');
  const differenceCents = statementCents - reference.totalCents;
  if (differenceCents !== 0 && !input?.justification) {
    throw fail('DP_PAYROLL_GOAL_DIFFERENCE_UNEXPLAINED', 'Justifique a diferença entre os proventos designados e a premiação apurada.');
  }
  return { reference, lineIndices, statementCents, differenceCents, justification: input?.justification ?? null };
}

/** Only the frozen roster, 50 per page; returns a minimum UI label and exact reciprocal IDs. */
export async function listStatementIdentityCandidates(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = statementIdentityCandidatesSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await getCycle(actor, input.cycleId, 'bindIdentity', deps);
  let lastUid = '';
  if (input.cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (parsed.cycleId !== cycle.id || typeof parsed.lastUid !== 'string' || !cycle.subjectKeys.includes(`main.users:${parsed.lastUid}`)) throw new Error();
      lastUid = parsed.lastUid;
    } catch { throw fail('DP_PAYROLL_CANDIDATE_CURSOR_INVALID', 'Atualize a lista de pessoas.'); }
  }
  const ordered = [...cycle.subjectKeys].map((key) => key.slice('main.users:'.length)).sort();
  const after = lastUid ? ordered.findIndex((uid) => uid === lastUid) + 1 : 0;
  const page = ordered.slice(after, after + input.limit), hasMore = after + input.limit < ordered.length;
  const users = page.length ? await deps.mainDb.getAll(...page.map((uid) => deps.mainDb.collection('users').doc(uid))) : [];
  const employees = await Promise.all(users.map(async (user) => {
    const id = user.get('hrEmployeeId');
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,180}$/.test(id)
      ? deps.hrDb.collection('employees').doc(id).get() : null;
  }));
  const candidates = users.flatMap((user, index) => {
    const employee = employees[index];
    if (!user.exists || !employee?.exists || employee.get('auth_uid') !== user.id) return [];
    const cpf = String(employee.get('cpf') ?? '').replace(/\D/g, '');
    return [{ id: user.id, username: String(user.get('username') ?? 'Colaborador').slice(0, 120), employeeId: employee.id,
      jobRoleName: typeof user.get('jobRoleName') === 'string' ? String(user.get('jobRoleName')).slice(0, 120) : null,
      cpfLastFour: cpf.length === 11 ? cpf.slice(-4) : null }];
  });
  return { candidates, nextCursor: hasMore && page.length ? Buffer.from(JSON.stringify({ cycleId: cycle.id, lastUid: page.at(-1) })).toString('base64url') : null };
}

async function getCycle(actor: ServerUserContext, cycleId: string, permission: 'view' | 'approveStatement' | 'bindIdentity', deps: Dependencies) {
  assertPayrollCyclePermission(actor, permission);
  const ref = deps.hrDb.collection('dp_payrollCycles').doc(cycleId), snap = await ref.get();
  const cycle = snap.data() as RegionalPayrollCycle | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  if (permission !== 'view') await assertCurrentPayrollTeam(deps.hrDb, cycle);
  return { ref, cycle };
}

async function getVersion(deps: Dependencies, cycle: RegionalPayrollCycle, version: number, statementHash?: string, allowApproved = false) {
  const id = cycle.latestStatementVersionId;
  if (!id) throw fail('DP_PAYROLL_STATEMENT_MISSING', 'Extrato não recebido.');
  const ref = deps.hrDb.collection('dp_payrollStatementVersions').doc(id), snap = await ref.get();
  if (snap.get('cycleId') !== cycle.id || snap.get('workspaceId') !== cycle.workspaceId || snap.get('version') !== version
    || !(['awaiting_review', ...(allowApproved ? ['approved'] : [])].includes(String(snap.get('status'))))
    || statementHash && snap.get('statementHash') !== statementHash) {
    throw fail('DP_PAYROLL_STATEMENT_CHANGED', 'O extrato vigente mudou. Atualize a tela.');
  }
  return { ref, snap, id };
}

async function readVersionFile(deps: Dependencies, version: FirebaseFirestore.DocumentSnapshot) {
  const doc = await deps.hrDb.collection('employeeDocuments').doc(String(version.get('documentId') ?? '')).get();
  if (doc.get('status') !== 'stored' || doc.get('accessPolicyId') !== 'ADMIN_ONLY'
    || doc.get('contentHash') !== version.get('statementHash')) throw fail('DP_PAYROLL_STATEMENT_FILE_INVALID', 'O arquivo contábil não está íntegro.');
  const bytes = await deps.readFile(String(doc.get('storagePath')));
  if (hash(bytes) !== version.get('statementHash')) throw fail('DP_PAYROLL_STATEMENT_FILE_CHANGED', 'O extrato armazenado foi alterado.', 'DATA_INTEGRITY');
  return bytes;
}

/** Human-triggered page read; AI output remains a suggestion and cannot approve or bind a person. */
export async function readStatementPage(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = statementPageQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await getCycle(actor, input.cycleId, 'view', deps);
  const version = await getVersion(deps, cycle, input.version);
  if (input.page > Number(version.snap.get('pageCount') ?? 0)) throw fail('DP_PAYROLL_PAGE_INVALID', 'Página fora do extrato.');
  const bytes = await readVersionFile(deps, version.snap);
  const result = await readPayrollPdfPages(bytes, { startPage: input.page, limit: 1 });
  return { statementHash: version.snap.get('statementHash'), pageCount: result.pageCount, page: result.pages[0] };
}

/** Historical, bounded analysis read; names stay within the payroll permission/scope. */
export async function readStatementAnalysis(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = statementPageQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await getCycle(actor, input.cycleId, 'view', deps);
  const versions = await deps.hrDb.collection('dp_payrollStatementVersions').where('cycleId', '==', cycle.id)
    .where('version', '==', input.version).limit(2).get();
  if (versions.size !== 1 || versions.docs[0].get('workspaceId') !== cycle.workspaceId) {
    throw fail('DP_PAYROLL_STATEMENT_MISSING', 'Versão do extrato não encontrada.');
  }
  const version = versions.docs[0], pageId = hash(`${version.id}:${input.page}`);
  const page = await deps.hrDb.collection('dp_payrollStatementPages').doc(pageId).get();
  if (!page.exists || page.get('versionId') !== version.id || !Array.isArray(page.get('entryIds'))
    || page.get('cycleId') !== cycle.id || page.get('workspaceId') !== cycle.workspaceId
    || (page.get('entryIds') as unknown[]).length > 50) throw fail('DP_PAYROLL_ANALYSIS_MISSING', 'Página ainda não analisada.');
  const ids = page.get('entryIds') as string[];
  const entries = ids.length ? await deps.hrDb.getAll(...ids.map((id) => deps.hrDb.collection('dp_payrollStatementEntries').doc(id))) : [];
  if (entries.some((entry) => !entry.exists || entry.get('versionId') !== version.id || entry.get('pageId') !== pageId)) {
    throw fail('DP_PAYROLL_ANALYSIS_INCONSISTENT', 'Análise da página incompleta.');
  }
  const bindingRefs = entries.map((entry) => {
    const printed = entry.get('printed') as { employerCnpj?: string | null; registration?: string | null; ambiguous?: boolean } | undefined;
    return printed && !printed.ambiguous && printed.employerCnpj && printed.registration
      ? deps.hrDb.collection('dp_payrollIdentityBindings').doc(bindingId(cycle.workspaceId, cycle.competence, printed.employerCnpj, printed.registration)) : null;
  });
  const bindingDocs = await Promise.all(bindingRefs.map((ref) => ref?.get() ?? Promise.resolve(null)));
  const people = deps.hrDb.collection('dp_payrollStatementPeople');
  const approved = version.get('status') === 'approved';
  const approvedIds = new Set<string>(approved && Array.isArray(version.get('personReviewIds')) ? version.get('personReviewIds') : []);
  const reviewDocs = await Promise.all(bindingDocs.map(async (binding, index) => {
    if (approved) {
      const result = await people.where('versionId', '==', version.id).where('entryId', '==', entries[index].id).limit(2).get();
      return result.size === 1 && approvedIds.has(result.docs[0].id) ? result.docs[0] : null;
    }
    return binding?.exists && binding.get('workspaceId') === cycle.workspaceId
      && cycle.subjectKeys.includes(`main.users:${binding.get('uid')}`)
      ? people.doc(reviewId(version.id, String(binding.get('uid')))).get() : null;
  }));
  const liveBindings = version.get('status') === 'awaiting_review' && cycle.latestStatementVersionId === version.id
    ? await Promise.all(bindingDocs.map(async (binding, index) => {
      if (!binding || !currentStatementBinding(binding, cycle, version)) return null;
      try {
        return await assertPrintedIdentity(deps, cycle, entries[index].get('printed'), Number(binding.get('version')));
      } catch (error) {
        if (error instanceof AppError && error.code.startsWith('DP_PAYROLL_')) return null;
        throw error;
      }
    })) : [];
  const liveIndices = liveBindings.flatMap((binding, index) => binding ? [index] : []);
  const sources = await readPayrollGoalBonuses(deps, actor, cycle, liveIndices.map((index) => liveBindings[index]!));
  const liveSources = new Map(liveIndices.map((index, sourceIndex) => [index, sources[sourceIndex]]));
  return { version: input.version, versionStatus: version.get('status'), statementHash: version.get('statementHash'),
    page: { number: input.page, pageCount: version.get('pageCount'), pageTextHash: page.get('pageTextHash'),
      promptVersion: page.get('promptVersion'), schemaVersion: page.get('schemaVersion') },
    entries: entries.map((entry, index) => {
      const binding = bindingDocs[index], review = reviewDocs[index];
      const exists = binding?.exists && binding.get('workspaceId') === cycle.workspaceId && binding.get('competence') === cycle.competence;
      const current = exists && binding.get('statementVersionId') === version.id && binding.get('statementHash') === version.get('statementHash');
      const analysis = entry.get('analysis') as { findings?: Finding[] };
      const reviewed = review?.exists && review.get('workspaceId') === cycle.workspaceId && review.get('cycleId') === cycle.id
        && review.get('versionId') === version.id && review.get('statementHash') === version.get('statementHash')
        && review.get('entryId') === entry.id && review.get('analysisHash') === entry.get('analysisHash');
      const stored = reviewed ? review.get('goalBonusComparison') as GoalBonusComparison | undefined : undefined;
      const visibleStored = stored?.reference.periods.every((period) => canAccessUnit(actor.userDoc, period.unitId, { isDefaultAdmin: actor.isDefaultAdmin }))
        ? stored : null;
      const reference = liveSources.get(index);
      const goalBonus = reference ? { reference, comparison: visibleStored,
        needsReview: reviewed && (stored ? stored.reference.hash !== reference.hash : reference.reason !== 'no_reference') }
        : approved && visibleStored
          ? { reference: visibleStored.reference, comparison: visibleStored, needsReview: false } : null;
      return { id: entry.id, printed: entry.get('printed'), analysis,
        findingsWithIds: (analysis.findings ?? []).map((finding, findingIndex) => ({
          id: statementFindingId(entry.id, findingIndex, finding), ...finding })),
        comparison: entry.get('comparison'), analysisHash: entry.get('analysisHash'),
        binding: { status: !bindingRefs[index] ? 'incomplete' : !exists ? 'unbound' : current ? 'current' : 'stale',
          expectedVersion: exists ? Number(binding!.get('version')) : 0,
          ...(exists ? { uid: String(binding!.get('uid')), employeeId: String(binding!.get('employeeId')) } : {}) },
        goalBonus,
        review: reviewed
          ? { status: review.get('status'), version: Number(review.get('reviewVersion') ?? 1),
            ruleCoverage: review.get('ruleCoverage') } : { status: 'not_reviewed', version: 0 } };
    }) };
}

/** Persists a bounded canonical AI transcription and server findings; caller cannot substitute its content. */
export async function analyzeStatementPageForReview(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = statementPageQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await getCycle(actor, input.cycleId, 'approveStatement', deps);
  const version = await getVersion(deps, cycle, input.version);
  const page = await readStatementPage(actor, input, deps);
  if (!pageProvesCompetence(page.page.text, cycle.competence)) throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa no extrato está ausente, ambígua ou diverge do ciclo.');
  const pageId = hash(`${version.id}:${input.page}`), pageRef = deps.hrDb.collection('dp_payrollStatementPages').doc(pageId);
  const existing = await pageRef.get();
  if (existing.exists) {
    if (existing.get('statementHash') !== page.statementHash || existing.get('pageTextHash') !== page.page.textHash) {
      throw fail('DP_PAYROLL_ANALYSIS_CHANGED', 'A página analisada mudou.');
    }
    return { pageId, entryIds: existing.get('entryIds') as string[], replayed: true };
  }
  const suggestion = statementPageSchema.parse(await deps.suggest({ pageNumber: input.page, text: page.page.text }));
  if (suggestion.pageNumber !== input.page) throw fail('DP_PAYROLL_ANALYSIS_PAGE_MISMATCH', 'A análise retornou outra página.');
  if (!suggestion.people.length) throw fail('DP_PAYROLL_PAGE_EMPTY', 'A análise não identificou pessoas na página; faça triagem.');
  if (suggestion.people.some((person) => person.printedCompetence !== cycle.competence))
    throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa da pessoa diverge do ciclo.');
  const entries: Array<{ id: string; ref: DocumentReference; printed: StatementPrintedPerson;
    analysis: ReturnType<typeof analyzePrintedPerson>; analysisHash: string;
    comparison: ReturnType<typeof compareStatementFindings> & { ambiguous: boolean } }> = [];
  for (let index = 0; index < suggestion.people.length; index += 1) {
    const printed = suggestion.people[index], analysis = analyzePrintedPerson(printed);
    const previous = analysis.printedKey && input.version > 1 ? await deps.hrDb.collection('dp_payrollStatementEntries')
      .where('cycleId', '==', cycle.id).where('version', '==', input.version - 1).where('printedKey', '==', analysis.printedKey)
      .limit(2).get() : null;
    const previousFindings = previous?.size === 1 ? previous.docs[0].get('findings') as Finding[] : [];
    const comparison = previous?.size === 2 ? { ambiguous: true, resolved: [], continued: [], fresh: analysis.findings }
      : { ambiguous: false, ...compareStatementFindings(previousFindings ?? [], analysis.findings) };
    const id = hash(`${pageId}:${index}`), analysisHash = payrollSemanticHash({
      statementHash: page.statementHash, pageTextHash: page.page.textHash, promptVersion: 'hr-payroll-statement-v2',
      schemaVersion: suggestion.schemaVersion, printed, analysis, comparison });
    entries.push({ id, ref: deps.hrDb.collection('dp_payrollStatementEntries').doc(id), printed, analysis,
      analysisHash, comparison });
  }
  await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion, freshPage, ...freshEntries] = await Promise.all([
      tx.get(deps.hrDb.collection('dp_payrollCycles').doc(cycle.id)), tx.get(version.ref), tx.get(pageRef),
      ...entries.map((entry) => tx.get(entry.ref))]);
    await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    if (freshCycle.get('latestStatementVersionId') !== version.id || freshVersion.get('status') !== 'awaiting_review') {
      throw fail('DP_PAYROLL_STATEMENT_CHANGED', 'O extrato mudou durante a análise.');
    }
    if (freshPage.exists || freshEntries.some((entry) => entry.exists)) throw fail('DP_PAYROLL_ANALYSIS_RACE', 'A página já foi analisada; recarregue.');
    const at = deps.now().toISOString();
    for (const entry of entries) tx.create(entry.ref, { id: entry.id, workspaceId: cycle.workspaceId,
      cycleId: cycle.id, versionId: version.id, version: input.version, pageId, pageNumber: input.page,
      statementHash: page.statementHash, pageTextHash: page.page.textHash, promptVersion: 'hr-payroll-statement-v2',
      schemaVersion: suggestion.schemaVersion, printed: entry.printed, printedKey: entry.analysis.printedKey,
      analysis: entry.analysis, findings: entry.analysis.findings, comparison: entry.comparison, analysisHash: entry.analysisHash,
      subjectKeys: [], actorKeys: [`main.users:${actor.decoded.uid}`], analyzedBy: actor.decoded.uid, analyzedAt: at });
    tx.create(pageRef, { id: pageId, workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId: version.id,
      version: input.version, pageNumber: input.page, statementHash: page.statementHash,
      pageTextHash: page.page.textHash, pageCount: page.pageCount, promptVersion: 'hr-payroll-statement-v2',
      schemaVersion: suggestion.schemaVersion, entryIds: entries.map((entry) => entry.id),
      actorKeys: [`main.users:${actor.decoded.uid}`], analyzedAt: at });
    tx.update(version.ref, { analysisRevision: Number(freshVersion.get('analysisRevision') ?? 0) + 1 });
  });
  return { pageId, entryIds: entries.map((entry) => entry.id), replayed: false };
}

const bindingId = (workspaceId: string, competence: string, employerCnpj: string, accountantRegistration: string) =>
  hash(JSON.stringify([workspaceId, competence, employerCnpj, accountantRegistration]));
async function historicalEmployer(deps: Dependencies, cycle: RegionalPayrollCycle, uid: string, expectedCnpj: string) {
  const head = await readEmploymentHeadVersionForSystem({ workspaceId: cycle.workspaceId, userId: uid, database: deps.mainDb });
  if (!head) throw fail('DP_PAYROLL_EMPLOYER_HISTORY_MISSING', 'Histórico fiscal da pessoa não encontrado.');
  const snapshot = await deps.mainDb.collection('dp_employmentReferenceHistories').doc(head.historyId).get();
  const history = snapshot.data() as EmploymentHistory | undefined;
  if (!history || history.historyId !== head.historyId || history.revision !== head.revision
    || history.workspaceId !== cycle.workspaceId || history.userId !== uid || !validEmploymentHistory(history)) {
    throw fail('DP_PAYROLL_EMPLOYER_HISTORY_INVALID', 'Histórico fiscal da pessoa inconsistente.');
  }
  const result = checkFiscalEmployerForCompetence(history, cycle.competence, expectedCnpj);
  if (result.status === 'segregation_required') {
    throw fail('DP_PAYROLL_EMPLOYER_SEGREGATION_REQUIRED', 'Há mais de um empregador fiscal na competência; segregue e confirme a fonte por período.');
  }
  if (result.status !== 'matched') {
    throw fail('DP_PAYROLL_EMPLOYER_HISTORY_MISMATCH', 'Empregador histórico da participação na competência não corresponde ao extrato.');
  }
  return { historyId: result.historyId, revision: result.revision,
    fiscalEmployerUnitId: result.employerUnitId, fiscalIntervals: result.intervals };
}

/** Human confirmation of accountant namespace; Bizneo registration is deliberately unrelated. */
export async function bindStatementIdentity(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = bindStatementIdentitySchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await getCycle(actor, input.cycleId, 'bindIdentity', deps);
  const version = await getVersion(deps, cycle, input.statementVersion, input.statementHash);
  if (!cycle.subjectKeys.includes(`main.users:${input.uid}`) || input.sourcePage > Number(version.snap.get('pageCount'))) {
    throw fail('DP_PAYROLL_PERSON_UNBOUND', 'Titular não pertence à equipe congelada ou página inválida.');
  }
  const [user, employee, bytes] = await Promise.all([
    deps.mainDb.collection('users').doc(input.uid).get(), deps.hrDb.collection('employees').doc(input.employeeId).get(), readVersionFile(deps, version.snap),
  ]);
  if (!user.exists || !employee.exists || user.get('hrEmployeeId') !== employee.id || employee.get('auth_uid') !== user.id) {
    throw fail('DP_PAYROLL_PERSON_UNBOUND', 'Vínculo principal/RH recíproco não comprovado.');
  }
  const page = (await readPayrollPdfPages(bytes, { startPage: input.sourcePage, limit: 1 })).pages[0];
  if (!pageProvesCompetence(page.text, cycle.competence)) throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa no extrato diverge do ciclo.');
  if (page.textHash !== input.sourcePageTextHash || !page.text.includes(input.accountantRegistration)) {
    throw fail('DP_PAYROLL_ACCOUNTANT_REGISTRATION_UNPROVEN', 'A matrícula contábil não consta da página indicada.');
  }
  const employment = await historicalEmployer(deps, cycle, input.uid, input.employerCnpj);
  const id = bindingId(cycle.workspaceId, cycle.competence, input.employerCnpj, input.accountantRegistration);
  const ref = deps.hrDb.collection('dp_payrollIdentityBindings').doc(id);
  const operationHash = payrollSemanticHash({ ...input, actorUid: actor.decoded.uid, employment });
  return deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion, existing] = await Promise.all([
      tx.get(deps.hrDb.collection('dp_payrollCycles').doc(cycle.id)), tx.get(version.ref), tx.get(ref)]);
    await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    if (freshCycle.get('latestStatementVersionId') !== version.id || freshVersion.get('status') !== 'awaiting_review') {
      throw fail('DP_PAYROLL_STATEMENT_CHANGED', 'O extrato vigente mudou.');
    }
    if (existing.get('operationId') === input.operationId && existing.get('operationHash') === operationHash) {
      return { id, version: Number(existing.get('version')), replayed: true };
    }
    const previous = Number(existing.get('version') ?? 0);
    if (previous !== input.expectedVersion) throw fail('DP_PAYROLL_BINDING_VERSION_CONFLICT', 'O vínculo contábil mudou. Atualize a tela.');
    if (existing.exists && (existing.get('uid') !== input.uid || existing.get('employeeId') !== input.employeeId)) {
      throw fail('DP_PAYROLL_BINDING_AMBIGUOUS', 'Esta matrícula já aponta para outra pessoa; exige resolução inequívoca.');
    }
    const next = previous + 1, at = deps.now().toISOString();
    const value = { id, workspaceId: cycle.workspaceId, competence: cycle.competence,
      employerCnpj: input.employerCnpj, accountantRegistration: input.accountantRegistration,
      uid: input.uid, employeeId: input.employeeId, subjectKeys: [`main.users:${input.uid}`, `hr.employees:${input.employeeId}`],
      actorKeys: [`main.users:${actor.decoded.uid}`], version: next,
      employmentHistoryId: employment.historyId, employmentRevision: employment.revision,
      fiscalEmployerUnitId: employment.fiscalEmployerUnitId, fiscalIntervals: employment.fiscalIntervals,
      statementVersionId: version.id, statementHash: input.statementHash, sourcePage: input.sourcePage,
      sourcePageTextHash: input.sourcePageTextHash, proofExplanation: input.explanation,
      operationId: input.operationId, operationHash, updatedAt: at };
    tx.set(ref, value);
    tx.create(deps.hrDb.collection('dp_payrollIdentityBindingEvents').doc(`${id}_${next}`), {
      ...value, action: 'identity_bound', actorUid: actor.decoded.uid, at });
    return { id, version: next, replayed: false };
  });
}

async function assertPrintedIdentity(deps: Dependencies, cycle: RegionalPayrollCycle,
  printed: { ambiguous: boolean; registration: string | null; employerCnpj: string | null }, bindingVersion: number) {
  if (printed.ambiguous || !printed.registration || !printed.employerCnpj) {
    throw fail('DP_PAYROLL_PERSON_UNBOUND', 'Identificação contábil incompleta ou ambígua.');
  }
  const id = bindingId(cycle.workspaceId, cycle.competence, printed.employerCnpj, printed.registration);
  const binding = await deps.hrDb.collection('dp_payrollIdentityBindings').doc(id).get();
  const uid = String(binding.get('uid') ?? ''), employeeId = String(binding.get('employeeId') ?? '');
  if (!binding.exists || binding.get('workspaceId') !== cycle.workspaceId || !cycle.subjectKeys.includes(`main.users:${uid}`)
    || !employeeId || binding.get('version') !== bindingVersion) {
    throw fail('DP_PAYROLL_PERSON_UNBOUND', 'Matrícula contábil sem vínculo explícito vigente para este titular.');
  }
  const employment = await historicalEmployer(deps, cycle, uid, printed.employerCnpj);
  if (binding.get('employmentHistoryId') !== employment.historyId || binding.get('employmentRevision') !== employment.revision) {
    throw fail('DP_PAYROLL_BINDING_STALE', 'O vínculo histórico foi revisado; confirme a identidade novamente.');
  }
  return { id, uid, employeeId, version: bindingVersion,
    employmentHistoryId: String(binding.get('employmentHistoryId')), employmentRevision: Number(binding.get('employmentRevision')) };
}

const manualFindingIds = (entryId: string, findings: Finding[]) => findings
  .map((finding, index) => statementFindingId(entryId, index, finding));
function assertManualEvidence(entryId: string, findings: Finding[], evidence: {
  findingIds: string[]; sourceId?: string; sourceHash?: string; confirmedAt: string; confirmationReference: string;
}, version: FirebaseFirestore.DocumentSnapshot, now: Date) {
  const expected = manualFindingIds(entryId, findings);
  if (!manuallyAcceptableStatementFindings(findings)
    || new Set(evidence.findingIds).size !== expected.length
    || expected.some((id) => !evidence.findingIds.includes(id)))
    throw fail('DP_PAYROLL_MANUAL_SCOPE_DENIED', 'Aceite humano cobre somente achados de regra/fonte atuais; identidade e aritmética exigem correção.');
  const at = Date.parse(evidence.confirmedAt);
  if (!Number.isFinite(at) || at > now.getTime() + 60_000 || at < now.getTime() - 366 * 86_400_000
    || /https?:\/\//i.test(evidence.confirmationReference))
    throw fail('DP_PAYROLL_MANUAL_EVIDENCE_INVALID', 'Confirmação do contador exige data e referência verificáveis, sem URL livre.');
  if (evidence.sourceId) {
    const manifest = version.get('sourceManifest') as Array<{ sourceId: string; sha256: string }> | undefined;
    if (!manifest?.some((source) => source.sourceId === evidence.sourceId && source.sha256 === evidence.sourceHash))
      throw fail('DP_PAYROLL_MANUAL_SOURCE_STALE', 'A fonte citada não pertence ao conjunto atual do extrato.');
  }
}

export async function recordStatementPersonReview(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = statementPersonReviewSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle } = await getCycle(actor, input.cycleId, 'approveStatement', deps);
  const version = await getVersion(deps, cycle, input.version, input.statementHash, true);
  const entryRef = deps.hrDb.collection('dp_payrollStatementEntries').doc(input.entryId);
  const entry = await entryRef.get();
  if (!entry.exists || entry.get('versionId') !== version.id || entry.get('statementHash') !== input.statementHash
    || entry.get('analysisHash') !== payrollSemanticHash({ statementHash: input.statementHash,
      pageTextHash: entry.get('pageTextHash'), promptVersion: entry.get('promptVersion'), schemaVersion: entry.get('schemaVersion'),
      printed: entry.get('printed'), analysis: entry.get('analysis'), comparison: entry.get('comparison') })) {
    throw fail('DP_PAYROLL_ANALYSIS_INVALID', 'A análise canônica do extrato mudou ou não existe.');
  }
  const printed = entry.get('printed') as StatementPrintedPerson;
  if (printed.printedCompetence !== cycle.competence || entry.get('promptVersion') !== 'hr-payroll-statement-v2')
    throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa da pessoa não foi comprovada.');
  const bindingDoc = !printed.ambiguous && printed.employerCnpj && printed.registration
    ? await deps.hrDb.collection('dp_payrollIdentityBindings').doc(bindingId(cycle.workspaceId, cycle.competence, printed.employerCnpj, printed.registration)).get()
    : null;
  if (!bindingDoc || !currentStatementBinding(bindingDoc, cycle, version.snap) || bindingDoc.get('version') !== input.identityBindingVersion) {
    throw fail('DP_PAYROLL_PERSON_UNBOUND', 'Matrícula contábil sem vínculo explícito vigente para este titular.');
  }
  const id = reviewId(version.id, bindingDoc.get('uid')), ref = deps.hrDb.collection('dp_payrollStatementPeople').doc(id);
  const reviewVersion = input.expectedReviewVersion + 1;
  const events = deps.hrDb.collection('dp_payrollStatementReviewEvents');
  const eventRef = events.doc(`${id}_${reviewVersion}`);
  const priorOperations = events.where('reviewId', '==', id).where('operationId', '==', input.operationId).limit(2);
  const operationHash = payrollSemanticHash({ ...input, actorUid: actor.decoded.uid });
  const replay = (event: FirebaseFirestore.DocumentSnapshot) => {
    if (!event.exists || event.get('operationId') !== input.operationId) return null;
    if (event.get('operationHash') !== operationHash || event.get('workspaceId') !== cycle.workspaceId
      || event.get('versionId') !== version.id || event.get('uid') !== bindingDoc.get('uid')
      || event.get('entryId') !== entry.id || event.get('reviewVersion') !== reviewVersion) {
      throw fail('DP_PAYROLL_PERSON_REVIEW_CONFLICT', 'Operação reutilizada com revisão diferente.');
    }
    return { id, replayed: true, reviewVersion };
  };
  const [priorEvents, prior] = await Promise.all([priorOperations.get(), ref.get()]);
  if (priorEvents.size > 1) throw fail('DP_PAYROLL_PERSON_REVIEW_CONFLICT', 'Operação de revisão ambígua.');
  const replayed = priorEvents.size ? replay(priorEvents.docs[0]) : null;
  if (replayed) return replayed;
  if (version.snap.get('status') !== 'awaiting_review') throw fail('DP_PAYROLL_STATEMENT_CHANGED', 'O extrato já foi aprovado.');
  const binding = await assertPrintedIdentity(deps, cycle, printed, input.identityBindingVersion);
  const findings = (entry.get('analysis.findings') ?? []) as Finding[];
  const manual = input.manualEvidence;
  if (manual) assertManualEvidence(entry.id, findings, manual, version.snap, deps.now());
  const contact = manual ? await deps.hrDb.collection('dp_payrollContacts')
    .doc(payrollContactId(cycle.workspaceId, cycle.organizationKey)).get() : null;
  if (manual && (!contact?.exists || contact.get('workspaceId') !== cycle.workspaceId
    || !contact.get('accountantEntityId'))) throw fail('DP_PAYROLL_MANUAL_CONTACT_MISSING', 'Contato contábil configurado não está disponível.');
  const previousManual = !manual && prior.get('status') === 'confirmed' ? prior.get('manualEvidence') as ({
    entryId: string; statementHash: string; analysisHash: string; accountantEntityId: string;
  } & Parameters<typeof assertManualEvidence>[2]) | null | undefined : null;
  if (previousManual) {
    if (previousManual.entryId !== entry.id || previousManual.statementHash !== input.statementHash
      || previousManual.analysisHash !== entry.get('analysisHash') || !previousManual.accountantEntityId
      || payrollSemanticHash(previousManual) !== prior.get('manualEvidenceHash'))
      throw fail('DP_PAYROLL_MANUAL_EVIDENCE_STALE', 'A evidência humana anterior mudou. Registre uma nova confirmação.');
    assertManualEvidence(entry.id, findings, previousManual, version.snap, deps.now());
  }
  const manualRecord = manual ? { ...manual, accountantEntityId: contact!.get('accountantEntityId'),
    accountantContactVersion: contact!.get('version'), statementHash: input.statementHash,
    analysisHash: entry.get('analysisHash'), entryId: entry.id } : previousManual || null;
  const status = entry.get('analysis.status') === 'verified' || manualRecord ? 'confirmed' : 'needs_rule';
  return deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion, freshEntry, existing, freshBinding, freshEvents] = await Promise.all([
      tx.get(deps.hrDb.collection('dp_payrollCycles').doc(cycle.id)), tx.get(version.ref), tx.get(entryRef), tx.get(ref),
      tx.get(bindingDoc.ref), tx.get(priorOperations)]);
    await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    if (freshEvents.size > 1) throw fail('DP_PAYROLL_PERSON_REVIEW_CONFLICT', 'Operação de revisão ambígua.');
    const concurrentReplay = freshEvents.size ? replay(freshEvents.docs[0]) : null;
    if (concurrentReplay) return concurrentReplay;
    if (freshCycle.get('latestStatementVersionId') !== version.id || freshVersion.get('status') !== 'awaiting_review'
      || freshVersion.get('statementHash') !== input.statementHash || freshEntry.get('analysisHash') !== entry.get('analysisHash')
      || freshBinding.get('version') !== binding.version || !currentStatementBinding(freshBinding, cycle, freshVersion)
      || freshBinding.get('uid') !== binding.uid || freshBinding.get('employeeId') !== binding.employeeId
      || freshBinding.get('employmentHistoryId') !== binding.employmentHistoryId
      || freshBinding.get('employmentRevision') !== binding.employmentRevision) {
      throw fail('DP_PAYROLL_STATEMENT_CHANGED', 'O extrato mudou durante a revisão.');
    }
    if (existing.exists) {
      if (existing.get('operationId') === input.operationId) {
        if (existing.get('operationHash') !== operationHash) throw fail('DP_PAYROLL_PERSON_REVIEW_CONFLICT', 'Operação reutilizada com revisão diferente.');
        return { id, replayed: true, reviewVersion: Number(existing.get('reviewVersion') ?? 1) };
      }
      if (existing.get('reviewVersion') !== input.expectedReviewVersion
        || !['needs_rule', 'confirmed'].includes(existing.get('status')) || status !== 'confirmed'
        || existing.get('entryId') !== entry.id || existing.get('analysisHash') !== entry.get('analysisHash')
        || existing.get('bindingId') !== binding.id || existing.get('bindingVersion') !== binding.version
        || existing.get('employmentHistoryId') !== binding.employmentHistoryId
        || existing.get('employmentRevision') !== binding.employmentRevision
        || (previousManual && existing.get('manualEvidenceHash') !== prior.get('manualEvidenceHash')))
        throw fail('DP_PAYROLL_PERSON_REVIEW_CAS', 'A revisão mudou; atualize a análise antes de aceitar os achados.');
    } else if (input.expectedReviewVersion !== 0) {
      throw fail('DP_PAYROLL_PERSON_REVIEW_CAS', 'A revisão não existe; atualize a análise.');
    }
    const [goalReference] = await readPayrollGoalBonuses(deps, actor, cycle, [binding], tx);
    const goalBonusComparison = compareGoalBonus(goalReference, printed.lines, input.goalBonus);
    const goalBonusComparisonHash = payrollSemanticHash(goalBonusComparison);
    const record = { id, workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId: version.id,
      version: input.version, statementHash: input.statementHash, uid: binding.uid, employeeId: binding.employeeId,
      subjectKeys: [`main.users:${binding.uid}`, `hr.employees:${binding.employeeId}`], actorKeys: [`main.users:${actor.decoded.uid}`],
      entryId: entry.id, analysisHash: entry.get('analysisHash'), pageNumbers: [entry.get('pageNumber')],
      pageTextHashes: [entry.get('pageTextHash')],
      bindingId: binding.id, bindingVersion: binding.version,
      employmentHistoryId: binding.employmentHistoryId, employmentRevision: binding.employmentRevision,
      status, lineCount: printed.lines.length, reviewedLineCount: printed.lines.length,
      ruleCoverage: manualRecord ? 'human_accountant_confirmation' : entry.get('analysis.ruleCoverage'),
      manualEvidence: manualRecord, manualEvidenceHash: manualRecord ? payrollSemanticHash(manualRecord) : null,
      goalBonusComparison, goalBonusComparisonHash,
      explanation: input.explanation, reviewerUid: actor.decoded.uid, operationId: input.operationId, operationHash,
      reviewVersion, reviewedAt: deps.now().toISOString() };
    if (existing.exists) tx.update(ref, record);
    else tx.create(ref, record);
    tx.create(eventRef, { ...record, reviewId: id, action: existing.get('status') === 'confirmed' ? 're_reviewed'
      : existing.exists ? 'accepted_manual_evidence' : 'reviewed' });
    tx.update(version.ref, { reviewRevision: Number(freshVersion.get('reviewRevision') ?? 0) + 1 });
    return { id, replayed: false, reviewVersion };
  });
}

/** Reads at most 501 per-person records and commits one regional approval manifest atomically in HR. */
export async function approveRegionalStatement(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = approveStatementSchema.parse(raw), deps = { ...defaults, ...injected };
  const { ref: cycleRef, cycle } = await getCycle(actor, input.cycleId, 'approveStatement', deps);
  if ((cycle as RegionalPayrollCycle & { statementSourcesPending?: boolean }).statementSourcesPending)
    throw fail('DP_PAYROLL_STATEMENT_SOURCES_PENDING', 'Há origens recebidas sem composição explícita.');
  const version = await getVersion(deps, cycle, input.version, input.statementHash, true);
  const approvalRequestHash = payrollSemanticHash({ ...input, actorUid: actor.decoded.uid });
  if (version.snap.get('status') === 'approved' && version.snap.get('approvalRequestHash')) {
    if (version.snap.get('approvalRequestHash') !== approvalRequestHash)
      throw fail('DP_PAYROLL_APPROVAL_CONFLICT', 'A aprovação já ocorreu por outra operação.');
    return { approved: true, replayed: true, approvalHash: String(version.snap.get('approvalHash')) };
  }
  const [people, entries, pageManifests] = await Promise.all([
    deps.hrDb.collection('dp_payrollStatementPeople').where('versionId', '==', version.id).limit(501).get(),
    deps.hrDb.collection('dp_payrollStatementEntries').where('versionId', '==', version.id).limit(501).get(),
    deps.hrDb.collection('dp_payrollStatementPages').where('versionId', '==', version.id).limit(1001).get(),
  ]);
  const records = people.docs.map((doc) => doc.data() as { subjectKeys: string[]; statementHash: string; reviewerUid: string;
    status: 'confirmed' | 'unresolved' | 'needs_rule'; lineCount: number; reviewedLineCount: number; pageNumbers: number[];
    workspaceId: string; cycleId: string; versionId: string; reviewVersion: number;
    uid: string; employeeId: string; bindingId: string; bindingVersion: number; employmentHistoryId: string; employmentRevision: number;
    goalBonusComparison?: GoalBonusComparison; goalBonusComparisonHash?: string;
    entryId: string; analysisHash: string; manualEvidence?: { findingIds: string[]; sourceId?: string; sourceHash?: string;
      confirmedAt: string; confirmationReference: string; statementHash: string; analysisHash: string; entryId: string;
      accountantEntityId: string }; manualEvidenceHash?: string });
  const entryMap = new Map(entries.docs.map((doc) => [doc.id, doc]));
  const pages = new Set(records.flatMap((record) => record.pageNumbers));
  if (people.size > 500 || entries.size > 500 || pageManifests.size > 1000 || entries.size !== people.size
    || pageManifests.size !== version.snap.get('pageCount')
    || records.some((record) => record.workspaceId !== cycle.workspaceId || record.cycleId !== cycle.id || record.versionId !== version.id
      || record.subjectKeys?.[0] !== `main.users:${record.uid}` || !record.subjectKeys.includes(`hr.employees:${record.employeeId}`)
      || !entryMap.has(record.entryId) || entryMap.get(record.entryId)?.get('analysisHash') !== record.analysisHash)
    || pageManifests.docs.some((page) => page.get('statementHash') !== input.statementHash || !Array.isArray(page.get('entryIds')))
    || !statementApprovalGate(cycle.subjectKeys, input.statementHash, records.map((record) => ({
    subjectKey: record.subjectKeys[0], statementHash: record.statementHash, reviewerUid: record.reviewerUid,
    status: record.status, lineCount: record.lineCount, reviewedLineCount: record.reviewedLineCount,
  }))) || pages.size !== version.snap.get('pageCount') || [...pages].some((page) => page < 1 || page > version.snap.get('pageCount'))) {
    throw fail('DP_PAYROLL_STATEMENT_INCOMPLETE', 'Confirme todas as pessoas, linhas e páginas; pendências de fonte ou regra bloqueiam a aprovação.');
  }
  for (const record of records) {
    const entry = entryMap.get(record.entryId)!;
    if (entry.get('printed.printedCompetence') !== cycle.competence || entry.get('promptVersion') !== 'hr-payroll-statement-v2')
      throw fail('DP_PAYROLL_PRINTED_COMPETENCE_UNPROVEN', 'A competência impressa de uma pessoa não foi comprovada.');
    const findings = (entry.get('analysis.findings') ?? []) as Finding[];
    if (record.status === 'confirmed' && record.manualEvidence) {
      if (record.manualEvidence.statementHash !== input.statementHash
        || record.manualEvidence.analysisHash !== record.analysisHash
        || record.manualEvidence.entryId !== record.entryId
        || !record.manualEvidence.accountantEntityId
        || payrollSemanticHash(record.manualEvidence) !== record.manualEvidenceHash)
        throw fail('DP_PAYROLL_MANUAL_EVIDENCE_STALE', 'Evidência humana não corresponde à versão aprovada.');
      assertManualEvidence(record.entryId, findings, record.manualEvidence, version.snap, deps.now());
    } else if (record.status === 'confirmed' && entry.get('analysis.status') !== 'verified') {
      throw fail('DP_PAYROLL_MANUAL_EVIDENCE_MISSING', 'Confirmação humana exige evidência e justificativa vinculadas aos achados.');
    }
  }
  const rubricSources = new Map<string, { employerCnpj: string; code: string; description: string; side: string }>();
  for (const entry of entries.docs) {
    const printed = entry.get('printed') as { employerCnpj?: string | null;
      lines?: Array<{ code?: string | null; description?: string; side?: string }> };
    if (!printed.employerCnpj) throw fail('DP_PAYROLL_RUBRIC_SOURCE_INVALID', 'Empregador fiscal do código ausente.');
    for (const line of printed.lines ?? []) {
      if (!line.code?.trim() || !line.description?.trim()) throw fail('DP_PAYROLL_RUBRIC_SOURCE_INVALID', 'Código contábil incompleto.');
      const id = payrollRubricCatalogId(cycle.workspaceId, printed.employerCnpj, line.code);
      const prior = rubricSources.get(id);
      if (prior && (prior.description !== line.description || prior.side !== line.side))
        throw fail('DP_PAYROLL_RUBRIC_CONTEXT_CONFLICT', 'Mesmo código traz descrições divergentes na regional.');
      rubricSources.set(id, { employerCnpj: printed.employerCnpj, code: line.code.trim(), description: line.description,
        side: String(line.side ?? '') });
      if (rubricSources.size > 500) throw fail('DP_PAYROLL_RUBRIC_CATALOG_LIMIT', 'Há mais de 500 códigos distintos; faça triagem do extrato.');
    }
  }
  const rubricIds = [...rubricSources.keys()].sort();
  const rubrics = rubricIds.length ? await deps.hrDb.getAll(...rubricIds.map((id) => deps.hrDb.collection('dp_payrollRubricCatalog').doc(id))) : [];
  if (rubrics.some((rubric, index) => !rubric.exists || rubric.get('workspaceId') !== cycle.workspaceId
    || rubric.get('employerCnpj') !== rubricSources.get(rubricIds[index])!.employerCnpj
    || rubric.get('code') !== rubricSources.get(rubricIds[index])!.code
    || rubric.get('printedDescription') !== rubricSources.get(rubricIds[index])!.description
    || rubric.get('side') !== rubricSources.get(rubricIds[index])!.side
    || rubric.get('status') !== 'confirmed' || rubric.get('accountantConfirmed') !== true))
    throw fail('DP_PAYROLL_RUBRIC_UNCONFIRMED', 'Confirme os códigos novos com permissão DP e prova do contador antes de aprovar.');
  const personReviewIds = people.docs.map((doc) => doc.id).sort();
  const rubricManifest = rubrics.map((rubric) => ({ id: rubric.id, version: Number(rubric.get('version')),
    evidenceHash: String(rubric.get('evidenceHash')) }));
  const analysisManifest = entries.docs.map((doc) => `${doc.id}:${doc.get('analysisHash')}`).sort();
  const pageManifest = pageManifests.docs.map((doc) => `${doc.id}:${doc.get('pageTextHash')}`).sort();
  const goalBonusManifest = records.flatMap((record) => record.goalBonusComparisonHash
    ? [`${record.entryId}:${record.goalBonusComparisonHash}`] : []).sort();
  const historyHeads = await Promise.all(records.map((record) => readEmploymentHeadVersionForSystem({
    workspaceId: cycle.workspaceId, userId: record.uid, database: deps.mainDb })));
  if (historyHeads.some((head, index) => head?.historyId !== records[index].employmentHistoryId
    || head?.revision !== records[index].employmentRevision)) {
    throw fail('DP_PAYROLL_EMPLOYMENT_CHANGED', 'O vínculo histórico mudou após a revisão. Reconfirme as identidades.');
  }
  const approvalHash = payrollSemanticHash({ cycleId: cycle.id, versionId: version.id, statementHash: input.statementHash,
    personReviewIds, analysisManifest, pageManifest,
    rubricManifest,
    evidenceManifest: records.map((record) => `${record.entryId}:${record.manualEvidenceHash ?? 'automatic'}`).sort(),
    ...(goalBonusManifest.length ? { goalBonusManifest } : {}),
    closureManifestHash: cycle.closureManifestHash });
  return deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion] = await Promise.all([tx.get(cycleRef), tx.get(version.ref)]);
    await assertCurrentPayrollTeam(deps.hrDb, freshCycle.data() as RegionalPayrollCycle, tx);
    if (freshCycle.get('workspaceId') !== actor.workspace_id || freshCycle.get('latestStatementVersionId') !== version.id
      || freshCycle.get('statementSourcesPending') === true
      || freshVersion.get('statementHash') !== input.statementHash) throw fail('DP_PAYROLL_STATEMENT_CHANGED', 'O extrato vigente mudou.');
    if (freshVersion.get('status') === 'approved') {
      if (freshVersion.get('approvalRequestHash') === approvalRequestHash)
        return { approved: true, replayed: true, approvalHash: String(freshVersion.get('approvalHash')) };
      if (freshVersion.get('approvalRequestHash')) throw fail('DP_PAYROLL_APPROVAL_CONFLICT', 'A aprovação já ocorreu por outra operação.');
      if (freshVersion.get('approvalOperationId') !== input.operationId || freshVersion.get('approvalHash') !== approvalHash) throw fail('DP_PAYROLL_APPROVAL_CONFLICT', 'A aprovação já ocorreu por outra operação.');
      return { approved: true, replayed: true, approvalHash };
    }
    if (freshCycle.get('revision') !== input.expectedRevision || freshVersion.get('status') !== 'awaiting_review'
      || freshVersion.get('analysisRevision') !== version.snap.get('analysisRevision')
      || freshVersion.get('reviewRevision') !== version.snap.get('reviewRevision')) {
      throw fail('DP_PAYROLL_CYCLE_VERSION_CONFLICT', 'O ciclo ou sua análise mudou. Atualize a tela.');
    }
    const bindings = await tx.getAll(...records.map((record) => deps.hrDb.collection('dp_payrollIdentityBindings').doc(record.bindingId)));
    const freshReviews = await tx.getAll(...people.docs.map((person) => person.ref));
    const freshRubrics = rubricIds.length ? await tx.getAll(...rubricIds.map((id) => deps.hrDb.collection('dp_payrollRubricCatalog').doc(id))) : [];
    if (bindings.some((binding, index) => !currentStatementBinding(binding, cycle, freshVersion)
      || binding.get('version') !== records[index].bindingVersion
      || binding.get('uid') !== records[index].uid || binding.get('employeeId') !== records[index].employeeId
      || binding.get('employmentHistoryId') !== records[index].employmentHistoryId
      || binding.get('employmentRevision') !== records[index].employmentRevision)
      || freshReviews.some((review, index) => review.get('analysisHash') !== records[index].analysisHash
        || review.get('reviewVersion') !== records[index].reviewVersion
        || review.get('goalBonusComparisonHash') !== records[index].goalBonusComparisonHash
        || review.get('status') !== records[index].status || review.get('manualEvidenceHash') !== (records[index].manualEvidenceHash ?? null))
      || freshRubrics.some((rubric, index) => rubric.get('version') !== rubrics[index].get('version')
        || rubric.get('evidenceHash') !== rubrics[index].get('evidenceHash')
        || rubric.get('status') !== 'confirmed' || rubric.get('accountantConfirmed') !== true)) {
      throw fail('DP_PAYROLL_BINDING_STALE', 'Vínculo contábil mudou depois da revisão.');
    }
    // Rediscover the full bounded month, including newly closed periods and deleted/reopened sources.
    const references = await readPayrollGoalBonuses(deps, actor, cycle, records, tx);
    records.forEach((record, index) => {
      const stored = record.goalBonusComparison, reference = references[index];
      if (!stored) {
        if (record.goalBonusComparisonHash || reference.reason !== 'no_reference') throw goalSourceChanged();
        return;
      }
      const lines = (entryMap.get(record.entryId)!.get('printed') as StatementPrintedPerson).lines;
      const fresh = compareGoalBonus(reference, lines, { referenceHash: stored.reference.hash,
        lineIndices: stored.lineIndices, justification: stored.justification ?? undefined });
      if (payrollSemanticHash(fresh) !== record.goalBonusComparisonHash || payrollSemanticHash(stored) !== record.goalBonusComparisonHash)
        throw goalSourceChanged();
    });
    const at = deps.now().toISOString();
    tx.update(version.ref, { status: 'approved', approvedAt: at, approvedBy: actor.decoded.uid,
      approvalActorKeys: [`main.users:${actor.decoded.uid}`], approvalOperationId: input.operationId, approvalRequestHash, approvalHash,
      personReviewIds, analysisManifestHash: payrollSemanticHash(analysisManifest),
      goalBonusManifestHash: payrollSemanticHash(goalBonusManifest),
      pageManifestHash: payrollSemanticHash(pageManifest), rubricManifest,
      approvedPersonCount: personReviewIds.length });
    tx.update(cycleRef, { status: 'awaiting_receipts', micro: 'awaiting_receipts', revision: input.expectedRevision + 1,
      approvedStatementVersionId: version.id, approvedStatementHash: input.statementHash, updatedAt: at });
    tx.create(deps.hrDb.collection('dp_payrollCycleEvents').doc(`${cycle.id}_${input.expectedRevision + 1}`), {
      workspaceId: cycle.workspaceId, cycleId: cycle.id, action: 'statement_approved', revision: input.expectedRevision + 1,
      actorUid: actor.decoded.uid, actorKeys: [`main.users:${actor.decoded.uid}`], at, approvalHash, versionId: version.id });
    return { approved: true, replayed: false, approvalHash };
  });
}
