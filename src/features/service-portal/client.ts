export class PortalRequestError extends Error {
  constructor(message: string, readonly status: number, readonly requestId?: string, readonly code?: string) {
    super(message);
    this.name = 'PortalRequestError';
  }
}

type PortalRequestOptions = { signal?: AbortSignal; requestId?: string; pdf?: File; responseType?: 'blob' };

export async function portalRequest<T>(path: string, body?: unknown, options: PortalRequestOptions = {}): Promise<T> {
  const post = body !== undefined || options.pdf !== undefined;
  const headers = new Headers();
  if (post) headers.set('Content-Type', options.pdf ? 'application/pdf' : 'application/json');
  if (options.requestId) headers.set('X-Request-Id', options.requestId);
  const response = await fetch(path, {
    method: post ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers,
    body: options.pdf ?? (post ? JSON.stringify(body) : undefined), signal: options.signal,
  });
  if (response.ok && options.responseType === 'blob') return await response.blob() as T;
  const payload = await response.json().catch(() => null);
  const requestId = response.headers.get('x-request-id') ?? payload?.error?.requestId ?? options.requestId;
  if (!response.ok) {
    const message = payload?.error?.message ?? (typeof payload?.error === 'string' ? payload.error : 'Não foi possível concluir. Tente novamente.');
    throw new PortalRequestError(message, response.status, requestId, typeof payload?.error?.code === 'string' ? payload.error.code : undefined);
  }
  if (payload === null) throw new PortalRequestError('O portal recebeu uma resposta incompleta. Tente novamente.', response.status, requestId);
  return payload as T;
}
