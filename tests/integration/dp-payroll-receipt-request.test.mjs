import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';
import { enableServerOnlyTestImports } from '../helpers/server-only-runtime.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });
enableServerOnlyTestImports('demo-coala-repository');
const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { hrDbAdmin } = await import('../../src/lib/firebase-rh-admin.ts');
const { competenceDocument } = await import('../../src/features/dp/time-adjustments/organization-closure.server.ts');
const { payrollCycleId } = await import('../../src/features/dp/payroll-cycle/service.server.ts');
const { savePayrollContact } = await import('../../src/features/dp/payroll-cycle/contact.server.ts');
const { readReceiptRequest, sendReceiptRequest } = await import('../../src/features/dp/payroll-cycle/receipt-request.server.ts');
const { payrollStageStatus, receiptRequestStatusOf } = await import('../../src/features/dp/payroll-cycle/receipt-request-model.ts');
const { ingestPayrollInbound, payrollInboundRecipient } = await import('../../src/features/dp/payroll-cycle/inbound.server.ts');
const { PERSON_SOURCES } = await import('../../src/features/privacy/person-inventory.ts');
const { collectPersonSource } = await import('../../src/features/privacy/person-inventory.server.ts');

const sha = (value) => createHash('sha256').update(value).digest('hex');
const ACCOUNTANT = 'contador@example.test';
const ROOT = '<envio-inicial@example.test>';
const STATEMENT_REPLY = '<extrato-do-contador@example.test>';
const oldInbound = process.env.PAYROLL_INBOUND_ADDRESS;
process.env.PAYROLL_INBOUND_ADDRESS = 'folha@example.test';
test.after(() => {
  if (oldInbound === undefined) delete process.env.PAYROLL_INBOUND_ADDRESS;
  else process.env.PAYROLL_INBOUND_ADDRESS = oldInbound;
});

/** Synthetic regional with an approved statement and no receipt request on record. */
async function approvedCycle() {
  const workspaceId = `pedido-${randomUUID().slice(0, 8)}`, competence = '2026-11', unitId = `${workspaceId}-unit`;
  const organizationKey = `unit:${unitId}`, cycleId = payrollCycleId(workspaceId, competence, organizationKey, 1);
  const uid = `${workspaceId}-titular`, actorUid = `${workspaceId}-operador`, entityId = `${workspaceId}-contador`;
  const versionId = sha(`${cycleId}:statement`), statementHash = 'b'.repeat(64), approvalHash = 'c'.repeat(64);
  const token = randomUUID().replaceAll('-', ''), inboundRecipient = `folha+${token}@example.test`;
  const actor = { workspace_id: workspaceId, decoded: { uid: actorUid }, viewAs: null,
    userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [unitId] }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true, manageContacts: true, sendToAccountant: true } } } };
  const cycle = hrDbAdmin.collection('dp_payrollCycles').doc(cycleId);
  const version = hrDbAdmin.collection('dp_payrollStatementVersions').doc(versionId);
  const document = hrDbAdmin.collection('employeeDocuments').doc(`payroll-statement-${versionId}`);
  const closure = competenceDocument(hrDbAdmin, workspaceId, competence);
  const entity = dbAdmin.collection('entities').doc(entityId);
  const outbox = hrDbAdmin.collection('dp_payrollReceiptRequestOutbox').doc(`${cycleId}_1`);
  const entityData = (email) => ({ type: 'company', name: 'Contador Demo', cnpj: '12345678000190', status: 'active',
    departmentEmailPurposes: ['payroll'], contact: { emails: email ? [{ email, department: 'Contabilidade', purposes: ['payroll'] }] : [] } });
  await Promise.all([
    dbAdmin.collection('dp_units').doc(unitId).set({ workspaceId, name: 'Demo' }),
    entity.set(entityData(ACCOUNTANT)),
    closure.set({ workspaceId, competence, organizations: { [organizationKey]: { status: 'closed', version: 1,
      manifestHash: 'manifest', unitIds: [unitId], peopleCount: 1, frozenDays: { [uid]: '1'.repeat(30) } } },
      completions: { [uid]: { version: 1, parts: { [organizationKey]: 1 } } } }),
    closure.collection('versions').doc('1').set({ workspaceId, competence, organizationKey, status: 'closed', manifestHash: 'manifest' }),
    closure.collection('versions').doc('1').collection('people').doc(uid).set({ uid }),
    cycle.set({ id: cycleId, workspaceId, competence, organizationKey, closureVersion: 1, closureManifestHash: 'manifest',
      unitIds: [unitId], personCount: 1, subjectKeys: [`main.users:${uid}`], status: 'awaiting_receipts', micro: 'awaiting_receipts',
      macro: 'payroll', revision: 4, latestStatementVersionId: versionId, approvedStatementVersionId: versionId,
      approvedStatementHash: statementHash,
      sendState: { inboundTokenHash: sha(token), inboundRecipient, recipientHash: sha(ACCOUNTANT),
        providerId: 'resend-inicial', sentAt: '2026-12-01T12:00:00.000Z' } }),
    version.set({ workspaceId, cycleId, competence, organizationKey, version: 1, status: 'approved', statementHash, approvalHash,
      approvedBy: actorUid, approvedPersonCount: 1, personCount: 1, subjectKeys: [`main.users:${uid}`], documentId: document.id,
      threadMessageId: STATEMENT_REPLY, authenticatedSentMessageId: ROOT, threadReferences: [ROOT] }),
    document.set({ workspaceId, status: 'stored', accessPolicyId: 'ADMIN_ONLY', contentHash: statementHash }),
  ]);
  await savePayrollContact(actor, { organizationKey, accountantEntityId: entityId, expectedVersion: 0, operationId: randomUUID() });
  const input = (extra = {}) => ({ cycleId, version: 1, statementHash, approvalHash, expectedRevision: 4, expectedContactVersion: 1,
    message: 'Extrato aprovado.\nPode emitir os recibos <b>"hoje"</b> & responder?', confirmed: true, operationId: randomUUID(), ...extra });
  return { workspaceId, competence, organizationKey, cycleId, uid, actorUid, actor, entityId, versionId, statementHash, approvalHash,
    inboundRecipient, cycle, version, document, closure, entity, entityData, outbox, input };
}

/** Fake provider with the same idempotency behaviour: one e-mail per key, identical payload required. */
function fakeProvider() {
  const calls = [], delivered = new Map();
  return { calls, delivered, async send(message) {
    calls.push(message);
    const previous = delivered.get(message.idempotencyKey);
    if (previous) { assert.deepEqual(message, previous.message, 'retomada precisa repetir exatamente o mesmo e-mail'); return { id: previous.id }; }
    const id = `resend-pedido-${delivered.size + 1}`;
    delivered.set(message.idempotencyKey, { id, message });
    return { id };
  } };
}
const failingProvider = { calls: 0, async send() { this.calls += 1; throw new Error('provedor indisponível'); } };

test('abrir não envia; o pedido humano envia uma vez na mesma conversa e a repetição não duplica', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), deps = { send: provider.send };
  const before = await readReceiptRequest(s.actor, { cycleId: s.cycleId }, deps);
  assert.equal(before.state, 'not_requested');
  assert.equal(before.blocker, null);
  assert.deepEqual(before.recipient, { companyName: 'Contador Demo', department: 'Contabilidade', email: ACCOUNTANT });
  assert.equal(before.contactVersion, 1);
  assert.equal(provider.calls.length, 0);
  assert.equal((await s.outbox.get()).exists, false, 'leitura não grava intenção');

  const input = s.input();
  const result = await sendReceiptRequest(s.actor, input, deps);
  assert.equal(result.status, 'sent');
  assert.equal(result.replayed, false);
  assert.equal(provider.calls.length, 1);
  const [mail] = provider.calls;
  assert.equal(mail.to, ACCOUNTANT);
  assert.equal(mail.subject, 'Re: Fechamento regional 2026-11');
  assert.equal(mail.replyTo, s.inboundRecipient);
  assert.deepEqual(mail.thread, { inReplyTo: STATEMENT_REPLY, references: [ROOT] });
  assert.equal(mail.text, input.message);
  assert.equal(mail.html, '<p>Extrato aprovado.<br>Pode emitir os recibos &lt;b&gt;&quot;hoje&quot;&lt;/b&gt; &amp; responder?</p>');
  assert.equal(mail.idempotencyKey, `payroll_receipt_request_${s.cycleId}_1`);

  const stored = (await s.outbox.get()).data();
  assert.equal(stored.status, 'sent');
  assert.equal(stored.workspaceId, s.workspaceId);
  assert.deepEqual(stored.actorKeys, [`main.users:${s.actorUid}`]);
  assert.deepEqual(stored.subjectKeys, [`main.users:${s.uid}`]);
  assert.equal(JSON.stringify(stored).includes(ACCOUNTANT), false, 'o endereço continua somente no cadastro da empresa');
  const cycle = (await s.cycle.get()).data();
  assert.equal(cycle.status, 'awaiting_receipts');
  assert.equal(cycle.revision, 4, 'comunicar não é transição da folha');
  assert.equal(receiptRequestStatusOf(cycle), 'sent');
  assert.equal(payrollStageStatus({ status: cycle.status, receiptRequestStatus: 'sent' }), 'awaiting_receipts');
  assert.equal((await s.version.get()).get('status'), 'approved');
  const event = await hrDbAdmin.collection('dp_payrollCycleEvents').doc(`${s.cycleId}_receipt_request_1`).get();
  assert.equal(event.get('action'), 'receipts_requested');

  assert.equal((await sendReceiptRequest(s.actor, input, deps)).replayed, true);
  await assert.rejects(sendReceiptRequest(s.actor, s.input(), deps), { code: 'DP_PAYROLL_RECEIPT_REQUEST_CONFLICT' });
  await assert.rejects(sendReceiptRequest(s.actor, { ...input, message: 'Outra mensagem com mais de vinte caracteres.' }, deps),
    { code: 'DP_PAYROLL_RECEIPT_REQUEST_CONFLICT' });
  await assert.rejects(sendReceiptRequest({ ...s.actor, decoded: { uid: `${s.actorUid}-outro` } }, input, deps),
    { code: 'DP_PAYROLL_RECEIPT_REQUEST_CONFLICT' });
  await s.entity.set(s.entityData('novo@example.test'));
  assert.equal((await sendReceiptRequest(s.actor, input, deps)).replayed, true, 'replay confirmado não depende do contato atual');
  assert.equal(provider.calls.length, 1);

  const after = await readReceiptRequest(s.actor, { cycleId: s.cycleId }, deps);
  assert.equal(after.state, 'sent');
  assert.equal(after.resume, null);
  for (const secret of [s.inboundRecipient, 'payroll_receipt_request_', 'resend-', 'inboundTokenHash', 'recipientHash']) {
    assert.equal(JSON.stringify(after).includes(secret), false, `DTO expõe ${secret}`);
  }

  // Descoberta pela pessoa: titular da equipe e operador ficam em papéis distintos.
  const asSubject = await hrDbAdmin.collection('dp_payrollReceiptRequestOutbox').where('subjectKeys', 'array-contains', `main.users:${s.uid}`).limit(5).get();
  const asActor = await hrDbAdmin.collection('dp_payrollReceiptRequestOutbox').where('actorKeys', 'array-contains', `main.users:${s.actorUid}`).limit(5).get();
  assert.deepEqual([asSubject.size, asActor.size], [1, 1]);
  assert.equal(stored.subjectKeys.includes(`main.users:${s.actorUid}`), false);
  assert.deepEqual(PERSON_SOURCES.filter((source) => source.collection === 'dp_payrollReceiptRequestOutbox')
    .map((source) => [source.field, source.role, source.database, source.coverage]).sort(),
  [['actorKeys', 'actor', 'hr', 'live'], ['subjectKeys', 'participant', 'hr', 'live']]);
});

test('chamadas concorrentes resultam em um único e-mail e uma operação diferente é recusada', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), input = s.input();
  let release, entered;
  const inFlight = new Promise((resolve) => { entered = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const first = sendReceiptRequest(s.actor, input, { send: async (message) => { entered(); await gate; return provider.send(message); } });
  await inFlight;
  await assert.rejects(sendReceiptRequest(s.actor, input, { send: provider.send }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_IN_PROGRESS' });
  await assert.rejects(sendReceiptRequest(s.actor, s.input(), { send: provider.send }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_CONFLICT' });
  assert.equal((await readReceiptRequest(s.actor, { cycleId: s.cycleId })).state, 'sending');
  release();
  assert.equal((await first).status, 'sent');
  assert.equal(provider.calls.length, 1);

  const other = await approvedCycle(), parallel = fakeProvider(), same = other.input();
  const results = await Promise.allSettled([1, 2].map(() => sendReceiptRequest(other.actor, same, { send: parallel.send })));
  assert.ok(results.some((result) => result.status === 'fulfilled'));
  assert.equal(parallel.delivered.size, 1);
  assert.equal(parallel.calls.length, 1);
});

test('falha no envio preserva a aprovação e só a mesma operação, pelo mesmo ator, pode ser retomada', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), input = s.input();
  await assert.rejects(sendReceiptRequest(s.actor, input, { send: async () => { throw new Error('timeout'); } }),
    { code: 'DP_PAYROLL_RECEIPT_REQUEST_UNCERTAIN' });
  const cycle = (await s.cycle.get()).data();
  assert.equal(cycle.status, 'awaiting_receipts');
  assert.equal(receiptRequestStatusOf(cycle), 'uncertain');
  assert.equal((await s.version.get()).get('status'), 'approved');
  const view = await readReceiptRequest(s.actor, { cycleId: s.cycleId });
  assert.equal(view.state, 'uncertain');
  assert.deepEqual(view.resume, { operationId: input.operationId, expectedRevision: 4, expectedContactVersion: 1, message: input.message });
  const colleague = { ...s.actor, decoded: { uid: `${s.actorUid}-colega` } };
  assert.equal((await readReceiptRequest(colleague, { cycleId: s.cycleId })).resume, null);
  const reader = { ...s.actor, permissions: { dp: { view: true, payroll: { view: true } } } };
  assert.equal((await readReceiptRequest(reader, { cycleId: s.cycleId })).resume, null);
  await assert.rejects(sendReceiptRequest(s.actor, s.input(), { send: provider.send }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_CONFLICT' });
  await assert.rejects(sendReceiptRequest(colleague, input, { send: provider.send }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_CONFLICT' });
  assert.equal(provider.calls.length, 0);
  assert.equal((await sendReceiptRequest(s.actor, input, { send: provider.send })).status, 'sent');
  assert.equal(provider.delivered.size, 1);
});

test('provedor aceita e a confirmação não grava: sem sucesso falso e sem segundo e-mail', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), input = s.input();
  let offline = false;
  const flaky = new Proxy(hrDbAdmin, { get(target, property) {
    if (property === 'runTransaction') return (body) => offline ? Promise.reject(new Error('banco indisponível')) : target.runTransaction(body);
    const value = Reflect.get(target, property);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  await assert.rejects(sendReceiptRequest(s.actor, input, { hrDb: flaky,
    send: async (message) => { const sent = await provider.send(message); offline = true; return sent; } }),
  { code: 'DP_PAYROLL_RECEIPT_REQUEST_UNCERTAIN' });
  const pending = await s.outbox.get();
  assert.equal(pending.get('status'), 'sending');
  assert.equal(pending.get('providerId'), null);
  await assert.rejects(sendReceiptRequest(s.actor, input, { send: provider.send }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_IN_PROGRESS' });
  const later = () => new Date(Date.now() + 5 * 60_000);
  assert.equal((await readReceiptRequest(s.actor, { cycleId: s.cycleId }, { now: later })).state, 'uncertain');
  assert.equal(receiptRequestStatusOf((await s.cycle.get()).data(), later()), 'uncertain');
  assert.equal((await sendReceiptRequest(s.actor, input, { send: provider.send, now: later })).status, 'sent');
  assert.equal(provider.delivered.size, 1);
  assert.equal(provider.calls.length, 2);
  assert.equal((await s.outbox.get()).get('providerId'), 'resend-pedido-1');
});

test('passadas 23 horas sem confirmação não há novo envio', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), input = s.input();
  await assert.rejects(sendReceiptRequest(s.actor, input, { send: async () => { throw new Error('timeout'); } }),
    { code: 'DP_PAYROLL_RECEIPT_REQUEST_UNCERTAIN' });
  const now = () => new Date(Date.now() + 23 * 60 * 60_000 + 60_000), deps = { send: provider.send, now };
  const view = await readReceiptRequest(s.actor, { cycleId: s.cycleId }, deps);
  assert.equal(view.state, 'expired');
  assert.equal(view.resume, null);
  await assert.rejects(sendReceiptRequest(s.actor, input, deps), { code: 'DP_PAYROLL_RECEIPT_REQUEST_EXPIRED' });
  await assert.rejects(sendReceiptRequest(s.actor, s.input(), deps), { code: 'DP_PAYROLL_RECEIPT_REQUEST_CONFLICT' });
  assert.equal(provider.calls.length, 0);
});

test('identidade, escopo, contato, fechamento e origem incompleta bloqueiam antes de qualquer envio', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), deps = { send: provider.send };
  const rejects = async (code, input = s.input(), actor = s.actor) => assert.rejects(sendReceiptRequest(actor, input, deps), { code });

  await assert.rejects(sendReceiptRequest(s.actor, { ...s.input(), to: 'outro@example.test' }, deps), { name: 'ZodError' });
  await assert.rejects(sendReceiptRequest(s.actor, { ...s.input(), confirmed: false }, deps), { name: 'ZodError' });
  await rejects('DP_PAYROLL_CYCLE_MISSING', s.input(), { ...s.actor, workspace_id: 'outro-workspace' });
  await rejects('DP_PAYROLL_PERMISSION_DENIED', s.input(), { ...s.actor, permissions: { dp: { view: true, payroll: { view: true, sendCorrections: true, approveStatement: true } } } });
  await rejects('DP_PAYROLL_PERMISSION_DENIED', s.input(), { ...s.actor, viewAs: { userId: 'alvo' } });
  await rejects('PTRP_CLOSURE_ORGANIZATION_FORBIDDEN', s.input(), { ...s.actor, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: [] } });
  await rejects('DP_PAYROLL_CYCLE_VERSION_CONFLICT', s.input({ expectedRevision: 3 }));
  await rejects('DP_PAYROLL_RECEIPT_REQUEST_SOURCE', s.input({ statementHash: 'd'.repeat(64) }));
  await rejects('DP_PAYROLL_RECEIPT_REQUEST_SOURCE', s.input({ approvalHash: 'd'.repeat(64) }));
  await rejects('DP_PAYROLL_CONTACT_CHANGED', s.input({ expectedContactVersion: 2 }));

  const during = async (ref, patch, code) => {
    const original = (await ref.get()).data();
    await ref.update(patch);
    await rejects(code);
    assert.ok((await readReceiptRequest(s.actor, { cycleId: s.cycleId })).blocker || code === 'DP_PAYROLL_RECEIPT_REQUEST_STATE');
    await ref.set(original);
  };
  await during(s.closure, { [`organizations.${s.organizationKey}.manifestHash`]: 'reaberto' }, 'DP_PAYROLL_CLOSURE_STALE');
  await during(s.document, { status: 'pending_storage' }, 'DP_PAYROLL_RECEIPT_REQUEST_SOURCE');
  await during(s.version, { subjectKeys: [] }, 'DP_PAYROLL_RECEIPT_REQUEST_SOURCE');
  await during(s.version, { approvedPersonCount: 0 }, 'DP_PAYROLL_RECEIPT_REQUEST_SOURCE');
  await during(s.cycle, { statementSourcesPending: true }, 'DP_PAYROLL_RECEIPT_REQUEST_SOURCE');
  await during(s.version, { authenticatedSentMessageId: 'resend-inicial' }, 'DP_PAYROLL_RECEIPT_REQUEST_THREAD');

  await s.entity.set(s.entityData('novo@example.test'));
  await rejects('DP_PAYROLL_CONTACT_CHANGED');
  assert.match((await readReceiptRequest(s.actor, { cycleId: s.cycleId })).blocker, /contato contábil mudou/);
  await s.entity.set(s.entityData(null));
  await rejects('DP_PAYROLL_CONTACT_MISSING');
  const missing = await readReceiptRequest(s.actor, { cycleId: s.cycleId });
  assert.equal(missing.recipient, null);
  assert.match(missing.blocker, /Não há destinatário cadastrado/);

  await s.cycle.update({ status: 'statement_review' });
  assert.equal((await readReceiptRequest(s.actor, { cycleId: s.cycleId })).state, 'not_approved');
  assert.equal(provider.calls.length, 0);
  assert.equal((await s.outbox.get()).exists, false);
});

test('contato ou fechamento alterados durante o envio ou antes da retomada exigem reconciliação', async () => {
  const during = await approvedCycle(), provider = fakeProvider(), input = during.input();
  await assert.rejects(sendReceiptRequest(during.actor, input, { send: async (message) => {
    const sent = await provider.send(message);
    await during.closure.update({ [`organizations.${during.organizationKey}.status`]: 'open' });
    return sent;
  } }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_RECONCILE' });
  assert.equal((await during.outbox.get()).get('status'), 'needs_reconciliation');
  assert.equal((await readReceiptRequest(during.actor, { cycleId: during.cycleId })).state, 'needs_reconciliation');
  await assert.rejects(sendReceiptRequest(during.actor, input, { send: provider.send }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_RECONCILE' });
  assert.equal(provider.calls.length, 1);

  const retry = await approvedCycle(), other = fakeProvider(), pending = retry.input();
  const before = failingProvider.calls;
  await assert.rejects(sendReceiptRequest(retry.actor, pending, { send: (message) => failingProvider.send(message) }),
    { code: 'DP_PAYROLL_RECEIPT_REQUEST_UNCERTAIN' });
  assert.equal(failingProvider.calls, before + 1);
  await savePayrollContact(retry.actor, { organizationKey: retry.organizationKey, accountantEntityId: retry.entityId,
    responseReminderHours: 24, expectedVersion: 1, operationId: randomUUID() });
  await assert.rejects(sendReceiptRequest(retry.actor, pending, { send: other.send }), { code: 'DP_PAYROLL_CONTACT_CHANGED' });
  const view = await readReceiptRequest(retry.actor, { cycleId: retry.cycleId });
  assert.equal(view.state, 'uncertain');
  assert.equal(view.resume, null);
  assert.match(view.blocker, /reconcilie antes de retomar/);
  assert.equal(other.calls.length, 0);
});

async function receive(s, replyTo, sentIds, key) {
  const path = `hr/payroll-cycles/${s.workspaceId}/${key}.pdf`, bytesHash = sha(key);
  return ingestPayrollInbound({ eventId: `evento-${key}`, emailId: `email-${s.cycleId}-${key}`, eventAt: new Date().toISOString(), apiKey: 'demo',
    recipient: payrollInboundRecipient([s.inboundRecipient]), received: { from: `Contador <${ACCOUNTANT}>`, subject: 'Recibos',
      message_id: `<${key}@example.test>`, authentication: { dmarc: 'pass' }, headers: { 'in-reply-to': replyTo },
      attachments: [{ id: key, filename: 'recibos.pdf', content_type: 'application/pdf', size: 100 }] } },
  { sentMessageId: async (id) => sentIds[id] ?? null, archive: async ({ beforeStorageWrite }) => {
    await beforeStorageWrite(path, bytesHash);
    return { archiveStatus: 'stored', sha256: bytesHash, storagePath: path, size: 100, pageCount: 1 };
  } });
}

test('recibos de ciclo antigo sem pedido continuam aceitos e não viram pedido fictício', async () => {
  const s = await approvedCycle(), provider = fakeProvider();
  const received = await receive(s, ROOT, { 'resend-inicial': ROOT }, 'recibo-legado');
  assert.equal(received.status, 'awaiting_review');
  assert.equal(received.kind, 'receipt');
  assert.equal((await s.cycle.get()).get('status'), 'receipt_review');
  const view = await readReceiptRequest(s.actor, { cycleId: s.cycleId });
  assert.equal(view.state, 'not_requested');
  assert.equal(view.receiptsReceived, true);
  assert.equal(view.sentAt, null);
  await assert.rejects(sendReceiptRequest(s.actor, s.input({ expectedRevision: 5 }), { send: provider.send }),
    { code: 'DP_PAYROLL_RECEIPT_REQUEST_STATE' });
  assert.equal(provider.calls.length, 0);
  assert.equal((await s.outbox.get()).exists, false);
});

test('resposta direta ao pedido é correlacionada somente pelo envio confirmado do próprio ciclo', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), input = s.input();
  const request = '<pedido-de-recibos@example.test>';
  const sentIds = { 'resend-inicial': ROOT, 'resend-pedido-1': request };
  await sendReceiptRequest(s.actor, input, { send: provider.send });
  assert.equal((await receive(s, '<alheio@example.test>', sentIds, 'sem-vinculo')).status, 'needs_origin_review');
  const received = await receive(s, request, sentIds, 'recibo-do-pedido');
  assert.equal(received.status, 'awaiting_review');
  const versions = await hrDbAdmin.collection('dp_payrollReceiptVersions').where('cycleId', '==', s.cycleId).limit(2).get();
  assert.equal(versions.size, 1);
  assert.equal(versions.docs[0].get('verifiedReplyToMessageId'), request);
  assert.equal(versions.docs[0].get('approvedStatementVersionId'), s.versionId);
  assert.equal((await sendReceiptRequest(s.actor, input, { send: provider.send })).replayed, true);
  assert.equal(provider.calls.length, 1);
});

test('pedido em reconciliação não vira trava: o recibo respondendo à conversa continua entrando', async () => {
  const s = await approvedCycle(), provider = fakeProvider(), input = s.input();
  await assert.rejects(sendReceiptRequest(s.actor, input, { send: async (message) => {
    const sent = await provider.send(message);
    await savePayrollContact(s.actor, { organizationKey: s.organizationKey, accountantEntityId: s.entityId,
      responseReminderHours: 24, expectedVersion: 1, operationId: randomUUID() });
    return sent;
  } }), { code: 'DP_PAYROLL_RECEIPT_REQUEST_RECONCILE' });
  assert.equal((await s.outbox.get()).get('status'), 'needs_reconciliation');
  const received = await receive(s, ROOT, { 'resend-inicial': ROOT }, 'recibo-apos-reconciliacao');
  assert.equal(received.status, 'awaiting_review');
  assert.equal((await s.cycle.get()).get('status'), 'receipt_review');
});

test('inventário pessoal encontra o pedido por titular e por operador, sem misturar papéis, workspace ou ViewAs', async () => {
  const s = await approvedCycle();
  await sendReceiptRequest(s.actor, s.input(), { send: fakeProvider().send });
  await Promise.all([s.uid, s.actorUid].map((id) => dbAdmin.collection('users').doc(id)
    .set({ workspaceId: s.workspaceId, username: 'Pessoa sintética' })));
  // Descobrir alguém exige também ler o cadastro da pessoa (fonte âncora), além do acesso global à folha.
  const admin = { ...s.actor, userDoc: { unitAccessScope: 'all' },
    permissions: { dp: { view: true, payroll: { view: true }, collaborators: { view: true } } } };
  const find = (sourceId, uid, actor = admin) =>
    collectPersonSource({ actor, sourceId, ref: { namespace: 'main.users', id: uid }, limit: 20 });
  const ids = async (sourceId, uid) => (await find(sourceId, uid)).items.map((item) => item.id);
  const participants = 'payroll-receipt-request-outbox-participants', actors = 'payroll-receipt-request-outbox-actors';
  assert.deepEqual(await ids(participants, s.uid), [s.outbox.id]);
  assert.deepEqual(await ids(actors, s.actorUid), [s.outbox.id]);
  assert.deepEqual(await ids(participants, s.actorUid), []);
  assert.deepEqual(await ids(actors, s.uid), []);
  assert.equal((await find(participants, s.uid, s.actor)).status, 'restricted', 'escopo parcial de unidades não enumera a folha');
  assert.equal((await find(participants, s.uid, { ...admin, permissions: { dp: { view: true } } })).status, 'restricted');
  assert.equal((await find(participants, s.uid, { ...admin, viewAs: { targetUserId: s.uid, targetUsername: 'Pessoa', readOnly: true } })).status, 'restricted');
  await assert.rejects(find(participants, s.uid, { ...admin, workspace_id: 'outro-workspace' }), { code: 'PERSON_WORKSPACE_FORBIDDEN' });
});
