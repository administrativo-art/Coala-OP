import 'server-only';

import type { DocumentSnapshot, Query, Transaction } from 'firebase-admin/firestore';
import type { z } from 'zod';
import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { payrollSemanticHash as hash } from '@/features/dp/payroll-cycle/semantic-hash';
import { confirmDelivery, deliveryPlan, deliveryPreview, publicDeliveryRow, readDeliveryEvent, writeDelivery } from '@/features/dp/payroll-cycle/delivery.server';
import type { ProviderClosureRelease } from './closure-types';
import type { PortalPrincipal } from './types';
import { portalPersonStatement } from './payroll-portal-statement.server';
import { activeGrantQuery, currentRelease, cursorPosition, cycleData, liveCycle, operatorCycle, payrollPortalError, personRelease,
  portalCoverage, portalCursor, portalCycle, portalCycles, portalFiscalLine, portalOrder, portalPayrollDefaults, portalRecipient, portalSeal, recipientScope,
  releaseCandidates, requireCyclePerson, type PortalCycle, type PortalPayrollDependencies } from './payroll-portal-scope.server';
import type { operatorPayrollEnable, operatorPayrollMessage, operatorPayrollQuery, portalPayrollMessage, portalPayrollQuery } from './payroll-portal-schemas';

type OperatorQuery = z.infer<typeof operatorPayrollQuery>;
type PortalQuery = z.infer<typeof portalPayrollQuery>;
type EnableInput = z.infer<typeof operatorPayrollEnable>;
type MessageInput = z.infer<typeof portalPayrollMessage>;
type StaffMessage = z.infer<typeof operatorPayrollMessage>;
const idPattern = /^[a-f0-9]{64}$/;
const deny = () => payrollPortalError('ACCESS', 'Acesso atual ao portal indisponível.', 'AUTHORIZATION');
const messages = (deps: PortalPayrollDependencies) => deps.hrDb.collection('dp_payrollPortalMessages');

export function portalCoverageHash(cycle: PortalCycle, proofs: Array<{ release: ProviderClosureRelease }>) {
  return hash({ manifest: cycle.closureManifestHash, releases: proofs.map(({ release }) =>
    [release.id, release.grantId, release.employeeUid, release.employerUnitId, release.contentHash,
      release.sourceHash, release.employmentProofHash]).sort((a, b) => a[2].localeCompare(b[2])) });
}
const badge = (principal: PortalPrincipal) => ({ memberId: principal.memberId, officeId: principal.officeId,
  name: principal.name, email: principal.email });

async function preview(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle, principal: PortalPrincipal, withDelivery = true) {
  await liveCycle(deps, tx, cycle);
  const proofs = await portalCoverage(deps, tx, cycle, principal, false);
  const lines = proofs.map(portalFiscalLine);
  const plan = lines.length && withDelivery ? await deliveryPlan(deps, tx, cycle, lines, 'portal', recipientScope(principal)) : null;
  const dto = { recipient: badge(principal), cycleId: cycle.id, expectedRevision: cycle.revision, people: proofs.length,
    teamSize: cycle.personCount, employers: [...new Set(proofs.map(({ release }) => release.content.employer.cnpj))].sort(),
    canEnable: proofs.length > 0, canUpload: proofs.length === cycle.personCount,
    previewHash: plan?.previewHash ?? hash([cycle.id, cycle.revision, recipientScope(principal), portalCoverageHash(cycle, proofs)]),
    ...(plan ? deliveryPreview(plan) : { rectifications: [] }) };
  return { dto, plan, lines };
}

async function currentOperatorCycle(deps: PortalPayrollDependencies, tx: Transaction, expected: PortalCycle) {
  const current = cycleData(await tx.get(portalCycles(deps.hrDb).doc(expected.id)), expected.workspaceId);
  if (current.organizationKey !== expected.organizationKey || hash(current.unitIds) !== hash(expected.unitIds)) throw deny();
  return current;
}
async function pageQuery(query: Query, scope: unknown[], limit: number, cursor: string | undefined, tx?: Transaction) {
  const after = cursorPosition(cursor, scope);
  let page = query.orderBy(portalOrder).limit(limit + 1);
  if (after) page = page.startAfter(after);
  const result = await (tx ? tx.get(page) : page.get());
  return { docs: result.docs.slice(0, limit),
    nextCursor: result.size > limit ? portalCursor(scope, result.docs[limit - 1].id) : null };
}

export async function enablePayrollPortal(actor: ServerUserContext, input: EnableInput, deps = portalPayrollDefaults) {
  const scoped = await operatorCycle(actor, input.cycleId, 'sendToAccountant', deps);
  return deps.hrDb.runTransaction(async (tx) => {
    const [cycle, principal] = await Promise.all([currentOperatorCycle(deps, tx, scoped),
      portalRecipient(deps, scoped.workspaceId, input.memberId)]);
    const { dto: fresh, plan, lines } = await preview(deps, tx, cycle, principal);
    const confirmations = [...input.confirmations ?? []].sort((left, right) => left.uid.localeCompare(right.uid));
    let currentSeal: ReturnType<typeof readDeliveryEvent> | null = null;
    if (plan && cycle.portalEnableId && cycle.portalMemberId === principal.memberId && cycle.portalOfficeId === principal.officeId
    ) {
      const current = await tx.get(deps.hrDb.collection('dp_payrollCycleEvents').doc(cycle.portalEnableId));
      if (current.get('action') === 'accountant_exposure') {
        currentSeal = readDeliveryEvent(current, cycle, 'portal');
        if (input.expectedRevision < cycle.revision && current.get('clientPreviewHash') === input.previewHash
          && current.get('confirmationHash') === hash(confirmations)) {
          const originallySealed = new Map(currentSeal.manifest.rows.map((row) => [row.uid, row.proofHash]));
          if (originallySealed.size !== lines.length || lines.some((line) => originallySealed.get(line.uid) !== line.proofHash))
            throw payrollPortalError('PREVIEW', 'As liberações mudaram. Confira a prévia novamente.');
          return { cycleId: cycle.id, memberId: input.memberId, revision: currentSeal.revision, replayed: true };
        }
      }
    }
    if (!plan || input.previewHash !== fresh.previewHash || input.expectedRevision !== fresh.expectedRevision)
      throw payrollPortalError('PREVIEW', 'A seleção ou as liberações mudaram. Confira a prévia novamente.');
    const manifest = await confirmDelivery(deps, tx, plan, confirmations);
    const instruction = (items: typeof manifest.rows) => items.map(({ copyOf: _copyOf, ...item }) => item);
    if (currentSeal && hash(instruction(currentSeal.manifest.rows)) === hash(instruction(manifest.rows)))
      return { cycleId: cycle.id, memberId: input.memberId, revision: currentSeal.revision, replayed: true };
    const eventId = hash(['portal-enabled', cycle.id, principal.memberId, plan.previewHash]);
    const eventRef = deps.hrDb.collection('dp_payrollCycleEvents').doc(eventId);
    const at = deps.now().toISOString(), revision = cycle.revision + 1;
    const ref = portalCycles(deps.hrDb).doc(cycle.id);
    tx.update(ref, { portalMemberId: principal.memberId, portalOfficeId: principal.officeId, portalEnabledAt: at,
      portalEnableId: eventId, revision, updatedAt: at });
    writeDelivery(tx, plan, manifest, cycle, actor.decoded.uid, at, eventRef,
      { clientPreviewHash: input.previewHash, confirmationHash: hash(confirmations) });
    return { cycleId: cycle.id, memberId: principal.memberId, revision, replayed: false };
  });
}

export async function readOperatorPayrollPortal(actor: ServerUserContext, input: OperatorQuery, deps = portalPayrollDefaults) {
  const cycle = await operatorCycle(actor, input.cycleId, input.view === 'messages' ? 'view' : 'sendToAccountant', deps);
  if (input.view === 'messages') {
    requireCyclePerson(cycle, input.uid);
    return readMessages(deps, cycle, input, ['rh', actor.decoded.uid]);
  }
  if (input.view === 'preview') {
    const recipient = await portalRecipient(deps, cycle.workspaceId, input.memberId);
    return deps.hrDb.runTransaction(async (tx) => (await preview(deps, tx, await currentOperatorCycle(deps, tx, cycle), recipient)).dto, { readOnly: true });
  }
  const scope = ['options', cycle.workspaceId, cycle.id, actor.decoded.uid];
  const after = cursorPosition(input.cursor, scope, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z\|[A-Za-z0-9_-]{1,180}$/);
  let grants = activeGrantQuery(deps, cycle.workspaceId, cycle.competence).orderBy('expiresAt').orderBy(portalOrder);
  if (after) grants = grants.startAfter(...after.split('|'));
  const result = await grants.limit(input.limit + 1).get();
  const rows = result.docs.slice(0, input.limit), options = [];
  for (const memberId of new Set(rows.map((doc) => doc.get('memberId')).filter((value): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9_-]{1,180}$/.test(value)))) {
    try {
      const recipient = await portalRecipient(deps, cycle.workspaceId, memberId);
      const available = await deps.hrDb.runTransaction(async (tx) =>
        preview(deps, tx, await currentOperatorCycle(deps, tx, cycle), recipient, false), { readOnly: true });
      if (available.dto.canEnable) options.push(available.dto.recipient);
    } catch (error) {
      if (!(error instanceof AppError) || error.kind !== 'AUTHORIZATION') throw error;
    }
  }
  return { options, currentMemberId: cycle.portalMemberId ?? null, nextCursor: result.size > input.limit
    ? portalCursor(scope, rows.at(-1)!.get('expiresAt') + '|' + rows.at(-1)!.id) : null };
}

function messageDto(doc: DocumentSnapshot, includeRecipient: boolean) {
  return { id: doc.id, text: String(doc.get('text')), createdAt: String(doc.get('createdAt')),
    author: { kind: doc.get('authorKind') as 'rh' | 'accountant', name: String(doc.get('authorName')) },
    ...(includeRecipient ? { recipientMemberId: String(doc.get('recipientMemberId')) } : {}),
    replyToMessageId: (doc.get('replyToMessageId') ?? null) as string | null, finding: doc.get('finding') ?? null };
}
async function messageQuotes(deps: PortalPayrollDependencies, rows: DocumentSnapshot[], tx?: Transaction) {
  const ids = [...new Set(rows.map((doc) => doc.get('replyToMessageId')).filter((id): id is string => typeof id === 'string' && idPattern.test(id)))];
  const refs = ids.map((id) => messages(deps).doc(id));
  const originals = refs.length ? await (tx ? tx.getAll(...refs) : deps.hrDb.getAll(...refs)) : [];
  return new Map(originals.map((doc) => [doc.id, doc]));
}
function quotedMessage(row: DocumentSnapshot, originals: Map<string, DocumentSnapshot>) {
  const original = originals.get(String(row.get('replyToMessageId') ?? ''));
  if (!original?.exists) return null;
  for (const field of ['workspaceId', 'cycleId', 'conversationId', 'employeeUid', 'recipientMemberId', 'recipientOfficeId']) {
    if (row.get(field) !== original.get(field)) throw deny();
  }
  return { id: original.id, text: String(original.get('text')), createdAt: String(original.get('createdAt')),
    author: { kind: original.get('authorKind') as 'rh' | 'accountant', name: String(original.get('authorName')) } };
}
async function readMessages(deps: PortalPayrollDependencies, cycle: PortalCycle,
  input: { uid: string; limit: number; cursor?: string }, actorScope: string[], principal?: PortalPrincipal, tx?: Transaction) {
  const conversationId = hash([cycle.id, input.uid]);
  let query: Query = messages(deps).where('workspaceId', '==', cycle.workspaceId).where('conversationId', '==', conversationId);
  if (principal) query = query.where('recipientMemberId', '==', principal.memberId).where('recipientOfficeId', '==', principal.officeId);
  const scope = ['messages', cycle.workspaceId, conversationId, ...actorScope];
  const after = cursorPosition(input.cursor, scope, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\|[a-f0-9]{64}$/);
  query = query.orderBy('createdAt', 'desc').orderBy(portalOrder, 'desc').limit(input.limit + 1);
  if (after) query = query.startAfter(...after.split('|'));
  const result = await (tx ? tx.get(query) : query.get());
  const rows = result.docs.slice(0, input.limit);
  if (rows.some((doc) => doc.get('cycleId') !== cycle.id || doc.get('employeeUid') !== input.uid)) throw deny();
  const last = rows.at(-1);
  const quotes = await messageQuotes(deps, rows, tx);
  return { conversationId, messages: rows.map((doc) => ({ ...messageDto(doc, !principal), replyTo: quotedMessage(doc, quotes) })), nextCursor: result.size > input.limit && last
    ? portalCursor(scope, last.get('createdAt') + '|' + last.id) : null };
}

async function appendMessage(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle,
  input: MessageInput & Pick<StaffMessage, 'finding'>,
  recipient: PortalPrincipal, author: { kind: 'accountant' | 'rh'; key: string; name: string }) {
  const proof = await personRelease(deps, tx, cycle, recipient, input.uid);
  const conversationId = hash([cycle.id, input.uid]);
  const messageId = hash([conversationId, author.key, input.operationId]);
  const ref = messages(deps).doc(messageId);
  const operationHash = hash([input, author.key, recipientScope(recipient)]);
  const prior = await tx.get(ref);
  if (prior.exists) {
    if (prior.get('operationHash') !== operationHash) throw payrollPortalError('REPLAY', 'Operação reutilizada com dados diferentes.');
    return { message: { ...messageDto(prior, author.kind === 'rh'), replyTo: quotedMessage(prior, await messageQuotes(deps, [prior], tx)) }, replayed: true };
  }
  let replyTo: ReturnType<typeof quotedMessage> = null;
  if (input.replyToMessageId) {
    const parent = await tx.get(messages(deps).doc(input.replyToMessageId));
    if (!parent.exists || parent.get('conversationId') !== conversationId || parent.get('workspaceId') !== cycle.workspaceId
      || parent.get('cycleId') !== cycle.id || parent.get('employeeUid') !== input.uid
      || parent.get('recipientMemberId') !== recipient.memberId || parent.get('recipientOfficeId') !== recipient.officeId)
      throw payrollPortalError('REPLY', 'Mensagem citada indisponível nesta conversa.', 'VALIDATION');
    replyTo = { id: parent.id, text: String(parent.get('text')), createdAt: String(parent.get('createdAt')),
      author: { kind: parent.get('authorKind') as 'rh' | 'accountant', name: String(parent.get('authorName')) } };
  }
  if (input.finding) {
    const statement = await portalPersonStatement(deps, tx, cycle, proof);
    const { versionId, statementHash, entryId, analysisHash, findingId } = input.finding;
    if (!statement || statement.versionId !== versionId || statement.statementHash !== statementHash
      || statement.entryId !== entryId || statement.analysisHash !== analysisHash
      || !statement.findings.some((finding) => finding.id === findingId))
      throw payrollPortalError('FINDING', 'O achado não pertence à análise vigente desta pessoa.', 'VALIDATION');
  }
  const createdAt = deps.now().toISOString();
  tx.create(ref, { workspaceId: cycle.workspaceId, cycleId: cycle.id, employeeUid: input.uid, conversationId,
    subjectKeys: ['main.users:' + input.uid], actorKeys: [author.key], authorKind: author.kind, authorName: author.name,
    recipientMemberId: recipient.memberId, recipientOfficeId: recipient.officeId, createdAt,
    text: input.text, replyToMessageId: input.replyToMessageId ?? null, finding: input.finding ?? null,
    operationId: input.operationId, operationHash });
  return { replayed: false, message: { id: messageId, text: input.text, createdAt,
    author: { kind: author.kind, name: author.name }, ...(author.kind === 'rh' ? { recipientMemberId: recipient.memberId } : {}),
    replyToMessageId: input.replyToMessageId ?? null, replyTo, finding: input.finding ?? null } };
}

export function postPortalPayrollMessage(principal: PortalPrincipal, input: MessageInput, deps = portalPayrollDefaults) {
  return deps.hrDb.runTransaction(async (tx) => appendMessage(deps, tx, await portalCycle(deps, tx, principal, input.cycleId),
    input, principal, { kind: 'accountant', key: 'main.providerMembers:' + principal.memberId, name: principal.name }));
}
export async function postOperatorPayrollMessage(actor: ServerUserContext, input: StaffMessage, deps = portalPayrollDefaults) {
  const cycle = await operatorCycle(actor, input.cycleId, 'sendCorrections', deps);
  const recipient = await portalRecipient(deps, cycle.workspaceId, input.memberId);
  const message: MessageInput & Pick<StaffMessage, 'finding'> = { cycleId: input.cycleId, uid: input.uid, operationId: input.operationId, text: input.text,
    ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
    ...(input.finding ? { finding: input.finding } : {}) };
  return deps.hrDb.runTransaction(async (tx) => appendMessage(deps, tx, await portalCycle(deps, tx, recipient, cycle.id),
    message, recipient, { kind: 'rh', key: 'main.users:' + actor.decoded.uid, name: actor.userDoc.username ?? 'RH' }));
}

function payrollPerson({ release }: { release: ProviderClosureRelease }) {
  return { employee: release.content.employee, employer: release.content.employer, releasedAt: release.createdAt,
    closureVersion: release.closureVersion };
}
function cycleDto(cycle: PortalCycle) {
  return { cycleId: cycle.id, organizationKey: cycle.organizationKey, competence: cycle.competence,
    closureVersion: cycle.closureVersion, enabledAt: cycle.portalEnabledAt ?? null, status: cycle.status,
    personCount: cycle.personCount, statementVersion: cycle.statementVersion ?? 0,
    selectedStatementVersionId: cycle.latestStatementVersionId ?? null,
    approvedStatement: Boolean(cycle.approvedStatementVersionId && cycle.approvedStatementHash
      && cycle.approvedStatementVersionId === cycle.latestStatementVersionId
      && ['awaiting_receipts', 'receipt_review', 'financial_handoff', 'documents_available'].includes(cycle.status)) };
}
async function regionName(deps: PortalPayrollDependencies, cycle: PortalCycle) {
  if (cycle.organizationKey === 'none') return 'Sem unidade financeira';
  const id = cycle.organizationKey.slice(cycle.organizationKey.indexOf(':') + 1);
  const ref = cycle.organizationKey.startsWith('org:')
    ? deps.mainDb.collection('dp_unitOrganizations').doc(id) : deps.mainDb.collection('dp_units').doc(id);
  const record = await ref.get();
  if (record.get('workspaceId') != null && record.get('workspaceId') !== cycle.workspaceId) return 'Regional sem nome';
  const name = record.get('name');
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 200) : 'Regional sem nome';
}
export const portalAcceptsStatement = (cycle: PortalCycle) => !cycle.approvedStatementVersionId && !cycle.approvedStatementHash
  && !cycle.composingStatementVersionId && ['prepared', 'awaiting_statement', 'statement_review', 'correction_uncertain'].includes(cycle.status);
export async function approvedPortalStatement(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle) {
  if (cycle.composingStatementVersionId || !cycle.approvedStatementVersionId
    || cycle.approvedStatementVersionId !== cycle.latestStatementVersionId || !cycle.approvedStatementHash
    || !['awaiting_receipts', 'receipt_review'].includes(cycle.status)) return null;
  const version = await tx.get(deps.hrDb.collection('dp_payrollStatementVersions').doc(cycle.approvedStatementVersionId));
  if (version.get('workspaceId') !== cycle.workspaceId || version.get('cycleId') !== cycle.id
    || version.get('status') !== 'approved' || version.get('statementHash') !== cycle.approvedStatementHash) return null;
  return { id: version.id, hash: cycle.approvedStatementHash };
}

export async function readPortalPayroll(principal: PortalPrincipal, input: PortalQuery, deps = portalPayrollDefaults) {
  if (input.view === 'cycles') {
    const query = portalCycles(deps.hrDb).where('workspaceId', '==', principal.workspaceId).where('portalMemberId', '==', principal.memberId)
      .where('portalOfficeId', '==', principal.officeId).where('competence', '==', input.competence);
    const page = await pageQuery(query, ['cycles', ...recipientScope(principal), input.competence], input.limit, input.cursor);
    const cycles = [];
    for (const doc of page.docs) {
      try {
        const dto = await deps.hrDb.runTransaction(async (tx) => {
          const cycle = await portalCycle(deps, tx, principal, doc.id);
          const seal = await portalSeal(deps, tx, cycle, principal);
          const candidates = await releaseCandidates(deps, tx, cycle, principal);
          for (const [uid, possibilities] of candidates) {
            if (await currentRelease(deps, tx, cycle, principal, uid, possibilities, seal)) return { ...cycleDto(cycle), regionName: await regionName(deps, cycle) };
          }
          return null;
        }, { readOnly: true });
        if (dto) cycles.push(dto);
      } catch (cause) {
        if (!(cause instanceof AppError) || (cause.kind !== 'AUTHORIZATION' && cause.code !== 'DP_PAYROLL_PORTAL_CLOSURE_CHANGED')) throw cause;
      }
    }
    return { cycles, nextCursor: page.nextCursor };
  }
  return deps.hrDb.runTransaction(async (tx) => {
    const cycle = await portalCycle(deps, tx, principal, input.cycleId);
    if (input.view === 'person' || input.view === 'messages') {
      const proof = await personRelease(deps, tx, cycle, principal, input.uid);
      if (input.view === 'messages') return readMessages(deps, cycle, input, recipientScope(principal), principal, tx);
      const { content } = proof.release;
      const seal = await portalSeal(deps, tx, cycle, principal);
      const row = seal.manifest.rows.find((item) => item.uid === input.uid);
      if (!row) throw deny();
      // Pedidos de correção de rubrica enviados pelo RH para esta pessoa (só desta caixa de entrada do contador). Filtros de igualdade, sem índice composto.
      const requests = await tx.get(deps.hrDb.collection('dp_payrollRubricRequests').where('workspaceId', '==', cycle.workspaceId)
        .where('cycleId', '==', cycle.id).where('uid', '==', input.uid).where('recipientMemberId', '==', principal.memberId)
        .where('recipientOfficeId', '==', principal.officeId).limit(25));
      // Um pedido por rubrica. Minimização (Doc Brown): só código, nome, lado e valor; a conclusão do RH (texto livre) nunca chega ao contador.
      // Pedidos retirados pelo RH não aparecem; os mantidos como estão ficam visíveis para o contador saber que nada será corrigido.
      const rubricRequests = requests.docs.filter((doc) => doc.get('cycleId') === cycle.id && doc.get('uid') === input.uid
        && ['open', 'accepted_as_is'].includes(String(doc.get('state'))))
        .map((doc) => ({ id: doc.id, state: String(doc.get('state')) as 'open' | 'accepted_as_is', openedAt: String(doc.get('openedAt')),
          resolvedAt: (doc.get('acceptedAt') as string | undefined) ?? null, requestedBy: String(doc.get('openedByName') ?? 'RH'),
          item: { code: String(doc.get('code')), name: String(doc.get('name')), side: String(doc.get('side')), amountCents: Number(doc.get('amountCents')) } }))
        .sort((a, b) => a.openedAt.localeCompare(b.openedAt));
      return { ...payrollPerson(proof), competence: cycle.competence, rubricRequests,
        selectedStatementVersionId: cycle.latestStatementVersionId ?? null,
        delivery: publicDeliveryRow(row),
        launch: { schemaVersion: content.schemaVersion, payroll: content.payroll, mirror: content.mirror },
        statement: await portalPersonStatement(deps, tx, cycle, proof) };
    }
    const coverage = await portalCoverage(deps, tx, cycle, principal);
    if (!coverage.length) throw deny();
    if (input.view === 'people') {
      const scope = ['people', ...recipientScope(principal), cycle.id, portalCoverageHash(cycle, coverage)];
      const after = cursorPosition(input.cursor, scope);
      const people = coverage.filter(({ release }) => !after || release.employeeUid > after);
      const canUpload = coverage.length === cycle.personCount;
      return { cycle: { ...cycleDto(cycle), regionName: await regionName(deps, cycle) }, people: people.slice(0, input.limit).map(payrollPerson),
        coverage: { authorizedPeople: coverage.length, totalPeople: cycle.personCount, complete: canUpload },
        uploads: { statement: canUpload && portalAcceptsStatement(cycle),
          receipt: canUpload && Boolean(await approvedPortalStatement(deps, tx, cycle)) },
        nextCursor: people.length > input.limit ? portalCursor(scope, people[input.limit - 1].release.employeeUid) : null };
    }
    if (coverage.length !== cycle.personCount) throw deny();
    const versions = input.kind === 'statement' ? deps.hrDb.collection('dp_payrollStatementVersions') : deps.hrDb.collection('dp_payrollReceiptVersions');
    const page = await pageQuery(versions.where('workspaceId', '==', cycle.workspaceId).where('cycleId', '==', cycle.id)
      .where('origin.memberId', '==', principal.memberId).where('origin.officeId', '==', principal.officeId),
    ['files', ...recipientScope(principal), cycle.id, input.kind], input.limit, input.cursor, tx);
    return { files: page.docs.filter((doc) => doc.get('origin.kind') === 'portal').map((doc) => ({
      protocol: doc.id, kind: input.kind, filename: String(doc.get('origin.filename')), version: Number(doc.get('version')),
      createdAt: String(doc.get('receivedAt')), size: Number(doc.get('origin.size')), status: String(doc.get('status')),
      operationId: typeof doc.get('origin.operationId') === 'string' ? String(doc.get('origin.operationId')) : null,
      selected: doc.id === (input.kind === 'statement' ? cycle.latestStatementVersionId : cycle.latestReceiptVersionId),
    })), nextCursor: page.nextCursor };
  }, { readOnly: true });
}
