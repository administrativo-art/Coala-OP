import assert from 'node:assert/strict';
import { test } from 'node:test';

import { planAccountantPersonCorrection, releaseCopiedAnswers } from '../../../src/features/hr/accountant/person-data';
import { keepTypedFields } from '../../../src/features/hr/accountant/typed-draft';

const answers = { fullName: 'Pessoa Sintética', cpf: '11144477735', maritalStatus: 'Solteiro(a)' };
const process = (extra: Record<string, unknown> = {}) => ({
  currentStage: 'accountant', publicFormRevision: 2, candidateName: 'Pessoa Sintética',
  publicFormAnswers: { ...answers }, accountantWorkflow: { formData: {} }, ...extra,
});
const plan = (value: ReturnType<typeof planAccountantPersonCorrection>) => {
  assert.ok(value.ok, value.ok ? '' : value.error);
  return value;
};
const refused = (value: ReturnType<typeof planAccountantPersonCorrection>, status: 400 | 409) => {
  assert.ok(!value.ok, 'deveria recusar');
  assert.equal(value.status, status);
};

test('corrigir o nome muda a resposta, o nome do processo e não guarda cópia no formulário', () => {
  const result = plan(planAccountantPersonCorrection(process(), { employeeName: 'Pessoa Corrigida' }));
  assert.deepEqual(result.changedFields, ['employeeName']);
  assert.deepEqual(result.cadastroFields, ['fullName']);
  assert.deepEqual(result.formData, { employeeName: null });
  assert.deepEqual(result.update, {
    publicFormAnswers: { fullName: 'Pessoa Corrigida' }, publicFormRevision: 3, candidateName: 'Pessoa Corrigida',
  });
});

test('CPF vai para o cadastro só com dígitos; estado civil não mexe no nome', () => {
  assert.deepEqual(plan(planAccountantPersonCorrection(process(), { employeeCpf: '529.982.247-25' })).update.publicFormAnswers, { cpf: '52998224725' });
  const marital = plan(planAccountantPersonCorrection(process(), { maritalStatus: 'Casado(a)' }));
  assert.deepEqual(marital.update.publicFormAnswers, { maritalStatus: 'Casado(a)' });
  assert.equal('candidateName' in marital.update, false);
});

test('função, escolaridade e valores iguais não mexem no cadastro', () => {
  const result = plan(planAccountantPersonCorrection(process(), {
    jobFunction: 'Atendente', educationLevel: 'Médio completo', employeeCpf: '111.444.777-35', employeeName: 'Pessoa Sintética',
  }));
  assert.deepEqual(result.changedFields, []);
  assert.deepEqual(result.update, {});
});

test('valor que só o formulário tinha passa a ser o do cadastro', () => {
  const old = process({ accountantWorkflow: { formData: { employeeName: 'Nome Antigo do Formulário' } } });
  const back = plan(planAccountantPersonCorrection(old, { employeeName: 'Pessoa Sintética' }));
  assert.deepEqual(back.changedFields, ['employeeName']);
  assert.deepEqual(back.cadastroFields, []);
  assert.deepEqual(back.formData, { employeeName: null });
  const keep = plan(planAccountantPersonCorrection(old, { employeeName: 'Nome Antigo do Formulário' }));
  assert.deepEqual(keep.cadastroFields, ['fullName']);
});

test('corrigir só maiúsculas e minúsculas é correção, e a grafia do RH não é descartada', () => {
  const result = plan(planAccountantPersonCorrection(process(), { employeeName: 'PESSOA Sintética' }));
  assert.deepEqual(result.update.publicFormAnswers, { fullName: 'PESSOA Sintética' });
  assert.deepEqual(releaseCopiedAnswers({ employeeName: 'PESSOA Sintética' }, answers), { employeeName: 'PESSOA Sintética' });
});

test('CPF inválido, nome longo e estado civil fora da lista são recusados', () => {
  refused(planAccountantPersonCorrection(process(), { employeeCpf: '111.111.111-11' }), 400);
  refused(planAccountantPersonCorrection(process(), { employeeName: 'a'.repeat(121) }), 400);
  refused(planAccountantPersonCorrection(process(), { maritalStatus: 'casado' }), 400);
});

test('não altera o cadastro fora da etapa, com ficha aprovada, com conta criada ou com correção aberta', () => {
  const change = { employeeName: 'Pessoa Corrigida' };
  refused(planAccountantPersonCorrection(process({ currentStage: 'document_review' }), change), 409);
  refused(planAccountantPersonCorrection(process({ status: 'cancelled' }), change), 409);
  refused(planAccountantPersonCorrection(process({ status: 'completed' }), change), 409);
  refused(planAccountantPersonCorrection(process({ accountantWorkflow: { registryDocument: { status: 'approved' } } }), change), 409);
  refused(planAccountantPersonCorrection(process({ collaboratorUserId: 'user-1' }), change), 409);
  refused(planAccountantPersonCorrection(process({ personProvisioning: { uid: 'user-1' } }), change), 409);
  refused(planAccountantPersonCorrection(process({ identityCorrection: { status: 'authorized' } }), change), 409);
  refused(planAccountantPersonCorrection(process({ fieldCorrections: [{ id: 'fullName', status: 'requested' }] }), change), 409);
});

test('com o envio ao contador em andamento nada é gravado; reserva vencida não trava', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const sending = (at: string) => process({ accountantWorkflow: { formData: {}, emailSending: { at } } });
  refused(planAccountantPersonCorrection(sending('2026-12-31T11:59:00Z'), { employeeName: 'Pessoa Corrigida' }, now), 409);
  refused(planAccountantPersonCorrection(sending('2026-12-31T11:59:00Z'), { jobFunction: 'Atendente' }, now), 409);
  assert.ok(planAccountantPersonCorrection(sending('2026-12-31T11:00:00Z'), { employeeName: 'Pessoa Corrigida' }, now).ok);
});

test('com correção de nome/CPF liberada à pessoa, o estado civil também espera', () => {
  refused(planAccountantPersonCorrection(process({ identityCorrection: { status: 'authorized' } }), { maritalStatus: 'Casado(a)' }), 409);
});

test('recarga com campo aberto mantém o digitado e atualiza o que outra pessoa corrigiu', () => {
  assert.deepEqual(
    keepTypedFields(
      { jobFunction: 'Atendente digitado', employeeName: 'Nome Antigo' },
      { jobFunction: 'Atendente', employeeName: 'Nome Antigo' },
      { jobFunction: 'Atendente', employeeName: 'Nome Corrigido por Outra Pessoa' },
    ),
    { jobFunction: 'Atendente digitado', employeeName: 'Nome Corrigido por Outra Pessoa' },
  );
});

test('guia do ASO ainda não enviada é refeita; ASO aprovado não muda', () => {
  const guide = plan(planAccountantPersonCorrection(process({ asoWorkflow: { latestGuideId: 'guia-1' } }), { employeeName: 'Pessoa Corrigida' }));
  assert.deepEqual(guide.update.asoWorkflow, { latestGuideRequiresRegeneration: true });
  const approved = process({ asoWorkflow: { latestGuideId: 'guia-1', asoDocument: { status: 'approved' } } });
  assert.equal('asoWorkflow' in plan(planAccountantPersonCorrection(approved, { employeeName: 'Pessoa Corrigida' })).update, false);
});

test('sem formulário da pessoa, a correção fica só no documento', () => {
  const result = plan(planAccountantPersonCorrection(process({ publicFormAnswers: undefined }), { employeeName: 'Pessoa Corrigida' }));
  assert.deepEqual(result.formData, { employeeName: 'Pessoa Corrigida' });
  assert.deepEqual(result.update, {});
});

test('cópias das respostas são soltas; o que o RH escreveu diferente fica', () => {
  assert.deepEqual(
    releaseCopiedAnswers({ employeeName: ' Pessoa Sintética ', employeeCpf: '111.444.777-35', maritalStatus: 'Casado(a)', jobFunction: 'Atendente' }, answers),
    { employeeName: null, employeeCpf: null, maritalStatus: 'Casado(a)', jobFunction: 'Atendente' },
  );
});
