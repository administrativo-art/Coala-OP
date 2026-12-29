export type OnboardingSignatureRead<Workflow> =
  | { processId: string; workflow: Workflow; error: null }
  | { processId: string; workflow: null; error: string };

export async function readOnboardingSignatures<Workflow>(
  processId: string,
  signal: AbortSignal,
  read: (signal: AbortSignal) => Promise<Workflow>,
): Promise<OnboardingSignatureRead<Workflow> | null> {
  if (signal.aborted) return null;
  try {
    const workflow = await read(signal);
    return signal.aborted ? null : { processId, workflow, error: null };
  } catch (error) {
    if (signal.aborted) return null;
    return {
      processId,
      workflow: null,
      error: error instanceof Error ? error.message : 'Falha ao carregar documentos para assinatura.',
    };
  }
}
