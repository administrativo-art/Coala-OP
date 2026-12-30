/** Número e série da CTPS informados no formulário público (substituem o anexo). */
// Campo livre: o padrão de emissão pode mudar. Só se exige que haja letra ou número.
export const CTPS_MAX_LENGTH = 30;

function sanitizeCtpsField(value: unknown) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, CTPS_MAX_LENGTH) : '';
  return /[\p{L}\p{N}]/u.test(text) ? text : '';
}

export const sanitizeCtpsNumber = sanitizeCtpsField;
export const sanitizeCtpsSeries = sanitizeCtpsField;

export function onboardingCtpsRequired(employmentRelationshipType: unknown) {
  return employmentRelationshipType !== 'pj' && employmentRelationshipType !== 'internship';
}

export function onboardingCtpsMissing(process: { employmentRelationshipType?: unknown; publicFormAnswers?: unknown; ctpsMissing?: unknown }) {
  // Para o RH sem acesso a dados sensíveis, o servidor já respondeu antes de ocultar os números.
  if (typeof process.ctpsMissing === 'boolean') return process.ctpsMissing;
  if (!onboardingCtpsRequired(process.employmentRelationshipType)) return false;
  const answers = process.publicFormAnswers && typeof process.publicFormAnswers === 'object'
    ? process.publicFormAnswers as Record<string, unknown>
    : {};
  return !sanitizeCtpsNumber(answers.ctpsNumber) || !sanitizeCtpsSeries(answers.ctpsSeries);
}

/** O que a leitura automática achou no anexo antigo da CTPS, para a pessoa conferir. Nunca é gravado sozinho. */
export function onboardingCtpsSuggestion(process: { documents?: unknown }) {
  const documents = Array.isArray(process.documents) ? process.documents as Array<{ id?: unknown; extractedFields?: Record<string, unknown> | null }> : [];
  const fields = documents.find(document => document?.id === 'ctps')?.extractedFields ?? {};
  return { number: sanitizeCtpsNumber(fields.ctpsNumber), series: sanitizeCtpsSeries(fields.ctpsSeries) };
}

/**
 * Formulário já enviado sem número e série: o processo não segue para o contador.
 * Quem já passou da conferência entregou a CTPS em anexo e não tem como receber o pedido: não trava.
 */
export function onboardingCtpsBlocksAdvance(process: { publicFormSubmittedAt?: unknown; employmentRelationshipType?: unknown; publicFormAnswers?: unknown; currentStage?: unknown }) {
  const stillInReview = !process.currentStage || process.currentStage === 'documents' || process.currentStage === 'document_review';
  return stillInReview && Boolean(process.publicFormSubmittedAt) && onboardingCtpsMissing(process);
}
