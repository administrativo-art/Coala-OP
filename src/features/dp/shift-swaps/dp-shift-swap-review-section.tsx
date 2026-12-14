'use client';

import { useCallback, useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { ListShell } from '@/components/cadastros/cadastros-ui';
import { LiftRow } from '@/components/patterns/lift-row';
import { PanelSection, SidePanel } from '@/components/patterns/side-panel';
import { Button } from '@/components/ui/button';
import { StatusPill } from '@/components/ui/status-pill';
import { Textarea } from '@/components/ui/textarea';
import { formatRequestDate, formatRequestDateTime } from '@/features/hr/requests/request-ui';
import { fetchDpShiftSwaps, updateShiftSwapRequest } from './client';
import type { ShiftSwapRequest } from './types';

export function DpShiftSwapReviewSection({ firebaseUser, onCountChange }: {
  firebaseUser: FirebaseUser | null;
  onCountChange?: (count: number | null) => void;
}) {
  const [requests, setRequests] = useState<ShiftSwapRequest[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<ShiftSwapRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [decision, setDecision] = useState<'approve_dp' | 'reject_dp' | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async (cursor?: string) => {
    if (!firebaseUser) return;
    setLoading(true); setError(null);
    try {
      const result = await fetchDpShiftSwaps(firebaseUser, { cursor, limit: 25 });
      setRequests((current) => cursor ? [...current, ...result.requests] : result.requests);
      setNextCursor(result.nextCursor);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar as trocas para aprovação.');
    } finally { setLoading(false); }
  }, [firebaseUser]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { onCountChange?.(loading ? null : requests.length); }, [loading, onCountChange, requests.length]);

  async function submit() {
    if (!firebaseUser || !selected || !decision || busy || (decision === 'reject_dp' && reason.trim().length < 5)) return;
    setBusy(true); setError(null);
    try {
      const input = decision === 'reject_dp'
        ? { action: 'reject_dp' as const, expectedVersion: selected.version, operationId: crypto.randomUUID(), reason: reason.trim() }
        : { action: 'approve_dp' as const, expectedVersion: selected.version, operationId: crypto.randomUUID() };
      await updateShiftSwapRequest(firebaseUser, selected.id, input);
      setSelected(null); setDecision(null); setReason('');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível registrar a decisão.');
    } finally { setBusy(false); }
  }

  return <section className="space-y-3">
    <div><p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-ink-faint">Ponto</p>
      <h2 className="text-lg font-extrabold text-ds-ink">Trocas aguardando aprovação do DP</h2>
      <p className="text-xs text-ds-ink-muted">O colega aceitou a proposta. Os turnos só mudam quando o responsável por Ponto aprova.</p>
    </div>
    {error ? <p role="alert" className="text-xs font-bold text-ds-danger">{error}</p> : null}
    <ListShell minWidth={580}>
      {requests.map((request) => <LiftRow key={request.id} table selected={selected?.id === request.id}
        onClick={() => { setSelected(request); setDecision(null); setReason(''); }} className="flex items-center justify-between gap-4">
        <span className="min-w-0"><span className="block truncate text-sm font-extrabold text-ds-ink">{request.requesterName} ⇄ {request.targetName}</span>
          <span className="block text-xs text-ds-ink-muted">{formatRequestDate(request.offeredShift.date)} · {request.offeredShift.unitName} · {request.offeredShift.startTime}–{request.offeredShift.endTime}</span></span>
        <StatusPill variant="warn">Aguardando DP</StatusPill>
      </LiftRow>)}
      {!requests.length ? <p className="p-6 text-center text-sm text-ds-ink-muted">{loading ? 'Carregando trocas…' : nextCursor ? 'Nenhuma troca nesta página para suas unidades. Carregue a próxima página.' : 'Nenhuma troca aguardando sua aprovação.'}</p> : null}
    </ListShell>
    {nextCursor ? <Button variant="ds-secondary" size="sm" loading={loading} onClick={() => void load(nextCursor)}>Carregar próxima página</Button> : null}
    {error && !requests.length ? <Button variant="ds-secondary" size="sm" onClick={() => void load()}>Tentar novamente</Button> : null}

    <SidePanel open={Boolean(selected)} onOpenChange={(open) => { if (!open && !busy) setSelected(null); }} kicker="Solicitações · Ponto" title="Aprovar troca de turno"
      subtitle={selected ? `${selected.requesterName} ⇄ ${selected.targetName}` : undefined}>
      {selected ? <>
        <PanelSection title="Proposta aceita pelo colega">
          <p className="text-xs text-ds-ink-muted">A escala ainda não mudou. Confira as duas pessoas e os turnos antes de decidir.</p>
          <p className="text-xs font-semibold text-ds-ink">Oferecido: {formatRequestDate(selected.offeredShift.date)} · {selected.offeredShift.startTime}–{selected.offeredShift.endTime} · {selected.offeredShift.occupantName}</p>
          <p className="text-xs font-semibold text-ds-ink">Solicitado: {formatRequestDate(selected.requestedShift.date)} · {selected.requestedShift.startTime}–{selected.requestedShift.endTime} · {selected.requestedShift.occupantName}</p>
          {selected.reason ? <p className="text-xs text-ds-ink-muted">Motivo: {selected.reason}</p> : null}
        </PanelSection>
        <PanelSection title="Histórico">
          <ol className="space-y-2">{selected.events.map((event, index) => <li key={`${event.action}:${index}`} className="rounded-ds-md border border-ds-border p-3 text-xs text-ds-ink-muted"><strong className="text-ds-ink">{event.actorName} · {formatRequestDateTime(event.at)}</strong><br />{event.declaration}</li>)}</ol>
        </PanelSection>
        {selected.viewerActions?.approveDp || selected.viewerActions?.rejectDp ? <PanelSection title="Decisão do DP">
          {!decision ? <div className="flex flex-wrap gap-2">
            {selected.viewerActions.approveDp ? <Button variant="primary-modal" onClick={() => setDecision('approve_dp')}>Aprovar troca</Button> : null}
            {selected.viewerActions.rejectDp ? <Button variant="ds-secondary" onClick={() => setDecision('reject_dp')}>Recusar troca</Button> : null}
          </div> : <div className="space-y-3 rounded-ds-md border border-ds-divider p-3">
            <p className="text-xs font-bold text-ds-ink">{decision === 'approve_dp' ? 'Confirmar aprovação e aplicar a troca na escala?' : 'Informe o motivo da recusa (5 a 500 caracteres).'}</p>
            {decision === 'reject_dp' ? <Textarea aria-label="Motivo da recusa pelo DP" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /> : null}
            <div className="flex flex-wrap justify-end gap-2"><Button variant="ds-secondary" disabled={busy} onClick={() => setDecision(null)}>Voltar</Button>
              <Button variant={decision === 'approve_dp' ? 'primary-modal' : 'ds-secondary'} loading={busy} disabled={decision === 'reject_dp' && reason.trim().length < 5} onClick={() => void submit()}>{decision === 'approve_dp' ? 'Confirmar aprovação' : 'Confirmar recusa'}</Button></div>
          </div>}
        </PanelSection> : <p className="text-xs text-ds-ink-muted">Você não está entre os responsáveis elegíveis por Ponto nesta unidade.</p>}
      </> : null}
    </SidePanel>
  </section>;
}
