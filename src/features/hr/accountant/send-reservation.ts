// Maior que o tempo limite da rota: uma queda no meio do envio não trava o processo para sempre.
const SEND_RESERVATION_MS = 10 * 60 * 1000;

export function accountantSendInProgress(workflow: unknown, now: number) {
  const sending = workflow && typeof workflow === 'object' ? (workflow as { emailSending?: { at?: unknown } | null }).emailSending : null;
  const at = typeof sending?.at === 'string' ? Date.parse(sending.at) : Number.NaN;
  return Number.isFinite(at) && now - at < SEND_RESERVATION_MS;
}

// O cliente do provedor tem timeout de 15 segundos. Reserve também uma margem para preparar a chamada.
export function accountantSendHasTime(at: string, now: number) {
  const start = Date.parse(at);
  return Number.isFinite(start) && now >= start && now + 30_000 < start + SEND_RESERVATION_MS;
}
