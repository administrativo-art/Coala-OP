import { AppError } from '@/lib/observability/app-error';

/** Preserve the one-value-per-key contract before Object.fromEntries can discard duplicates. */
export function uniqueQueryParams(params: URLSearchParams): Record<string, string> {
  const entries = [...params.entries()];
  if (entries.length !== new Set(entries.map(([key]) => key)).size) {
    throw new AppError({ code: 'DUPLICATE_QUERY_PARAMETER', kind: 'VALIDATION',
      safeMessage: 'Parâmetro de consulta repetido. Envie cada chave uma única vez.' });
  }
  return Object.fromEntries(entries);
}
