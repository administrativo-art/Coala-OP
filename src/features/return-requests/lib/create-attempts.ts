type Attempt = { key: string; inFlight: number; succeeded: boolean; failed: boolean };

/** Keeps retries of one logical submission on the same key, even when requests overlap. */
export function createReturnRequestAttemptTracker(newKey: () => string = () => crypto.randomUUID()) {
  const byUser = new Map<string, Map<string, Attempt>>();
  const forUser = (userId: string) => {
    let attempts = byUser.get(userId);
    if (!attempts) {
      attempts = new Map();
      byUser.set(userId, attempts);
    }
    return attempts;
  };
  return {
    start(userId: string, payload: string) {
      const attempts = forUser(userId);
      let attempt = attempts.get(payload);
      if (!attempt) {
        attempt = { key: newKey(), inFlight: 0, succeeded: false, failed: false };
        attempts.set(payload, attempt);
      }
      if (attempt.inFlight === 0) attempt.failed = false;
      attempt.inFlight += 1;
      return attempt.key;
    },
    finish(userId: string, payload: string, key: string, succeeded: boolean) {
      const attempts = byUser.get(userId);
      const attempt = attempts?.get(payload);
      if (!attempt || attempt.key !== key) return;
      attempt.inFlight = Math.max(0, attempt.inFlight - 1);
      attempt.succeeded ||= succeeded;
      attempt.failed ||= !succeeded;
      if (attempt.inFlight === 0 && attempt.succeeded && !attempt.failed) {
        attempts?.delete(payload);
        if (attempts?.size === 0) byUser.delete(userId);
      }
    },
  };
}
