import { defineSecret, defineString } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const jobSecret = defineSecret('CASH_CLOSURE_JOB_SECRET');
const jobUrl = defineString('CASH_CLOSURE_JOB_URL');
const resendApiKey = defineSecret('RESEND_API_KEY');
const alertZone = 'America/Belem';

async function runCashClosureSync(mode: "daily" | "recover") {
  const response = await fetch(jobUrl.value(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jobSecret.value()}`,
      'Content-Type': 'application/json',
    },
    body: mode === "daily" ? '{}' : JSON.stringify({ mode }),
  });
  if (!response.ok) throw new Error(`Job de fechamento respondeu HTTP ${response.status}.`);
  const result = await response.json() as { failed: number };
  console.log('[cashClosureSync] Concluído.', { mode, pending: result.failed });
}

const options = {
  timeZone: alertZone,
  retryCount: 0,
  timeoutSeconds: 300,
  memory: '512MiB' as const,
  secrets: [jobSecret],
};

export const cashClosureDailySync = onSchedule({
  ...options,
  schedule: '0 6 * * *',
}, async () => runCashClosureSync("daily"));

export const cashClosureSyncRecovery = onSchedule({
  ...options,
  schedule: '0 9,12,18,23 * * *',
}, async () => runCashClosureSync("recover"));


type FinalCheckReply = {
  date: string;
  state: 'healthy' | 'pending' | 'verified' | 'missing' | 'delivery_pending' | 'acknowledged';
  deliveryConfirmed?: boolean;
  checkedAt?: string;
  issues?: Array<{ unit: string; code: string }>;
};

function finalCheckDate(now: Date, mode: 'verify' | 'watch') {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: alertZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  if (clock.format(now) < (mode === 'verify' ? '23:12' : '23:35')) return null;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: alertZone, dateStyle: 'short' }).format(now);
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

async function fetchFinalCheck(mode: 'verify' | 'watch' | 'ack', date: string): Promise<FinalCheckReply> {
  const response = await fetch(jobUrl.value(), {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${jobSecret.value()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!response.ok) throw new Error(`Verificação do caixa respondeu HTTP ${response.status}.`);
  const result = await response.json() as FinalCheckReply;
  const allowed = mode === 'verify' ? ['healthy', 'pending'] : mode === 'watch' ? ['verified', 'missing', 'delivery_pending'] : ['acknowledged'];
  if (result.date !== date || !allowed.includes(result.state) || ((result.state === 'pending' || result.state === 'delivery_pending') && (!result.issues?.length || !Number.isFinite(Date.parse(result.checkedAt ?? ''))))) {
    throw new Error('Resposta da verificação do caixa sem confirmação.');
  }
  return result;
}

const issueLabels: Record<string, string> = {
  DISCOVERY_MISSING: 'descoberta de unidades não comprovada',
  COALA_CATALOG_UNAVAILABLE: 'catálogo do PDV indisponível',
  COALA_NO_ELIGIBLE_UNITS: 'nenhuma unidade elegível encontrada',
  COALA_UNIT_UNCONFIGURED: 'unidade sem vínculo configurado no PDV',
  CLOSURE_PENDING: 'fechamento ainda pendente',
  ATTEMPT_LEASE_EXPIRED: 'última tentativa interrompida após o prazo',
  REGISTER_OPEN: 'PDV ainda indica caixa aberto',
  OFFICIAL_CONFERENCE_MISSING: 'conferência oficial ausente',
  PDV_UNAVAILABLE: 'PDV indisponível',
  SOURCE_INCOMPLETE: 'dados de origem incompletos',
  PERSISTED_IMPORT_INCOMPLETE: 'importação incompleta',
  COALA_APP_BRIDGE_PENDING: 'vínculo de origem ainda não comprovado',
};

async function sendCashClosureNotice(date: string, mode: 'verify' | 'watch', result?: FinalCheckReply) {
  const subject = mode === 'watch' ? 'Coala One • Verificação do caixa sem confirmação'
    : 'Coala One • Fechamento do caixa pendente';
  const checkedAt = result?.checkedAt ? new Intl.DateTimeFormat('pt-BR', {
    timeZone: alertZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(result.checkedAt)) : '';
  const detail = mode === 'watch'
    ? 'O monitor das 23h35 de Belém não conseguiu confirmar a execução do verificador das 23h12.'
    : [`A verificação das ${checkedAt} de Belém encontrou as seguintes pendências após a última recuperação.`,
      ...(result?.issues ?? []).map(issue => `${issue.unit} — ${issueLabels[issue.code] ?? 'pendência na sincronização'}.`)].join('\n');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${resendApiKey.value()}`, 'Content-Type': 'application/json',
      'Idempotency-Key': `coala-cash-closure-${mode}-${date}` },
    body: JSON.stringify({ from: 'Coala One <relatorios@coalashakes.com>', to: ['administrativo@coalashakes.com'], subject,
      text: `Fechamento de ${date}.\n${detail}\nResponsável: Financeiro Coala.\nConsulte https://op.coalashakes.com/dashboard/financial/cash-closures` }),
  });
  if (!response.ok) throw new Error(`Provedor do aviso de caixa respondeu HTTP ${response.status}.`);
}

async function runCashClosureMonitor(mode: 'verify' | 'watch') {
  if (process.env.GCLOUD_PROJECT !== 'smart-converter-752gf' || process.env.FUNCTIONS_EMULATOR === 'true') {
    throw new Error('Envio restrito ao projeto de produção da Coala.');
  }
  const date = finalCheckDate(new Date(), mode);
  if (!date) throw new Error('Fora da janela de verificação do caixa.');
  if (mode === 'verify') {
    const result = await fetchFinalCheck(mode, date);
    if (result.state === 'pending' && !result.deliveryConfirmed) {
      await sendCashClosureNotice(date, 'verify', result);
      await fetchFinalCheck('ack', date);
    }
    return;
  }
  // The independent watchdog can notify even when the verifier or its backend is unavailable.
  const result = await fetchFinalCheck(mode, date).catch(() => null);
  if (result?.state === 'delivery_pending') {
    await sendCashClosureNotice(date, 'verify', result);
    await fetchFinalCheck('ack', date);
  } else if (result?.state !== 'verified') {
    await sendCashClosureNotice(date, mode);
  }
}

const monitorOptions = {
  ...options, secrets: [jobSecret, resendApiKey], ingressSettings: 'ALLOW_INTERNAL_ONLY' as const,
  timeoutSeconds: 90, retryCount: 2, minBackoffSeconds: 120, maxRetrySeconds: 600, maxInstances: 1, concurrency: 1,
};

export const cashClosureFinalCheck = onSchedule({ ...monitorOptions, schedule: '12 23 * * *' },
  async () => runCashClosureMonitor('verify'));
export const cashClosureFinalWatch = onSchedule({ ...monitorOptions, schedule: '35 23 * * *' },
  async () => runCashClosureMonitor('watch'));
