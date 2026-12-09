import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';

import { payrollContactId } from './contact.server';
import { confirmRubricSchema, rubricQuerySchema, type RegionalPayrollCycle } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { payrollRubricCatalogId } from './statement';
import { payrollSemanticHash } from './semantic-hash';

const hash = (value: unknown) => typeof value === 'string'
  ? createHash('sha256').update(value).digest('hex') : payrollSemanticHash(value);
const fail = (code: string, safeMessage: string) => new AppError({ code, kind: 'CONFLICT', safeMessage });
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date() };

async function source(actor: ServerUserContext, input: ReturnType<typeof rubricQuerySchema.parse>, deps: Dependencies,
  permission: 'view' | 'confirmRubrics') {
  assertPayrollCyclePermission(actor, permission);
  const cycleRef = deps.hrDb.collection('dp_payrollCycles').doc(input.cycleId), cycleSnap = await cycleRef.get();
  const cycle = cycleSnap.data() as RegionalPayrollCycle & { latestStatementVersionId?: string } | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_RUBRIC_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  const versionQuery = permission === 'view' ? await deps.hrDb.collection('dp_payrollStatementVersions')
    .where('cycleId', '==', cycle.id).where('version', '==', input.version).limit(2).get() : null;
  if (versionQuery && versionQuery.size !== 1) throw fail('DP_PAYROLL_RUBRIC_SOURCE_STALE', 'Versão do extrato não encontrada.');
  const [version, entry, closure] = await Promise.all([
    versionQuery ? Promise.resolve(versionQuery.docs[0]) : deps.hrDb.collection('dp_payrollStatementVersions').doc(cycle.latestStatementVersionId ?? '').get(),
    deps.hrDb.collection('dp_payrollStatementEntries').doc(input.entryId).get(),
    competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence).get(),
  ]);
  const closureEntry = (closure.get('organizations') as Record<string, { status: string; version: number; manifestHash: string }> | undefined)?.[cycle.organizationKey];
  if (permission !== 'view' && (closureEntry?.status !== 'closed' || closureEntry.version !== cycle.closureVersion
    || closureEntry.manifestHash !== cycle.closureManifestHash)) throw fail('DP_PAYROLL_RUBRIC_CLOSURE_STALE', 'Fechamento mudou.');
  if (!version.exists || version.get('workspaceId') !== cycle.workspaceId || version.get('cycleId') !== cycle.id
    || version.get('version') !== input.version || version.get('statementHash') !== input.statementHash
    || permission !== 'view' && version.get('status') !== 'awaiting_review'
    || !entry.exists || entry.get('versionId') !== version.id || entry.get('statementHash') !== input.statementHash
    || entry.get('analysisHash') !== hash({ statementHash: input.statementHash,
      pageTextHash: entry.get('pageTextHash'), promptVersion: entry.get('promptVersion'), schemaVersion: entry.get('schemaVersion'),
      printed: entry.get('printed'), analysis: entry.get('analysis'), comparison: entry.get('comparison') }))
    throw fail('DP_PAYROLL_RUBRIC_SOURCE_STALE', 'Linha canônica do extrato mudou.');
  const printed = entry.get('printed') as { ambiguous?: boolean; employerCnpj?: string | null; registration?: string | null;
    lines?: Array<{ code?: string | null; description?: string; side?: string; unreadable?: boolean; amountCents?: number | null }> };
  const line = printed.lines?.[input.lineIndex];
  if (printed.ambiguous || !/^\d{14}$/.test(printed.employerCnpj ?? '') || !printed.registration
    || !line || !line.code?.trim() || line.unreadable || line.side === 'unknown' || line.amountCents === null
    || !line.description?.trim()) throw fail('DP_PAYROLL_RUBRIC_LINE_INVALID', 'Código do contador ilegível ou sem contexto fiscal.');
  const bindingId = hash([cycle.workspaceId, cycle.competence, printed.employerCnpj, printed.registration]);
  const binding = await deps.hrDb.collection('dp_payrollIdentityBindings').doc(bindingId).get();
  const uid = String(binding.get('uid') ?? ''), employeeId = String(binding.get('employeeId') ?? '');
  if (permission !== 'view' || version.get('status') !== 'approved') {
    if (!binding.exists || binding.get('statementVersionId') !== version.id
    || binding.get('statementHash') !== input.statementHash || !cycle.subjectKeys.includes(`main.users:${uid}`)
    || !employeeId) throw fail('DP_PAYROLL_RUBRIC_BINDING_MISSING', 'Confirme primeiro a identidade contábil da linha.');
  }
  const id = payrollRubricCatalogId(cycle.workspaceId, printed.employerCnpj!, line.code.trim());
  return { cycle, cycleRef, version, entry, line, id, uid, employeeId, employerCnpj: printed.employerCnpj };
}

export async function readPayrollRubric(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = rubricQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  const resolved = await source(actor, input, deps, 'view');
  const pinned = (resolved.version.get('rubricManifest') ?? []) as Array<{ id: string; version: number; evidenceHash: string }>;
  const historical = pinned.find((item) => item.id === resolved.id);
  if (resolved.version.get('status') === 'approved' && historical) {
    const event = await deps.hrDb.collection('dp_payrollRubricEvents').doc(`${resolved.id}_${historical.version}`).get();
    if (!event.exists || event.get('workspaceId') !== actor.workspace_id
      || event.get('evidenceHash') !== historical.evidenceHash)
      throw fail('DP_PAYROLL_RUBRIC_HISTORY_STALE', 'Confirmação histórica da rubrica indisponível.');
    return { status: 'confirmed' as const, code: resolved.line.code, printedDescription: resolved.line.description,
      side: resolved.line.side, explanation: event.get('explanation'), version: historical.version,
      confirmedAt: event.get('confirmedAt'), sourceStatementHash: event.get('sourceStatementHash'),
      calculationCoverage: 'not_validated' as const };
  }
  const catalog = await deps.hrDb.collection('dp_payrollRubricCatalog').doc(resolved.id).get();
  if (!catalog.exists || catalog.get('workspaceId') !== actor.workspace_id) return { status: 'unconfirmed' as const,
    code: resolved.line.code, printedDescription: resolved.line.description, version: 0 };
  if (catalog.get('printedDescription') !== resolved.line.description || catalog.get('side') !== resolved.line.side)
    return { status: 'needs_reconfirmation' as const, code: resolved.line.code,
      printedDescription: resolved.line.description, side: resolved.line.side, version: catalog.get('version') };
  return { status: 'confirmed' as const, code: resolved.line.code, printedDescription: resolved.line.description,
    side: resolved.line.side, explanation: catalog.get('explanation'), version: catalog.get('version'), confirmedAt: catalog.get('confirmedAt'),
    sourceStatementHash: catalog.get('sourceStatementHash'), calculationCoverage: 'not_validated' as const };
}

export async function confirmPayrollRubric(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = confirmRubricSchema.parse(raw), deps = { ...defaults, ...injected };
  const resolved = await source(actor, input, deps, 'confirmRubrics');
  const confirmedAt = Date.parse(input.confirmedAt);
  if (!Number.isFinite(confirmedAt) || confirmedAt > deps.now().getTime() + 60_000
    || confirmedAt < deps.now().getTime() - 366 * 86_400_000 || /https?:\/\//i.test(input.confirmationReference))
    throw fail('DP_PAYROLL_RUBRIC_CONFIRMATION_INVALID', 'Registre canal, data e referência da confirmação do contador.');
  const contact = await deps.hrDb.collection('dp_payrollContacts')
    .doc(payrollContactId(resolved.cycle.workspaceId, resolved.cycle.organizationKey)).get();
  if (!contact.exists || contact.get('workspaceId') !== actor.workspace_id || !contact.get('accountantEntityId'))
    throw fail('DP_PAYROLL_RUBRIC_CONTACT_MISSING', 'Contato contábil regional indisponível.');
  const ref = deps.hrDb.collection('dp_payrollRubricCatalog').doc(resolved.id);
  const operationHash = hash({ input, actorUid: actor.decoded.uid, code: resolved.line.code,
    employerCnpj: resolved.employerCnpj, analysisHash: resolved.entry.get('analysisHash') });
  return deps.hrDb.runTransaction(async (tx) => {
    const [current, cycle, version, entry, freshContact] = await Promise.all([
      tx.get(ref), tx.get(resolved.cycleRef), tx.get(resolved.version.ref), tx.get(resolved.entry.ref), tx.get(contact.ref)]);
    if (cycle.get('latestStatementVersionId') !== resolved.version.id || version.get('status') !== 'awaiting_review'
      || entry.get('analysisHash') !== resolved.entry.get('analysisHash')
      || freshContact.get('version') !== contact.get('version'))
      throw fail('DP_PAYROLL_RUBRIC_SOURCE_STALE', 'Extrato ou contato mudou durante a confirmação.');
    if (current.exists && current.get('operationId') === input.operationId) {
      if (current.get('operationHash') !== operationHash) throw fail('DP_PAYROLL_RUBRIC_REPLAY_CONFLICT', 'Operação reutilizada com outra rubrica.');
      return { id: ref.id, version: current.get('version'), replayed: true };
    }
    const versionNumber = Number(current.get('version') ?? 0);
    if (versionNumber !== input.expectedVersion) throw fail('DP_PAYROLL_RUBRIC_CAS', 'Rubrica mudou. Atualize a tela.');
    if (current.exists && (current.get('code') !== resolved.line.code || current.get('employerCnpj') !== resolved.employerCnpj))
      throw fail('DP_PAYROLL_RUBRIC_CONTEXT_CONFLICT', 'Código confirmado pertence a outro contexto fiscal.');
    if (current.exists && (current.get('printedDescription') !== resolved.line.description
      || current.get('side') !== resolved.line.side) && !input.reconfirmationReason)
      throw fail('DP_PAYROLL_RUBRIC_RECONFIRMATION_REQUIRED', 'Descrição ou natureza mudou; informe motivo de reconfirmação.');
    const next = versionNumber + 1, at = deps.now().toISOString();
    const record = { id: ref.id, workspaceId: resolved.cycle.workspaceId, employerCnpj: resolved.employerCnpj,
      code: resolved.line.code!.trim(), printedDescription: resolved.line.description, side: resolved.line.side,
      explanation: input.explanation, reconfirmationReason: input.reconfirmationReason ?? null,
      status: 'confirmed', version: next, sourceCycleId: resolved.cycle.id, sourceStatementVersionId: resolved.version.id,
      sourceStatementHash: input.statementHash, sourceEntryId: resolved.entry.id, sourceAnalysisHash: resolved.entry.get('analysisHash'),
      sourceLineIndex: input.lineIndex, accountantEntityId: contact.get('accountantEntityId'),
      accountantContactVersion: contact.get('version'), accountantConfirmed: true, channel: input.channel,
      confirmedAt: input.confirmedAt, confirmationReference: input.confirmationReference,
      subjectKeys: [`main.users:${resolved.uid}`, `hr.employees:${resolved.employeeId}`],
      actorKeys: [`main.users:${actor.decoded.uid}`], confirmedBy: actor.decoded.uid,
      operationId: input.operationId, operationHash,
      evidenceHash: hash({ sourceStatementHash: input.statementHash, sourceEntryId: resolved.entry.id,
        sourceAnalysisHash: resolved.entry.get('analysisHash'), side: resolved.line.side,
        printedDescription: resolved.line.description, explanation: input.explanation, confirmedAt: input.confirmedAt,
        confirmationReference: input.confirmationReference, reconfirmationReason: input.reconfirmationReason ?? null }),
      updatedAt: at };
    tx.set(ref, record);
    tx.create(deps.hrDb.collection('dp_payrollRubricEvents').doc(`${ref.id}_${next}`), {
      ...record, rubricId: ref.id, action: 'confirmed', createdAt: at });
    return { id: ref.id, version: next, replayed: false };
  });
}
