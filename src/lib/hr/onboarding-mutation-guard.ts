/**
 * Ações que decidem sobre o que estava na tela e só podem gravar sobre a mesma versão do processo.
 * `create_collaborator` fica de fora: criar a conta grava no próprio processo antes da transação.
 */
const SAME_VERSION_ACTIONS = new Set([
  "document_status",
  "document_status_bulk",
  "confirm_document_field",
  "correct_document_field",
  "allow_document_resubmission",
  "return_accountant_document",
  "update_expected_admission_date",
  "allow_identity_correction",
  "extend_public_link",
  "resend_public_link",
  "mark_field_correction",
  "clear_field_correction",
  "advance_stage",
  "complete",
]);

export function onboardingActionRequiresSameVersion(action: string) {
  return SAME_VERSION_ACTIONS.has(action);
}
