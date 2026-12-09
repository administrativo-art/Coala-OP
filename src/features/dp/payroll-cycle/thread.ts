const RFC_MESSAGE_ID = /^<[^<>\s@]+@[^<>\s@]+>$/;

/** Keep the verified initial outbound message in every correction, with room for In-Reply-To. */
export function payrollCorrectionReferences(root: unknown, references: unknown, inReplyTo: string): string[] {
  if (typeof root !== 'string' || !RFC_MESSAGE_ID.test(root) || !RFC_MESSAGE_ID.test(inReplyTo))
    throw new Error('Identificador RFC da conversa contábil indisponível.');
  const chain = Array.isArray(references) ? references.filter((id): id is string =>
    typeof id === 'string' && RFC_MESSAGE_ID.test(id) && id !== root && id !== inReplyTo) : [];
  return [root, ...[...new Set(chain)].slice(-18)];
}
