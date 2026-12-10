type Timer = ReturnType<typeof setInterval>;

/** The timer belongs to the screen session, not to the currently displayed slide. */
export function startPlayerHeartbeat<T>(read: () => T, send: (state: T) => Promise<unknown>, intervalMs: number) {
  let stopped = false;
  let inFlight = false;
  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    void Promise.resolve().then(() => send(read())).catch(() => undefined).finally(() => { inFlight = false; });
  };
  tick();
  const timer: Timer = setInterval(tick, intervalMs);
  return () => { stopped = true; clearInterval(timer); };
}

export function shouldRecoverPlayer(realtimeConnected: boolean, lastSyncAt: number, now: number, watchdogMs: number) {
  return !realtimeConnected && now - lastSyncAt > watchdogMs;
}

export function hasNewPlayerPublication(current: string | undefined, next: unknown) {
  return typeof next === "string" && !!next && next !== current;
}
