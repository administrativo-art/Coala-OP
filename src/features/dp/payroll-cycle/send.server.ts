import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { getStorage } from 'firebase-admin/storage';
import type { Firestore, Transaction } from 'firebase-admin/firestore';

import { renderAccountantListForPayroll } from '@/features/dp/time-adjustments/closing-accountant.server';
import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import { assertCurrentPayrollTeam } from './launch-team.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import type { ServerUserContext } from '@/lib/auth-server';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { sendEmail } from '@/lib/email/resend';
import { adminApp, dbAdmin } from '@/lib/firebase-admin';
import { firebaseClientConfig } from '@/lib/firebase-client-config';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { payrollContactId } from './contact.server';
import { sendPayrollCycleSchema, sendPayrollPreviewSchema, type RegionalPayrollCycle } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { savePayrollOriginal } from './inbound.server';
import { payrollSemanticHash } from './semantic-hash';
import { confirmDelivery, deliveryInstruction, deliveryPlan, deliveryPreview, fiscalLines, publicDeliveryRow,
  readDeliveryEvent, writeDelivery, type DeliveryManifest } from './delivery.server';

const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const htmlText = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const MAX_PDF = 25 * 1024 * 1024;
const IDEMPOTENCY_MS = 23 * 60 * 60_000; // provider retention is 24h; leave a margin
type Artifact = { id: string; path: string; sha256: string; filename: string };
type SendState = { operationId: string; operationHash: string; startedAt: string; contactVersion: number;
  recipientHash: string; inboundRecipient: string; inboundTokenHash: string; idempotencyKey: string;
  exposureId: string; exposureHash: string; leaseId?: string; leaseUntil?: number;
  artifact?: Artifact; providerId?: string | null; lastError?: string | null };
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date; randomToken: () => string;
  renderPdf: typeof renderAccountantListForPayroll; send: typeof sendEmail;
  saveFile: (path: string, bytes: Buffer) => Promise<void>; readFile: (path: string) => Promise<Buffer>;
  resolveContact: typeof resolveCompanyProcessContact };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  randomToken: () => randomBytes(32).toString('hex'), renderPdf: renderAccountantListForPayroll,
  send: async (...args) => { assertPayrollExternalProvider('resend'); return sendEmail(...args); },
  resolveContact: resolveCompanyProcessContact,
  saveFile: savePayrollOriginal,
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
async function sendContext(actor: ServerUserContext, cycleId: string, deps: Dependencies) {
  assertPayrollCyclePermission(actor, 'sendToAccountant');
  const cycleRef = deps.hrDb.collection('dp_payrollCycles').doc(cycleId);
  const initial = await cycleRef.get();
  const cycle = initial.data() as RegionalPayrollCycle | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  const configured = await deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(actor.workspace_id, cycle.organizationKey)).get();
  if (!configured.exists || configured.get('workspaceId') !== actor.workspace_id) throw fail('DP_PAYROLL_CONTACT_MISSING', 'Configure o contato contábil desta regional.');
  const contact = await deps.resolveContact('payroll', { entityId: configured.get('accountantEntityId') });
  if (!contact || contact.entityId !== configured.get('accountantEntityId')) throw fail('DP_PAYROLL_CONTACT_CHANGED', 'O contato contábil mudou. Confira a configuração.');
  const recipient = contact.email.toLowerCase();
  return { cycle, cycleRef, configured, recipient };
}

async function emailPlan(deps: Dependencies, tx: Transaction, cycle: RegionalPayrollCycle,
  recipient: string, entityId: string, contactVersion: number) {
  const { people } = await assertCurrentPayrollTeam(deps.hrDb, cycle, tx);
  const lines = await fiscalLines(deps, tx, cycle, people.map((person) => person.id));
  return deliveryPlan(deps, tx, cycle, lines, 'email', [entityId, String(contactVersion), hash(recipient)]);
}

export async function readRegionalPayrollSendPreview(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const { cycleId } = sendPayrollPreviewSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, cycleRef, configured, recipient } = await sendContext(actor, cycleId, deps);
  return deps.hrDb.runTransaction(async (tx) => {
    const [current, configuration] = await Promise.all([tx.get(cycleRef), tx.get(configured.ref)]);
    if (current.get('revision') !== cycle.revision || configuration.get('version') !== configured.get('version'))
      throw fail('DP_PAYROLL_CYCLE_VERSION_CONFLICT', 'O ciclo ou contato mudou. Atualize a tela.');
    const plan = await emailPlan(deps, tx, cycle, recipient, configured.get('accountantEntityId'), configured.get('version'));
    return { cycleId, expectedRevision: cycle.revision, previewHash: plan.previewHash, ...deliveryPreview(plan) };
  }, { readOnly: true });
}

/** Human action only. Storage, Firestore and Resend form a resumable saga, never one transaction. */
export async function sendRegionalPayrollCycle(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = sendPayrollCycleSchema.parse(raw), deps = { ...defaults, ...injected };
  const { cycle, cycleRef, configured, recipient } = await sendContext(actor, input.cycleId, deps);
  const operationHash = payrollSemanticHash({ cycleId: cycle.id, manifestHash: cycle.closureManifestHash,
    previewHash: input.previewHash ?? null, confirmations: [...input.confirmations ?? []].sort((a, b) => a.uid.localeCompare(b.uid)),
    contactVersion: configured.get('version'), recipient });
  const { state, status, manifest } = await deps.hrDb.runTransaction(async (tx) => {
    const [current, configuration] = await Promise.all([tx.get(cycleRef), tx.get(configured.ref)]);
    if (current.get('workspaceId') !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
    if (configuration.get('version') !== configured.get('version') || configuration.get('accountantEntityId') !== configured.get('accountantEntityId'))
      throw fail('DP_PAYROLL_CONTACT_CHANGED', 'O contato contábil mudou durante o envio.');
    const currentCycle = current.data() as RegionalPayrollCycle;
    const existing = current.get('sendState') as SendState | undefined;
    if (existing) {
      if (!existing.exposureId || existing.operationHash !== operationHash)
        throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio já foi iniciado com outra instrução. Confira o histórico.');
      const event = readDeliveryEvent(await tx.get(deps.hrDb.collection('dp_payrollCycleEvents').doc(existing.exposureId)), currentCycle, 'email');
      if (event.manifestHash !== existing.exposureHash) throw fail('DP_PAYROLL_SEND_CONFLICT', 'O manifesto de envio mudou.');
      if (!existing.providerId) {
        const plan = await emailPlan(deps, tx, currentCycle, recipient, configured.get('accountantEntityId'), configured.get('version'));
        assertEmailPlan(event.manifest, plan.manifest);
        await confirmDelivery(deps, tx, plan);
      }
      return { state: existing, status: currentCycle.status, manifest: event.manifest };
    }
    if (current.get('revision') !== input.expectedRevision) throw fail('DP_PAYROLL_CYCLE_VERSION_CONFLICT', 'O ciclo mudou. Atualize a tela.');
    if (current.get('status') !== 'prepared') throw fail('DP_PAYROLL_SEND_STATE_INVALID', 'O ciclo não está pronto para enviar.');
    const plan = await emailPlan(deps, tx, currentCycle, recipient, configured.get('accountantEntityId'), configured.get('version'));
    if (input.previewHash && input.previewHash !== plan.previewHash || !input.previewHash && plan.manifest.rows.some((row) => row.antecedent))
      throw fail('DP_PAYROLL_SEND_PREVIEW_CHANGED', 'Confira a prévia contábil e confirme a retificação antes de enviar.');
    const manifest = await confirmDelivery(deps, tx, plan, input.confirmations);
    const exposureHash = payrollSemanticHash(manifest), exposureId = payrollSemanticHash([cycle.id, 'email', exposureHash]);
    const token = deps.randomToken().toLowerCase();
    const candidateState: SendState = { operationId: input.operationId, operationHash, startedAt: deps.now().toISOString(),
      contactVersion: Number(configured.get('version')), recipientHash: hash(recipient), inboundRecipient: address(token),
      inboundTokenHash: hash(token), idempotencyKey: `payroll_${exposureId}`, exposureId, exposureHash };
    tx.update(cycleRef, { status: 'preparing_send', sendState: candidateState, micro: 'ready_to_send', revision: input.expectedRevision + 1 });
    writeDelivery(tx, plan, manifest, currentCycle, actor.decoded.uid, candidateState.startedAt,
      deps.hrDb.collection('dp_payrollCycleEvents').doc(exposureId),
      { clientPreviewHash: input.previewHash ?? null, confirmationHash: payrollSemanticHash(input.confirmations ?? []) });
    return { state: candidateState, status: 'preparing_send' as const, manifest };
  });
  if (state.providerId) return { status, providerId: state.providerId };
  if (deps.now().getTime() - Date.parse(state.startedAt) > IDEMPOTENCY_MS) {
    throw fail('DP_PAYROLL_SEND_UNCERTAIN_EXPIRED', 'O envio pode ter ocorrido. Reconcilie no provedor antes de nova tentativa.');
  }
  let artifact = state.artifact;
  let bytes: Buffer;
  if (artifact) bytes = await deps.readFile(artifact.path);
  else {
    const rendered = await deps.renderPdf(actor, { competence: cycle.competence, organizationKey: cycle.organizationKey,
      delivery: manifest, generatedAt: state.startedAt });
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
      await assertCurrentPayrollTeam(deps.hrDb, fresh.data() as RegionalPayrollCycle, tx);
      if ((fresh.get('sendState') as SendState | undefined)?.operationHash !== operationHash) throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio foi alterado.');
      if (document.exists && (document.get('contentHash') !== artifact!.sha256 || document.get('storagePath') !== artifact!.path)) {
        throw fail('DP_PAYROLL_ARTIFACT_CONFLICT', 'O arquivo do ciclo diverge da tentativa anterior.');
      }
      if (!document.exists) tx.create(documentRef, { workspaceId: cycle.workspaceId, subjectKeys: cycle.subjectKeys,
        actorKeys: ['main.users:' + actor.decoded.uid],
        systemTemplateId: 'system-dp-regional-payroll-closing', systemTemplateVersion: 2,
        documentTypeCode: 'UNKNOWN_DOCUMENT', accessPolicyId: 'ADMIN_ONLY', archiveContext: 'regionalPayroll', status: 'pending_storage',
        displayName: 'Fechamento geral para contabilidade', caseId: `payroll-${cycle.competence}`,
        storagePath: artifact!.path, contentHash: artifact!.sha256, mimeType: 'application/pdf', size: bytes.length,
        payrollCycleId: cycle.id, deliveryExposureId: state.exposureId, deliveryManifestHash: state.exposureHash,
        createdAt: deps.now().toISOString(), createdBy: actor.decoded.uid });
    });
    await assertCurrentPayrollTeam(deps.hrDb, cycle);
    await deps.saveFile(artifact.path, bytes);
    await deps.hrDb.runTransaction(async (tx) => {
      const fresh = await tx.get(cycleRef);
      await assertCurrentPayrollTeam(deps.hrDb, fresh.data() as RegionalPayrollCycle, tx);
      if ((fresh.get('sendState') as SendState | undefined)?.operationHash !== operationHash) throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio foi alterado.');
      tx.update(cycleRef, { 'sendState.artifact': artifact });
      tx.update(documentRef, { status: 'stored', storedAt: deps.now().toISOString() });
    });
  }
  const dispatchArtifact = artifact;
  if (hash(bytes) !== artifact.sha256) throw fail('DP_PAYROLL_ARTIFACT_HASH_CHANGED', 'O PDF regional foi alterado.');
  const stillConfigured = await deps.hrDb.collection('dp_payrollContacts').doc(configured.id).get();
  const stillContact = await deps.resolveContact('payroll', { entityId: configured.get('accountantEntityId') });
  if (stillConfigured.get('version') !== state.contactVersion || stillContact?.email.toLowerCase() !== recipient) {
    throw fail('DP_PAYROLL_CONTACT_CHANGED', 'O contato contábil mudou durante o envio.');
  }
  const leaseId = randomBytes(16).toString('hex');
  const dispatchRef = deps.hrDb.collection('dp_payrollCycleEvents').doc(`${state.exposureId}_dispatch`);
  const accepted = await deps.hrDb.runTransaction(async (tx) => {
    const [current, configuration, dispatch] = await Promise.all([tx.get(cycleRef), tx.get(configured.ref), tx.get(dispatchRef)]);
    const saved = current.get('sendState') as SendState;
    if (saved.operationHash !== operationHash || saved.exposureHash !== state.exposureHash)
      throw fail('DP_PAYROLL_SEND_CONFLICT', 'A reserva de envio mudou.');
    if (configuration.get('version') !== state.contactVersion || saved.artifact?.sha256 !== dispatchArtifact.sha256
      || dispatch.exists && dispatch.get('artifactHash') !== dispatchArtifact.sha256)
      throw fail('DP_PAYROLL_SEND_PREVIEW_CHANGED', 'O contato ou o PDF mudou antes do envio.');
    if (saved.providerId) return saved.providerId;
    if (saved.leaseUntil && saved.leaseUntil > deps.now().getTime())
      throw fail('DP_PAYROLL_SEND_IN_PROGRESS', 'Este envio está em andamento.');
    const plan = await emailPlan(deps, tx, current.data() as RegionalPayrollCycle, recipient, configured.get('accountantEntityId'), configured.get('version'));
    assertEmailPlan(manifest, plan.manifest);
    await confirmDelivery(deps, tx, plan);
    if (!dispatch.exists) tx.create(dispatchRef, { workspaceId: cycle.workspaceId, competence: cycle.competence, cycleId: cycle.id,
      unitIds: cycle.unitIds, subjectKeys: cycle.subjectKeys, actorKeys: [`main.users:${actor.decoded.uid}`],
      action: 'accountant_dispatch_reserved', at: deps.now().toISOString(), exposureId: state.exposureId,
      deliveryManifestHash: state.exposureHash, artifactHash: dispatchArtifact.sha256, artifactId: dispatchArtifact.id });
    tx.update(cycleRef, { 'sendState.leaseId': leaseId, 'sendState.leaseUntil': deps.now().getTime() + 5 * 60_000 });
    return null;
  });
  if (accepted) return { status: 'awaiting_statement' as const, providerId: accepted };
  const rectification = manifest.rows.some((row) => row.antecedent);
  const copy = manifest.rows.some((row) => row.copyOf);
  const priorVersions = [...new Set(manifest.rows.flatMap((row) => row.antecedent ? [row.antecedent.closureVersion] : []))]
    .sort((left, right) => left - right);
  const previous = priorVersions.length > 6 ? ' · antecedentes no PDF'
    : priorVersions.length ? ` · retifica ${priorVersions.map((version) => 'v' + version).join('/')}` : '';
  let sent;
  try {
    const instructions = manifest.rows.map((row) =>
      `<li>${htmlText(row.displayName ?? row.uid)} · ${htmlText(deliveryInstruction(publicDeliveryRow(row)))}</li>`).join('');
    sent = await deps.send({ to: recipient, subject: `${rectification ? 'Retificação de folha' : 'Fechamento regional'} ${cycle.competence} · v${cycle.closureVersion}${previous}${copy ? ' · cópia de remessa' : ''}`,
      html: `<p>Remessa ${cycle.id}. Confira a instrução por pessoa antes de lançar. Responda a esta mensagem com o extrato da folha.</p><ul>${instructions}</ul>`,
      replyTo: state.inboundRecipient, idempotencyKey: state.idempotencyKey,
      attachments: [{ filename: artifact.filename, content: bytes.toString('base64'), contentType: 'application/pdf' }] });
  } catch (cause) {
    await deps.hrDb.runTransaction(async (tx) => {
      const fresh = await tx.get(cycleRef), saved = fresh.get('sendState') as SendState | undefined;
      if (saved?.operationHash === operationHash && saved.leaseId === leaseId && !saved.providerId)
        tx.update(cycleRef, { status: 'send_uncertain', 'sendState.leaseUntil': 0,
          'sendState.lastError': 'Envio incerto; reconcilie no provedor.', updatedAt: deps.now().toISOString() });
    });
    throw new AppError({ code: 'DP_PAYROLL_SEND_UNCERTAIN', kind: 'TRANSIENT_EXTERNAL', safeMessage: 'O envio pode ter ocorrido. Reconcilie antes de tentar novamente.', cause });
  }
  return deps.hrDb.runTransaction(async (tx) => {
      const fresh = await tx.get(cycleRef);
      const saved = fresh.get('sendState') as SendState | undefined;
      if (saved?.operationHash !== operationHash || saved.exposureHash !== state.exposureHash)
        throw fail('DP_PAYROLL_SEND_CONFLICT', 'O envio foi alterado.');
      if (saved.providerId) {
        if (saved.providerId !== sent.id) throw fail('DP_PAYROLL_PROVIDER_CONFLICT', 'O provedor retornou protocolos diferentes.');
        return { status: fresh.get('status') as RegionalPayrollCycle['status'], providerId: saved.providerId };
      }
      const sentAt = deps.now().toISOString();
      const reminderHours = configured.get('responseReminderHours');
      tx.update(cycleRef, { status: 'awaiting_statement', micro: 'awaiting_statement',
        'sendState.providerId': sent.id, 'sendState.lastError': null, 'sendState.sentAt': sentAt,
        responseReminderRequestId: state.operationId, responseReminderRecipientUid: actor.decoded.uid,
        responseReminderContactVersion: configured.get('version'), responseReminderHours: reminderHours ?? null,
        responseReminderDueAt: Number.isInteger(reminderHours)
          ? new Date(Date.parse(sentAt) + reminderHours * 3_600_000).toISOString() : null,
        responseReminderStatus: Number.isInteger(reminderHours) ? 'pending' : 'disabled',
        updatedAt: sentAt });
      tx.create(deps.hrDb.collection('dp_payrollCycleEvents').doc(`${state.exposureId}_accepted`), { workspaceId: cycle.workspaceId,
        cycleId: cycle.id, competence: cycle.competence, action: 'sent_to_accountant', revision: fresh.get('revision'),
        subjectKeys: cycle.subjectKeys, unitIds: cycle.unitIds, exposureId: state.exposureId, deliveryManifestHash: state.exposureHash,
        actorKeys: [`main.users:${actor.decoded.uid}`], artifactHash: dispatchArtifact.sha256, artifactId: dispatchArtifact.id, at: sentAt, providerId: sent.id });
      return { status: 'awaiting_statement' as const, providerId: sent.id };
  });
}

function assertEmailPlan(reserved: DeliveryManifest, live: DeliveryManifest) {
  const comparable = (manifest: DeliveryManifest) => ({ ...manifest, rows: manifest.rows.map((row) => ({
    uid: row.uid, employerCnpj: row.employerCnpj, employerUnitId: row.employerUnitId, proofHash: row.proofHash, antecedent: row.antecedent,
  })) });
  if (payrollSemanticHash(comparable(reserved)) !== payrollSemanticHash(comparable(live)))
    throw fail('DP_PAYROLL_SEND_PREVIEW_CHANGED', 'As fontes da remessa mudaram durante o envio.');
}
