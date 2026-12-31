import type { OnboardingDocument } from '@/types';

export type AccountantPackageSource = { label: string; storagePath: string; mimeType: string };

function text(value: unknown, max = 1500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** Ordem única do pacote do contador, usada no e-mail e no PDF montado. */
export function accountantPackageSources(input: {
  formStoragePath: unknown;
  aso: { storagePath?: unknown; mimeType?: unknown };
  documents: Pick<OnboardingDocument, 'label' | 'filePath'>[];
}): AccountantPackageSource[] {
  return [
    { label: 'Formulário de admissão para a contabilidade', storagePath: text(input.formStoragePath), mimeType: 'application/pdf' },
    { label: 'ASO admissional finalizado', storagePath: text(input.aso.storagePath), mimeType: text(input.aso.mimeType, 100) || 'application/pdf' },
    ...input.documents.map(document => ({ label: document.label, storagePath: text(document.filePath), mimeType: '' })),
  ];
}
