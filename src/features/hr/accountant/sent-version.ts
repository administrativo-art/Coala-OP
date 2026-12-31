/**
 * O contador já recebeu um formulário que não é mais o atual. O registro do envio carrega o ID da
 * versão enviada; corrigir um dado marca a versão como desatualizada antes mesmo de gerar a nova.
 */
export function accountantSentVersionOutdated(workflow: {
  latestFormId?: string | null;
  latestFormRequiresRegeneration?: boolean | null;
  email?: { sentAt?: string | null; communicationId?: string | null } | null;
} | null | undefined) {
  if (!workflow?.email?.sentAt) return false;
  if (workflow.latestFormRequiresRegeneration === true) return true;
  const sent = workflow.email.communicationId;
  return Boolean(sent && workflow.latestFormId && !sent.endsWith(`_${workflow.latestFormId}`));
}
