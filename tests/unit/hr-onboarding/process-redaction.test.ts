import assert from 'node:assert/strict';
import test from 'node:test';

import { DOCUMENT_ANALYSIS_UNAVAILABLE } from '@/lib/hr/employee-document-options';
import { redactOnboardingProcess } from '@/features/hr/onboarding/process-redaction.server';
import { defaultGuestPermissions, type PermissionSet } from '@/types';

function accessWith(configure?: (permissions: PermissionSet) => void) {
  const permissions = structuredClone(defaultGuestPermissions) as PermissionSet;
  configure?.(permissions);
  return { permissions, isDefaultAdmin: false } as Parameters<typeof redactOnboardingProcess>[1];
}

test('a leitura pontual aplica a mesma proteção de documentos e dados sensíveis da listagem', () => {
  const result = redactOnboardingProcess({
    id: 'onboarding-1',
    publicToken: 'token-secreto',
    monthlySalary: 1787.3,
    accountantWorkflow: { formData: { monthlySalary: 1787.3 } },
    publicFormAnswers: { cpf: '12345678900', fullName: 'Pessoa Teste' },
    documents: [{
      id: 'identity',
      fileUrl: 'https://storage/document',
      filePath: 'hr/onboarding/synthetic-token/identity.pdf',
      hashSha256: 'hash',
      extractedFields: { cpf: '12345678900' },
      fieldConfidences: { cpf: 0.99 },
      aiAnalysis: { model: 'gpt-5.6-terra' },
    }],
  }, accessWith());

  assert.equal(result.monthlySalaryConfigured, true);
  assert.equal('monthlySalary' in result, false);
  assert.equal('accountantWorkflow' in result, false);
  assert.equal('publicToken' in result, false);
  assert.equal((result.publicFormAnswers as Record<string, unknown>).cpf, undefined);
  assert.equal((result.documents as Array<Record<string, unknown>>)[0].fileUrl, undefined);
  assert.equal((result.documents as Array<Record<string, unknown>>)[0].filePath, undefined);
  assert.equal((result.documents as Array<Record<string, unknown>>)[0].extractedFields, undefined);
  assert.equal((result.documents as Array<Record<string, unknown>>)[0].aiAnalysis, undefined);
});

test('mantém o arquivo quando o perfil possui visualização documental', () => {
  const result = redactOnboardingProcess({
    documents: [{ id: 'identity', fileUrl: 'https://storage/document' }],
  }, accessWith(permissions => {
    permissions.hr.formalization.documents.view = true;
  }));

  assert.equal((result.documents as Array<Record<string, unknown>>)[0].fileUrl, 'https://storage/document');
});

test('P5: quem pode editar recebe as pendências e quem pode gerar precisa do acesso a dados sensíveis', () => {
  const process = {
    currentStage: 'document_review', publicFormSubmittedAt: '2027-01-01',
    publicFormAnswers: { cpf: '12345678909' },
    accountantWorkflow: { formData: { maritalStatus: 'Casado(a)' } },
    documents: [{ id: 'identity', required: true, status: 'approved', extractedFields: { maritalStatus: 'Casado(a)' } }],
    asoWorkflow: { asoDocument: { status: 'approved' } },
  };
  const viewer = redactOnboardingProcess(process, accessWith(p => { p.hr.formalization.accountant.view = true; }));
  assert.equal(viewer.accountantEmployeeCpfReady, undefined);
  assert.equal(viewer.accountantGenerationBlockers, undefined);
  assert.equal(viewer.accountantHiddenMaritalStatusReady, undefined);
  const manager = redactOnboardingProcess(process, accessWith(p => { p.hr.formalization.accountant.manage = true; }));
  assert.equal(manager.accountantEmployeeCpfReady, true);
  assert.equal(manager.accountantHiddenMaritalStatusReady, true);
  assert.deepEqual(manager.accountantGenerationBlockers, [
    'permissão para consultar dados sensíveis do formulário', 'arquivo auditável dos documentos aprovados', 'número e série da Carteira de Trabalho',
  ]);
  assert.doesNotMatch(JSON.stringify(manager), /12345678909|Casado/);
  const managerWithSensitiveAccess = redactOnboardingProcess(process, accessWith(p => {
    p.hr.formalization.accountant.manage = true;
    p.hr.formalization.sensitiveData.view = true;
  }));
  assert.equal(managerWithSensitiveAccess.accountantEmployeeCpfReady, undefined);
  assert.deepEqual(managerWithSensitiveAccess.accountantGenerationBlockers, [
    'arquivo auditável dos documentos aprovados', 'número e série da Carteira de Trabalho',
  ]);
});

test('P5: trocar ou retirar o documento não torna visível uma cópia legada do estado civil', () => {
  const manager = accessWith(p => { p.hr.formalization.accountant.manage = true; });
  for (const documents of [
    [{ id: 'novo', status: 'approved', extractedFields: { maritalStatus: 'Solteiro(a)' } }],
    [],
  ]) {
    const safe = redactOnboardingProcess({
      publicFormAnswers: { maritalStatus: 'Divorciado(a)' },
      accountantWorkflow: { formData: { maritalStatus: 'Casado(a)' } },
      documents,
    }, manager);
    assert.doesNotMatch(JSON.stringify(safe), /Casado|Solteiro/);
    assert.match(JSON.stringify(safe), /Divorciado/);
    assert.equal(safe.accountantHiddenMaritalStatusReady, true);
    assert.ok((safe.accountantGenerationBlockers as string[]).includes('conferência do estado civil por um perfil com acesso aos documentos'));
  }
});

test('remove detalhes e percentuais de falhas antigas mesmo para quem pode revisar documentos', () => {
  const result = redactOnboardingProcess({
    documents: [{
      id: 'ctps', status: 'rejected',
      aiAnalysis: { provider: 'local_fallback', status: 'fallback', documentTypeConfidence: 0.35,
        issues: ['Mensagem interna do provedor'], warnings: ['UNKNOWN_DOCUMENT'] },
    }],
  }, accessWith(permissions => {
    permissions.hr.formalization.documents.view = true;
  }));

  const [document] = result.documents as Array<{ status: string; aiAnalysis: { issues: string[]; warnings: string[]; documentTypeConfidence: number | null } }>;
  assert.equal(document.status, 'rejected');
  assert.deepEqual(document.aiAnalysis.issues, [DOCUMENT_ANALYSIS_UNAVAILABLE]);
  assert.deepEqual(document.aiAnalysis.warnings, []);
  assert.equal(document.aiAnalysis.documentTypeConfidence, null);
});
