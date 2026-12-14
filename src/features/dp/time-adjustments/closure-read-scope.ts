/** Identidade da leitura de uma competência fechada, incluindo a regional canônica. */
export function closureReadScopeKey(competence: string, organizationKey: string | null, version: number | null): string | null {
  return version && Number.isInteger(version) ? JSON.stringify([competence, organizationKey, version]) : null;
}

export type ScopedClosureRead<T> = { scopeKey: string; value: T | null; error: string | null; loading: boolean };

/** O render não consome um resultado da regional anterior, mesmo antes da limpeza pelo effect. */
export function currentClosureRead<T>(read: ScopedClosureRead<T> | null, scopeKey: string | null): ScopedClosureRead<T> | null {
  return scopeKey && read?.scopeKey === scopeKey ? read : null;
}
