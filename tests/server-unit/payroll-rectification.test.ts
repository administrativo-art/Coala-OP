import assert from 'node:assert/strict';
import test from 'node:test';
import type { Firestore } from 'firebase-admin/firestore';

import { currentPayrollPreview, payrollPreviewId } from '../../src/features/dp/payroll-cycle/preview-head.server';
import { renderAccountantPdf } from '../../src/features/dp/time-adjustments/closing-accountant-pdf';
import { readPayrollPdfPages } from '../../src/features/dp/payroll-cycle/pdf-pages.server';
import { deliveryInstruction, publicDeliveryRow, type DeliveryRow } from '../../src/features/dp/payroll-cycle/delivery.server';
import { deliverPayrollNotice } from '../../src/features/dp/payroll-cycle/payroll-notification.server';

test('prévia legada é só leitura e ponteiro inconsistente falha mesmo com v1 disponível', async () => {
  const workspaceId = 'demo-rectification', competence = '2026-12', uid = 'demo-employee';
  const values = new Map<string, Record<string, unknown>>();
  const reads: string[] = [];
  const firestore = {
    collection(name: string) { return { doc(id: string) { return { name, id }; } }; },
    async runTransaction(run: (tx: unknown) => Promise<unknown>, options: { readOnly: boolean }) {
      assert.equal(options.readOnly, true);
      return run({ async get(ref: { name: string; id: string }) {
        const path = ref.name + '/' + ref.id, fields = values.get(path);
        reads.push(path);
        return { id: ref.id, ref, exists: Boolean(fields), get: (field: string) => fields?.[field] };
      } });
    },
  } as unknown as Firestore;
  const legacy = payrollPreviewId(workspaceId, competence, uid);
  const prefix = 'dp_payrollPersonPreviews/';
  const scope = { workspaceId, competence, uid, employeeId: 'rh-employee' };
  values.set(prefix + legacy, { ...scope, previewHash: '1'.repeat(64) });
  const prior = await currentPayrollPreview(firestore, workspaceId, competence, uid);
  assert.equal(prior.head.exists, false);
  assert.equal(prior.preview.id, legacy);
  assert.equal(prior.revision, 1);
  assert.equal(reads.length, 2);
  const headPath = reads[0], current = '2'.repeat(64), previewHash = '3'.repeat(64);
  values.set(headPath, { ...scope, currentPreviewId: current, currentPreviewHash: previewHash, revision: 2 });
  await assert.rejects(currentPayrollPreview(firestore, workspaceId, competence, uid), { code: 'DP_PAYROLL_PREVIEW_HEAD_CONFLICT' });
  values.set(prefix + current, { ...scope, previewHash, version: 2 });
  assert.equal((await currentPayrollPreview(firestore, workspaceId, competence, uid)).preview.id, current);
  values.set(prefix + current, { ...scope, uid: 'other-uid', previewHash, version: 2 });
  await assert.rejects(currentPayrollPreview(firestore, workspaceId, competence, uid), { code: 'DP_PAYROLL_PREVIEW_HEAD_CONFLICT' });
});

test('PDF misto identifica a remessa, separa a primeira entrega da retificação e omite a nota interna do RH', async () => {
  const row: DeliveryRow = { uid: 'demo-employee', employerUnitId: 'demo-employer', employerCnpj: '11222333000181',
    proofHash: '1'.repeat(64), copyOf: 'same-logical-delivery',
    antecedent: { cycleId: 'antecedente-sintetico', closureVersion: 2, revision: 4, exposureId: 'demo-exposure', hash: '2'.repeat(64) },
    confirmation: { launched: true, reason: 'Nota interna sigilosa de teste', reference: 'protocolo-interno' } };
  const bytes = await renderAccountantPdf({ competence: '2026-12', version: 3, generatedAt: '2027-01-02', scope: 'organization',
    delivery: { id: 'remessa-sintetica', rectification: true }, review: [],
    companies: [{ cnpj: row.employerCnpj, legalName: 'Empregador de demonstração', people: [
      { name: 'Primeira pessoa', cpf: null, rubrics: [],
        instruction: deliveryInstruction(publicDeliveryRow({ ...row, antecedent: null, confirmation: null, copyOf: null })) },
      { name: 'Segunda pessoa', cpf: null, rubrics: [], instruction: deliveryInstruction(publicDeliveryRow(row)) },
    ] }],
  });
  const pdf = await readPayrollPdfPages(bytes, { startPage: 1, limit: 10 });
  const content = pdf.pages.map(({ text }) => text).join(' ').replace(/\s+/g, ' ');
  assert.match(content, /Retificação de folha/);
  assert.match(content, /remessa-sintetica/);
  assert.match(content, /Primeira pessoa.*Primeira remessa/);
  assert.match(content, /Segunda pessoa.*Cópia.*antecedente-sintetico.*Ajustar o registro existente/);
  assert.doesNotMatch(content, /Nota interna|protocolo-interno/);
});

test('resposta histórica conserva o evento da versão e não cria aviso vigente nem chama push', async () => {
  const previewId = 'a'.repeat(64), workspaceId = 'demo-rectification', uid = 'demo-employee';
  const event = { workspaceId, recipientUid: uid, notificationKind: 'hr_reply', notificationStatus: 'pending',
    subjectKeys: [`main.users:${uid}`], previewId };
  const ref = { path: 'dp_payrollConversationMessages/demo-reply',
    async get() { return { exists: true, get: (key: keyof typeof event) => event[key] }; },
  } as unknown as FirebaseFirestore.DocumentReference;
  const previous = { workspaceId, uid, supersededBy: 'b'.repeat(64) };
  const hrDb = { collection(name: string) {
    assert.equal(name, 'dp_payrollPersonPreviews');
    return { doc(id: string) {
      assert.equal(id, previewId);
      return { get: async () => ({ get: (key: keyof typeof previous) => previous[key] }) };
    } };
  } } as unknown as Firestore;
  const mainDb = { collection() { assert.fail('Criou aviso na base principal'); } } as unknown as Firestore;
  const result = await deliverPayrollNotice(ref, workspaceId, uid, 'hr_reply', { hrDb, mainDb,
    push: async () => assert.fail('Enviou push de aviso histórico') });
  assert.equal(result.historical, true);
  assert.equal(event.notificationStatus, 'pending');
});
