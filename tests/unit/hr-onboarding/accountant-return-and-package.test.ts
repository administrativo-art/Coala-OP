import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

import { planAccountantDocumentReturn } from '../../../src/features/hr/accountant/document-return';
import { AccountantPackageFileError, buildAccountantPackagePdf } from '../../../src/features/hr/accountant/package-pdf.server';
import { accountantPackageSources } from '../../../src/features/hr/accountant/package-sources';
import { accountantReadOnlyRows } from '../../../src/features/hr/accountant/read-only-rows';
import { missingAccountantGenerationFields, parseReviewedFormData, resolveAccountantFormText } from '../../../src/features/hr/accountant/reviewed-form-data';
import { accountantSendInProgress } from '../../../src/features/hr/accountant/send-reservation';
import { accountantReturnPending, missingAccountantPrerequisites } from '../../../src/features/hr/accountant/workflow';
import { accountantSentVersionOutdated } from '../../../src/features/hr/accountant/sent-version';

const now = '2026-12-30T12:00:00.000Z';
const document = (id: string, status = 'approved') => ({ id, label: id, status, required: true, order: 1, filePath: `x/${id}`, fileUrl: `https://example.test/${id}` });
const process = (extra: Record<string, unknown> = {}) => ({
  employmentRelationshipType: 'clt', status: 'accountant_pending', currentStage: 'accountant', publicFormSubmittedAt: now,
  publicFormAnswers: {}, documents: [document('identity_document'), document('address_proof')],
  accountantWorkflow: { latestFormId: 'f1', status: 'form_validated', formData: { jobFunction: 'Atendente' }, documentSelection: { documentId: 'f1' } },
  ...extra,
});
const input = { documentId: 'address_proof', reason: 'Documento vencido', personNote: '', now };

test('devolver volta para a conferência, reprova o documento e mantém os dados do formulário', () => {
  const result = planAccountantDocumentReturn(process() as never, input);
  assert.ok(result.ok);
  assert.equal(result.stage.currentStage, 'document_review');
  assert.equal(result.documents.find(item => item.id === 'address_proof')?.status, 'rejected');
  assert.equal(result.documents.find(item => item.id === 'identity_document')?.status, 'approved');
  assert.deepEqual(result.accountantWorkflow.formData, { jobFunction: 'Atendente' });
  assert.equal(result.accountantWorkflow.latestFormRequiresRegeneration, true);
  assert.equal(result.accountantWorkflow.documentSelection, null);
});

test('não devolve depois do envio, mesmo que o status tenha voltado ao corrigir o formulário', () => {
  for (const sent of [{ accountantTokenHash: 'h' }, { accountantWorkflow: { status: 'form_generated', email: { sentAt: now } } }]) {
    const result = planAccountantDocumentReturn(process(sent) as never, input);
    assert.ok(!result.ok);
    assert.equal(result.status, 409);
  }
});

test('recusa motivo livre, etapa errada e documento que não se devolve', () => {
  assert.equal(planAccountantDocumentReturn(process() as never, { ...input, reason: 'porque sim' }).ok, false);
  assert.equal(planAccountantDocumentReturn(process({ currentStage: 'document_review' }) as never, input).ok, false);
  assert.equal(planAccountantDocumentReturn(process() as never, { ...input, documentId: 'aso_admission' }).ok, false);
  assert.equal(planAccountantDocumentReturn(process() as never, { ...input, documentId: 'inexistente' }).ok, false);
});

test('o pacote segue a ordem formulário, ASO, documentos', () => {
  const sources = accountantPackageSources({ formStoragePath: 'form.pdf', aso: { storagePath: 'aso.jpg', mimeType: 'image/jpeg' }, documents: [{ label: 'Identidade', filePath: 'id.png' }] });
  assert.deepEqual(sources.map(source => source.storagePath), ['form.pdf', 'aso.jpg', 'id.png']);
});

test('junta PDF e foto; arquivo ilegível interrompe com o nome do documento', async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage(); pdf.addPage();
  const photo = await sharp({ create: { width: 40, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const merged = await buildAccountantPackagePdf([
    { label: 'Formulário', bytes: await pdf.save(), mimeType: 'application/pdf' },
    { label: 'Foto', bytes: photo, mimeType: 'image/png' },
  ]);
  assert.equal((await PDFDocument.load(merged)).getPageCount(), 3);
  await assert.rejects(
    buildAccountantPackagePdf([{ label: 'Comprovante', bytes: Buffer.from('nada'), mimeType: 'image/heic' }]),
    (error: unknown) => error instanceof AccountantPackageFileError && error.label === 'Comprovante',
  );
});

test('versão corrigida depois do envio fica marcada até ser reenviada', () => {
  const email = { sentAt: now, communicationId: 'accountant_admission_p1_f1' };
  assert.equal(accountantSentVersionOutdated({ latestFormId: 'f1', email }), false);
  assert.equal(accountantSentVersionOutdated({ latestFormId: 'f1', latestFormRequiresRegeneration: true, email }), true);
  assert.equal(accountantSentVersionOutdated({ latestFormId: 'f2', email }), true);
  assert.equal(accountantSentVersionOutdated({ latestFormId: 'f2' }), false);
});

test('cada documento de filho mostra os dados do próprio filho', () => {
  const process = { publicFormAnswers: { children: [{ name: 'Primeira', birthDate: '2020-01-02' }, { name: 'Segundo', birthDate: '2023-11-30' }] } };
  assert.deepEqual(accountantReadOnlyRows({ id: 'child_1_birth_certificate', kind: 'auto' }, process), [['Nome do filho', 'Primeira'], ['Data de nascimento', '02/01/2020']]);
  assert.deepEqual(accountantReadOnlyRows({ id: 'child_2_vaccination', kind: 'auto' }, process), [['Nome do filho', 'Segundo'], ['Data de nascimento', '30/11/2023']]);
  assert.deepEqual(accountantReadOnlyRows({ id: 'child_3_vaccination', kind: 'auto' }, process), []);
});

test('opcional devolvido segura o processo até ser aprovado; opcional só reprovado não segura', () => {
  const optional = (extra: Record<string, unknown>) => [{ ...document('driver_license', 'rejected'), required: false, ...extra }];
  const check = (documents: unknown) => missingAccountantPrerequisites({ documents: documents as never, asoApproved: true });
  assert.deepEqual(check(optional({})), []);
  assert.equal(check(optional({ accountantReturnedAt: now })).length, 1);
  assert.deepEqual(check(optional({ accountantReturnedAt: now, status: 'approved' })), []);
  assert.equal(accountantReturnPending(optional({ accountantReturnedAt: now }) as never), true);

  const result = planAccountantDocumentReturn(process() as never, input);
  assert.ok(result.ok);
  assert.equal(result.documents.find(item => item.id === 'address_proof')?.accountantReturnedAt, now);
});

test('não devolve enquanto o pacote está sendo enviado; reserva antiga não trava', () => {
  const sending = (at: string) => process({ accountantWorkflow: { status: 'form_validated', latestFormId: 'f1', emailSending: { at } } });
  const during = planAccountantDocumentReturn(sending('2026-12-30T11:59:00.000Z') as never, input);
  assert.ok(!during.ok);
  assert.equal(during.status, 409);
  assert.ok(planAccountantDocumentReturn(sending('2026-12-30T11:00:00.000Z') as never, input).ok);
  assert.equal(accountantSendInProgress({ emailSending: null }, Date.parse(now)), false);
});

test('cópia das respostas é liberada na devolução; o que o RH escreveu diferente fica', () => {
  const result = planAccountantDocumentReturn(process({
    publicFormAnswers: { fullName: 'Pessoa Sintética', cpf: '00000000000', maritalStatus: 'Solteiro(a)', educationLevel: 'Médio completo' },
    accountantWorkflow: { latestFormId: 'f1', formData: {
      employeeName: 'Pessoa Sintética', employeeCpf: '000.000.000-00', maritalStatus: 'Casado(a)', educationLevel: 'Médio completo', jobFunction: 'Atendente',
    } },
  }) as never, input);
  assert.ok(result.ok);
  assert.deepEqual(result.accountantWorkflow.formData, {
    employeeName: null, employeeCpf: null, maritalStatus: 'Casado(a)', educationLevel: null, jobFunction: 'Atendente',
  });
});

test('cada dado é salvo sozinho, mesmo que outro ainda falte ou esteja inválido', () => {
  assert.deepEqual(parseReviewedFormData({ maritalStatus: 'Solteiro(a)' }), { error: null, data: { maritalStatus: 'Solteiro(a)' } });
  assert.deepEqual(parseReviewedFormData({ employerCnpj: '11.222.333/0001-81' }), { error: null, data: { employerCnpj: '11222333000181' } });
  assert.ok(parseReviewedFormData({ employerCnpj: '123' }).error);
  assert.ok(parseReviewedFormData({ maritalStatus: 'Não informado' }).error);
  assert.ok(parseReviewedFormData({ employeeName: ' ' }).error);
  assert.ok(parseReviewedFormData({}).error);
});
test('P5: dados da etapa e valores legados têm a mesma validação para gerar', () => {
  const form = resolveAccountantFormText({
    employerUnitName: 'Empresa sintética', employerCnpj: '11.222.333/0001-80',
    candidateName: 'Pessoa sintética', publicFormAnswers: { educationLevel: 'Não informada' },
    jobRoleName: 'Atendimento', probationV2: { schedule: { firstPeriod: { days: 30 } } },
    documents: [{ status: 'approved', extractedFields: { maritalStatus: 'Solteiro(a)' } }],
  }, { role: { workSchedule: 'Escala sintética' } });
  const generation = { form, admissionDate: '2027-01-04', salaryReady: true };
  assert.deepEqual(missingAccountantGenerationFields(generation), ['CNPJ da empresa', 'CPF da candidata', 'Escolaridade']);
  assert.deepEqual(missingAccountantGenerationFields({ ...generation, hiddenCpfReady: true }), ['CNPJ da empresa', 'Escolaridade']);
  assert.deepEqual(missingAccountantGenerationFields({
    ...generation, hiddenCpfReady: true,
    form: { ...form, employerCnpj: '11.222.333/0001-81', educationLevel: 'Ensino médio' },
  }), []);
  const redactedForm = { ...form, maritalStatus: '' };
  assert.deepEqual(missingAccountantGenerationFields({
    ...generation, form: redactedForm, documentMaritalStatusReady: true,
  }), missingAccountantGenerationFields(generation));
});
