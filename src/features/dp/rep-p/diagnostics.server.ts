import 'server-only';

import { performance } from 'node:perf_hooks';

import { isAppError } from '@/lib/observability/app-error';

import { clockFailureForProbe } from './clock-failure';

type ProbeCheck = 'probe_fresh_clock_read' | 'probe_firestore_read' | 'probe_clock_validation';
type MarkingStage = 'request' | 'marking';
type MarkingFailureReason = 'authentication_required' | 'not_authorized' | 'invalid_input'
  | 'official_time_unavailable' | 'business_rejection' | 'external_failure' | 'unexpected_failure';

type Result =
  | { operation: ProbeCheck; outcome: 'ok'; reason: 'completed' }
  | { operation: ProbeCheck; outcome: 'unavailable'; reason: 'read_failed' | 'attestation_rejected' }
  | { operation: 'marking_post'; stage: 'marking'; outcome: 'recorded' | 'replayed'; reason: 'completed' }
  | { operation: 'marking_post'; stage: MarkingStage; outcome: 'failed'; reason: MarkingFailureReason };

type ReadOperation = Exclude<ProbeCheck, 'probe_clock_validation'>;
const observed = new Set<ReadOperation>();

function startDiagnostic(read?: ReadOperation): (result: Result, error?: unknown) => void {
  try {
    const start = performance.now();
    const minuteUtc = new Date().toISOString().slice(0, 16) + ':00Z';
    const firstRead = !!read && !observed.has(read);
    if (read) observed.add(read);
    const age = read ? Math.round(process.uptime() * 1000) : 0;
    const loop = read ? performance.eventLoopUtilization() : undefined;
    return (result: Result, error?: unknown) => {
      try {
        const durationMs = Math.max(0, Math.round(performance.now() - start));
        const timing = loop && (firstRead || durationMs >= 1000 || result.outcome === 'unavailable')
          ? { firstRead, processAgeMs: age, loopActiveMs: Math.max(0, Math.round(performance.eventLoopUtilization(loop).active)) }
          : undefined;
        const detail = read === 'probe_fresh_clock_read' && result.outcome === 'unavailable'
          ? clockFailureForProbe(error) : undefined;
        console.info(JSON.stringify({
          event: 'rep_p_diagnostic',
          ...result,
          minuteUtc,
          durationMs,
          ...timing,
          ...detail,
        }));
      } catch {
        // A coleta de diagnóstico não participa do resultado da operação.
      }
    };
  } catch {
    return () => {};
  }
}

export function observeRepPProbeRead<T>(
  operation: ReadOperation,
  read: () => Promise<T>,
): Promise<T> {
  const finish = startDiagnostic(operation);
  const failed = (error: unknown) => finish({ operation, outcome: 'unavailable', reason: 'read_failed' }, error);
  try {
    const pending = read();
    // O diagnóstico acompanha cada promessa sem mudar o que Promise.all espera.
    void pending.then(() => finish({ operation, outcome: 'ok', reason: 'completed' }), failed);
    return pending;
  } catch (error) {
    failed(error);
    throw error;
  }
}

export function observeRepPProbeClockValidation(validate: () => void): void {
  const finish = startDiagnostic();
  const operation = 'probe_clock_validation';
  try {
    validate();
  } catch (error) {
    finish({ operation, outcome: 'unavailable', reason: 'attestation_rejected' });
    throw error;
  }
  finish({ operation, outcome: 'ok', reason: 'completed' });
}

function markingFailureReason(error: unknown): MarkingFailureReason {
  try {
    if (isAppError(error)) {
      if (error.code === 'REP_P_TIME_UNAVAILABLE' || error.code === 'REP_P_TIME_PROVIDER_UNCONFIGURED') {
        return 'official_time_unavailable';
      }
      switch (error.kind) {
        case 'AUTHENTICATION': return 'authentication_required';
        case 'AUTHORIZATION':
        case 'SECURITY_INCIDENT': return 'not_authorized';
        case 'VALIDATION': return 'invalid_input';
        case 'EXPECTED_BUSINESS':
        case 'NOT_FOUND':
        case 'CONFLICT': return 'business_rejection';
        case 'TRANSIENT_EXTERNAL':
        case 'PERMANENT_EXTERNAL': return 'external_failure';
      }
    }
  } catch {
    // Uma falha ao classificar não substitui a exceção original.
  }
  return 'unexpected_failure';
}

export function startRepPMarkingDiagnostic() {
  const finish = startDiagnostic();
  const operation = 'marking_post';
  return {
    succeeded(status: 'recorded' | 'replayed') {
      finish({ operation, stage: 'marking', outcome: status === 'recorded' ? 'recorded' : 'replayed', reason: 'completed' });
    },
    failed(stage: MarkingStage, error: unknown) {
      finish({ operation, stage, outcome: 'failed', reason: markingFailureReason(error) });
    },
  };
}
