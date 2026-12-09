import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { getStorage } from 'firebase-admin/storage';
import type { Firestore } from 'firebase-admin/firestore';

import { renderAccountantListForPayroll } from '@/features/dp/time-adjustments/closing-accountant.server';
import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import type { ServerUserContext } from '@/lib/auth-server';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { sendEmail } from '@/lib/email/resend';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { payrollContactId } from './contact.server';
import { sendPayrollCycleSchema, type RegionalPayrollCycle } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { payrollSemanticHash } from './semantic-hash';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const MAX_PDF = 25 * 1024 * 1024;
const IDEMPOTENCY_MS = 23 * 60 * 60_000; // provider retention is 24h; leave a margin
type Artifact = { id: string; path: string; sha256: string; filename: string };
type SendState = { operationId: string; operationHash: string; startedAt: string; contactVersion: number;
  recipientHash: string; inboundRecipient: string; inboundTokenHash: string; idempotencyKey: string;
  artifact?: Artifact; providerId?: string | null; lastError?: string | null };
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date; randomToken: () => string;
  renderPdf: typeof renderAccountantListForPayroll; send: typeof sendEmail;
  saveFile: (path: string, bytes: Buffer) => Promise<void>; readFile: (path: string) => Promise<Buffer>;
  resolveContact: typeof resolveCompanyProcessContact };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  randomToken: () => randomBytes(32).toString('hex'), renderPdf: renderAccountantListForPayroll,
  send: async (...args) => { assertPayrollExternalProvider('resend'); return sendEmail(...args); },
  resolveContact: resolveCompanyProcessContact,
  async saveFile(path, bytes) { assertPayrollExternalProvider('storage'); await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).save(bytes,
    { resumable: false, metadata: { contentType: 'application/pdf', cacheControl: 'private, no-store', metadata: { sha256: hash(bytes) } } }); },
  async readFile(path) { assertPayrollExternalProvider('storage'); return (await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path).download())[0]; },
};
const fail = (code: string, message: string, kind: 'CONFLICT' | 'DATA_INTEGRITY' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage: message });
const address = (token: string) => {
  const configured = process.env.PAYROLL_INBOUND_ADDRESS?.trim().toLowerCase() ?? '';
  if (!/^[a-z0-9._-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(configured) || !/^[A-Za-z0-9_-]{32,64}$/.test(token)) {
    throw fail('DP_PAYROLL_INBOUND_UNCONFIGURED', 'Configure o endereço de recebimento da folha.');
  }
  const [local, domain] = configured.split('@');
  return `${local}+${token}@${domain}`;
};
async function currentClosure(deps: Dependencies, cycle: RegionalPayrollCycle) {
  const closure = await competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence).get();
  const entry = (closure.get('organizations') as Record<string, { status: string; version: number; manifestHash: string }> | undefined)?.[cycle.organizationKey];
  if (entry?.status !== 'closed' || entry.version !== cycle.closureVersion || entry.manifestHash !== cycle.closureManifestHash) {
    throw fail('DP_PAYROLL_CLOSURE_STALE', 'O fechamento da regional mudou. Refaça a preparação antes de enviar.');
  }
}

/** Human action only. Storage, Firestore and Resend form a resumable saga, never one transaction. */
export async function sendRegionalPayrollCycle(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = sendPayrollCycleSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'sendToAccountant');
  const cycleRef = deps.hrDb.collection('dp_payrollCycles').doc(input.cycleId);
  const initial = await cycleRef.get();
  const cycle = initial.data() as RegionalPayrollCycle | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  await currentClosure(deps, cycle);
  const configured = await deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(actor.workspace_id, cycle.organizationKey)).get();
  if (!configured.exists || configured.get('workspaceId') !== actor.workspace_id) throw fail('DP_PAYROLL_CONTACT_MISSING', 'Configure o contato contábil desta regional.');
  const contact = await deps.resolveContact('payroll', { entityId: configured.get('accountantEntityId') });
  if (!contact || contact.entityId !== configured.get('accountantEntityId')) throw fail('DP_PAYROLL_CONTACT_CHANGED', 'O contato contábil mudou. Confira a configuração.');
  const recipient = contact.email.toLowerCase();
  const operationHash = payrollSemanticHash({ actorUid: actor.decoded.uid, ...input, manifestHash: cycle.closureManifestHash,
    contactVersion: configured.get('version'), recipient });
  const token = deps.randomToken().toLowerCase();
  const candidateState: SendState = { operationId: input.operationId, operationHash, startedAt: deps.now().toISOString(),
    contactVersion: Number(configured.get('version')), recipientHash: hash(recipient), inboundRecipient: address(token),
    inboundTokenHash: hash(token), idempotencyKey: `payroll_${input.cycleId}_${input.expectedRevision}` };
  const state = await deps.hrDb.runTransaction(async (tx) => {
    const current = await tx.get(cycleRef);
    if (current.get('workspaceId') !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
    const existing = current.get('sendState') as SendState | undefined;
    if (existing) {
      if (existing.operationId !== input.operationId || existing.operationHash !== operationHash) throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio já foi iniciado por outra operação.');
      return existing;
    }
    if (current.get('revision') !== input.expectedRevision) throw fail('DP_PAYROLL_CYCLE_VERSION_CONFLICT', 'O ciclo mudou. Atualize a tela.');
    if (current.get('status') !== 'prepared') throw fail('DP_PAYROLL_SEND_STATE_INVALID', 'O ciclo não está pronto para enviar.');
    tx.update(cycleRef, { status: 'preparing_send', sendState: candidateState, micro: 'ready_to_send', revision: input.expectedRevision + 1 });
    return candidateState;
  });
  if (state.providerId) return { status: initial.get('status') as RegionalPayrollCycle['status'], providerId: state.providerId };
  if (deps.now().getTime() - Date.parse(state.startedAt) > IDEMPOTENCY_MS) {
    throw fail('DP_PAYROLL_SEND_UNCERTAIN_EXPIRED', 'O envio pode ter ocorrido. Reconcilie no provedor antes de nova tentativa.');
  }
  let artifact = state.artifact;
  let bytes: Buffer;
  if (artifact) bytes = await deps.readFile(artifact.path);
  else {
    const rendered = await deps.renderPdf(actor, { competence: cycle.competence, organizationKey: cycle.organizationKey });
    const expected = cycle.subjectKeys.map((key) => key.slice('main.users:'.length)).sort();
    if (rendered.reviewUids.length || JSON.stringify([...rendered.includedUids].sort()) !== JSON.stringify(expected)) {
      throw fail('DP_PAYROLL_ACCOUNTANT_TEAM_INCOMPLETE', 'A lista da contabilidade não contém toda a equipe fechada. Revise as pendências antes do envio.');
    }
    bytes = rendered.bytes;
    if (!bytes.length || bytes.length > MAX_PDF || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw fail('DP_PAYROLL_PDF_INVALID', 'O PDF regional precisa ser íntegro e ter até 25 MiB.');
    artifact = { id: `payroll-${input.cycleId}-accountant-v${cycle.closureVersion}`,
      path: `hr/payroll-cycles/${cycle.workspaceId}/${input.cycleId}/accountant/${hash(bytes)}.pdf`,
      sha256: hash(bytes), filename: rendered.filename };
    const documentRef = deps.hrDb.collection('employeeDocuments').doc(artifact.id);
    await deps.hrDb.runTransaction(async (tx) => {
      const [fresh, document] = await Promise.all([tx.get(cycleRef), tx.get(documentRef)]);
      if ((fresh.get('sendState') as SendState | undefined)?.operationHash !== operationHash) throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio foi alterado.');
      if (document.exists && (document.get('contentHash') !== artifact!.sha256 || document.get('storagePath') !== artifact!.path)) {
        throw fail('DP_PAYROLL_ARTIFACT_CONFLICT', 'O arquivo do ciclo diverge da tentativa anterior.');
      }
      if (!document.exists) tx.create(documentRef, { workspaceId: cycle.workspaceId, subjectKeys: cycle.subjectKeys,
        documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY', status: 'pending_storage',
        displayName: 'Fechamento geral para contabilidade', caseId: `payroll-${cycle.competence}`,
        storagePath: artifact!.path, contentHash: artifact!.sha256, mimeType: 'application/pdf', size: bytes.length,
        payrollCycleId: cycle.id, createdAt: deps.now().toISOString(), createdBy: actor.decoded.uid });
    });
    await deps.saveFile(artifact.path, bytes);
    await deps.hrDb.runTransaction(async (tx) => {
      const fresh = await tx.get(cycleRef);
      if ((fresh.get('sendState') as SendState | undefined)?.operationHash !== operationHash) throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio foi alterado.');
      tx.update(cycleRef, { 'sendState.artifact': artifact });
      tx.update(documentRef, { status: 'stored', storedAt: deps.now().toISOString() });
    });
  }
  if (hash(bytes) !== artifact.sha256) throw fail('DP_PAYROLL_ARTIFACT_HASH_CHANGED', 'O PDF regional foi alterado.');
  await currentClosure(deps, cycle);
  const stillConfigured = await deps.hrDb.collection('dp_payrollContacts').doc(configured.id).get();
  const stillContact = await deps.resolveContact('payroll', { entityId: configured.get('accountantEntityId') });
  if (stillConfigured.get('version') !== state.contactVersion || stillContact?.email.toLowerCase() !== recipient) {
    throw fail('DP_PAYROLL_CONTACT_CHANGED', 'O contato contábil mudou durante o envio.');
  }
  try {
    const sent = await deps.send({ to: recipient, subject: `Fechamento regional ${cycle.competence}`,
      html: '<p>Segue o fechamento geral da regional. Responda a esta mensagem com o extrato da folha.</p>',
      replyTo: state.inboundRecipient, idempotencyKey: state.idempotencyKey,
      attachments: [{ filename: artifact.filename, content: bytes.toString('base64'), contentType: 'application/pdf' }] });
    await deps.hrDb.runTransaction(async (tx) => {
      const fresh = await tx.get(cycleRef);
      if ((fresh.get('sendState') as SendState | undefined)?.operationHash !== operationHash) throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio foi alterado.');
      const sentAt = deps.now().toISOString();
      const reminderHours = configured.get('responseReminderHours');
      tx.update(cycleRef, { status: 'awaiting_statement', micro: 'awaiting_statement',
        'sendState.providerId': sent.id, 'sendState.lastError': null, 'sendState.sentAt': sentAt,
        responseReminderRequestId: input.operationId, responseReminderRecipientUid: actor.decoded.uid,
        responseReminderContactVersion: configured.get('version'), responseReminderHours: reminderHours ?? null,
        responseReminderDueAt: Number.isInteger(reminderHours)
          ? new Date(Date.parse(sentAt) + reminderHours * 3_600_000).toISOString() : null,
        responseReminderStatus: Number.isInteger(reminderHours) ? 'pending' : 'disabled',
        updatedAt: sentAt });
      tx.create(deps.hrDb.collection('dp_payrollCycleEvents').doc(`${cycle.id}_2`), { workspaceId: cycle.workspaceId,
        cycleId: cycle.id, action: 'sent_to_accountant', revision: 2, actorUid: actor.decoded.uid,
        actorKeys: [`main.users:${actor.decoded.uid}`], at: deps.now().toISOString(), providerId: sent.id });
    });
    return { status: 'awaiting_statement' as const, providerId: sent.id };
  } catch (cause) {
    await cycleRef.update({ status: 'send_uncertain', 'sendState.lastError': 'Envio incerto; reconcilie no provedor.', updatedAt: deps.now().toISOString() });
    throw new AppError({ code: 'DP_PAYROLL_SEND_UNCERTAIN', kind: 'TRANSIENT_EXTERNAL', safeMessage: 'O envio pode ter ocorrido. Reconcilie antes de tentar novamente.', cause });
  }
}
