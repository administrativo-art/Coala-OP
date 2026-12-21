// Only the probe may read this side channel. Never attach raw results to the public error.
type Sample = { server: string };
type SourceResult = 'usable' | 'invalid' | 'timeout' | 'transport' | 'unknown';
type ClockFailure = {
  quorumFailure: 'no_usable_samples' | 'insufficient_samples' | 'ambiguous_quorum';
  source1: SourceResult;
  source2: SourceResult;
  source3: SourceResult;
  source4: SourceResult;
};

const failures = new WeakMap<object, ClockFailure>();

function classify(result: PromiseSettledResult<Sample>, usable: ReadonlySet<Sample>): SourceResult {
  if (result.status === 'fulfilled') return usable.has(result.value) ? 'usable' : 'invalid';
  const error: unknown = result.reason;
  if (!(error instanceof Error)) return 'unknown';
  switch (error.message) {
    case 'NTP_TIMEOUT': return 'timeout';
    case 'NTP_TIMESTAMP_MISSING':
    case 'NTP_PACKET_TOO_SHORT':
    case 'NTP_RESPONSE_UNTRUSTED':
    case 'NTP_ORIGIN_MISMATCH':
    case 'NTP_DELAY_UNTRUSTED':
    case 'NTP_REMOTE_MISMATCH': return 'invalid';
  }
  return 'code' in error && typeof error.code === 'string'
    && /^(E[A-Z]+|ERR_SOCKET_[A-Z_]+)$/.test(error.code) ? 'transport' : 'unknown';
}

export function rememberClockFailure(error: object, results: readonly PromiseSettledResult<Sample>[],
  usable: readonly Sample[], required: number): void {
  try {
    if (results.length !== 4) return;
    const accepted = new Set(usable);
    const [source1, source2, source3, source4] = results.map(result => classify(result, accepted));
    failures.set(error, {
      quorumFailure: !usable.length ? 'no_usable_samples'
        : usable.length < required ? 'insufficient_samples' : 'ambiguous_quorum',
      source1, source2, source3, source4,
    });
  } catch {
    // Diagnostics must never replace the original clock error.
  }
}

export function clockFailureForProbe(error: unknown) {
  return typeof error === 'object' && error !== null ? failures.get(error) : undefined;
}
