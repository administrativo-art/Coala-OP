'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { operationalUnitsOnDate } from '@/lib/operational-unit-periods';
import { isValidCpf, normalizeCpf } from '@/lib/hr/employee-document-match';
import { repPDateInZone } from '@/features/dp/rep-p/time-zones';
import {
  DIARIST_DIRECTORY_URL, coverageEndsNextDay, diaristCoverageUrl, diaristDateLabel, diaristErrorMessage,
  diaristTimestampLabel, diaristTimeZone, diaristPageUrl, useDiaristMutation,
} from '@/features/dp/diarists/client';
import { FIRST_COVERAGE_POSITION, nextCoveragePosition, type CoveragePosition } from '@/features/dp/diarists/coverage-pagination';
import type {
  DiaristCandidate, DiaristCandidateResult, DiaristCandidatesResult, DiaristCoverage, DiaristCoverageDetailResult,
  DiaristCoverageMutation, DiaristCoverageMutationResult, DiaristCpfLookupResult,
} from '@/features/dp/diarists/types';
import type { DPShiftDefinition, DPUnit, User } from '@/types';
import { DiaristProfileForm } from './diarist-profile-form';

export type DiaristCoverageTarget = { scheduleId: string; unit: DPUnit; date: string; coverageId?: string };

type EditorProps = {
  target: DiaristCoverageTarget;
  days: { date: string; closed: boolean }[];
  shifts: DPShiftDefinition[];
  people: User[];
  canManageDirectory: boolean;
  onClose: () => void;
  onSaved: (message: string, coverages: DiaristCoverage[]) => void;
};

function nameSearchKey(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

function mergeCandidates(existing: DiaristCandidate[], incoming: DiaristCandidate[]) {
  return [...new Map([...existing, ...incoming].map(person => [person.id, person])).values()];
}

function CoverageForm({ target, days, shifts, people, canManageDirectory, onClose, onSaved, current }: EditorProps & { current?: DiaristCoverage }) {
  const api = useAuthenticatedApi();
  const url = diaristCoverageUrl(target.scheduleId);
  const mutate = useDiaristMutation(api, url);
  const [candidates, setCandidates] = useState<DiaristCandidate[]>([]);
  const [resolvedCandidates, setResolvedCandidates] = useState<DiaristCandidate[]>([]);
  const [candidateError, setCandidateError] = useState('');
  const [candidateLoading, setCandidateLoading] = useState(true);
  const [candidateAttempt, setCandidateAttempt] = useState({ position: FIRST_COVERAGE_POSITION });
  const [nextCandidatePage, setNextCandidatePage] = useState<CoveragePosition | null>(null);
  const [quickCreate, setQuickCreate] = useState(false);
  const [nameQuery, setNameQuery] = useState('');
  const [cpfQuery, setCpfQuery] = useState('');
  const [cpfSearch, setCpfSearch] = useState<{ cpf: string } | null>(null);
  const [cpfResult, setCpfResult] = useState<{ id: string | null } | null>(null);
  const [cpfError, setCpfError] = useState('');
  const [diaristId, setDiaristId] = useState(current?.diaristId ?? '');
  const [shiftId, setShiftId] = useState(current?.shiftDefinitionId ?? '');
  const [dates, setDates] = useState([current?.date ?? target.date]);
  const [reason, setReason] = useState(current?.reason ?? '');
  const [replacedUserId, setReplacedUserId] = useState(current?.replacedUserId ?? '');
  const [review, setReview] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [openedAt] = useState(() => new Date());

  useEffect(() => {
    const request = new AbortController();
    const position = candidateAttempt.position;
    const nextUrl = diaristPageUrl(`${url}?candidates=1`, position.cursor);
    void api<DiaristCandidatesResult>(nextUrl, { signal: request.signal }).then(result => {
      if (request.signal.aborted) return;
      const next = nextCoveragePosition(position, result.nextCursor);
      setCandidates(existing => mergeCandidates(existing, result.candidates));
      setNextCandidatePage(next);
    }).catch(cause => {
      if (!request.signal.aborted) setCandidateError(diaristErrorMessage(cause, 'Não foi possível buscar diaristas.'));
    }).finally(() => { if (!request.signal.aborted) setCandidateLoading(false); });
    return () => request.abort();
  }, [api, url, candidateAttempt]);

  const currentCandidateId = current?.diaristId;
  useEffect(() => {
    if (!currentCandidateId) return;
    const request = new AbortController();
    void api<DiaristCandidateResult>(`${url}?candidateId=${encodeURIComponent(currentCandidateId)}`, { signal: request.signal })
      .then(({ candidate }) => {
        if (candidate && !request.signal.aborted) setResolvedCandidates(existing => mergeCandidates(existing, [candidate]));
      }).catch(cause => {
        if (!request.signal.aborted) setError(diaristErrorMessage(cause, 'Não foi possível carregar a diarista atual.'));
      });
    return () => request.abort();
  }, [api, currentCandidateId, url]);

  useEffect(() => {
    if (!canManageDirectory || !cpfSearch) return;
    const request = new AbortController();
    const { cpf } = cpfSearch;
    async function resolveExactCandidate() {
      const { id } = await api<DiaristCpfLookupResult>(DIARIST_DIRECTORY_URL, {
        method: 'POST', json: { action: 'lookup_cpf', cpf }, signal: request.signal,
      });
      request.signal.throwIfAborted();
      if (!id) return null;
      const result = await api<DiaristCandidateResult>(`${url}?candidateId=${encodeURIComponent(id)}`, { signal: request.signal });
      return result.candidate;
    }
    void resolveExactCandidate().then(candidate => {
      if (request.signal.aborted) return;
      if (candidate) setResolvedCandidates(existing => mergeCandidates(existing, [candidate]));
      setCpfResult({ id: candidate?.id ?? null });
    }).catch(cause => {
      if (!request.signal.aborted) setCpfError(diaristErrorMessage(cause, 'Não foi possível buscar pelo CPF.'));
    });
    return () => request.abort();
  }, [api, canManageDirectory, cpfSearch, url]);

  function loadCandidates(position: CoveragePosition) {
    setCandidateError('');
    setCandidateLoading(true);
    setCandidateAttempt({ position });
  }

  const timeZone = diaristTimeZone(target.unit.timeZone);
  const today = repPDateInZone(timeZone, openedAt);
  const unitTime = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(openedAt);
  const shift = shifts.find(item => item.id === shiftId);
  const availableDates = days.filter(item => !item.closed && item.date >= today
    && (item.date !== today || !shift || shift.startTime > unitTime));
  const eligiblePeople = people.filter(person => dates.every(date => operationalUnitsOnDate(person, date).includes(target.unit.id)));
  const options = mergeCandidates(candidates, resolvedCandidates);
  const selectedDiarist = options.find(person => person.id === diaristId);
  const selectedReplacement = eligiblePeople.find(person => person.id === replacedUserId);
  const unavailable = ({ availability }: DiaristCandidate) => availability !== null && dates.some(date => {
    const endsOnNextDate = shift && coverageEndsNextDay(shift) && shift.endTime !== '00:00';
    const lastDate = endsOnNextDate ? new Date(`${date}T24:00:00Z`).toISOString().slice(0, 10) : date;
    return availability.from <= lastDate && availability.to >= date;
  });
  const matching = options.filter(person => cpfSearch ? cpfResult?.id === person.id : nameSearchKey(person.fullName).includes(nameSearchKey(nameQuery)));
  const canReview = Boolean(shift && dates.length && selectedDiarist && !unavailable(selectedDiarist)
    && dates.every(date => availableDates.some(day => day.date === date))
    && reason.trim().length >= 3 && (!replacedUserId || selectedReplacement));

  function toggleDate(date: string) {
    setDates(existing => current ? [date] : (existing.includes(date) ? existing.filter(item => item !== date) : [...existing, date].sort()));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canReview || saving) return;
    if (!review) { setError(''); setReview(true); return; }
    setError('');
    setSaving(true);
    const input = { diaristId, shiftDefinitionId: shiftId, reason: reason.trim(), replacedUserId: replacedUserId || null };
    const mutation: Omit<Extract<DiaristCoverageMutation, { action: 'update' }>, 'requestId'>
      | Omit<Extract<DiaristCoverageMutation, { action: 'create' }>, 'requestId'> = current
      ? { ...input, action: 'update', date: dates[0], coverageId: current.id, expectedVersion: current.version }
      : { ...input, action: 'create', dates };
    try {
      const result = await mutate<DiaristCoverageMutationResult>(mutation);
      onSaved(current ? 'Cobertura atualizada.' : result.coverages.length === 1
        ? 'Cobertura lançada.' : `${result.coverages.length} coberturas lançadas.`, result.coverages);
    } catch (cause) {
      setError(diaristErrorMessage(cause, 'Não foi possível salvar a cobertura.'));
    } finally {
      setSaving(false);
    }
  }

  if (quickCreate && canManageDirectory) return <>
    <DialogHeader><DialogTitle>Cadastro rápido de diarista</DialogTitle><DialogDescription>O cadastro fica disponível para futuras coberturas.</DialogDescription></DialogHeader>
    <DiaristProfileForm onSaved={(id, profile) => {
      const { fullName, availability } = profile;
      setResolvedCandidates(existing => mergeCandidates(existing, [{
        id, fullName: fullName.trim().replace(/\s+/g, ' '), availability: availability ? { from: availability.from, to: availability.to } : null,
      }]));
      setDiaristId(id);
      setCpfSearch(null);
      setNameQuery(fullName);
      setQuickCreate(false);
    }} onCancel={() => setQuickCreate(false)} />
  </>;

  return <>
    <DialogHeader>
      <DialogTitle>{review ? 'Prévia da cobertura' : current ? 'Editar ou substituir diarista' : 'Cobertura por diarista'}</DialogTitle>
      <DialogDescription>{target.unit.name}</DialogDescription>
    </DialogHeader>
    <form className="space-y-4" onSubmit={save}>
      {review && shift && selectedDiarist ? <>
        <dl className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2">
          <div><dt className="font-medium">Unidade</dt><dd>{target.unit.name}</dd></div>
          <div><dt className="font-medium">Diarista</dt><dd>{selectedDiarist.fullName}</dd></div>
          <div><dt className="font-medium">Turno</dt><dd>{shift.name} · {shift.startTime}–{shift.endTime}{coverageEndsNextDay(shift) ? ' do dia seguinte' : ''}</dd></div>
          {selectedReplacement && <div><dt className="font-medium">Pessoa substituída</dt><dd>{selectedReplacement.username}</dd></div>}
          <div className="sm:col-span-2"><dt className="font-medium">Motivo</dt><dd className="break-words">{reason}</dd></div>
        </dl>
        {selectedReplacement && <p className="text-sm text-muted-foreground">Indicar a pessoa substituída não altera o turno, o ponto ou o registro de falta dela.</p>}
        <section aria-label="Datas da prévia" className="space-y-2">
          <h3 className="text-sm font-semibold">Datas da cobertura</h3>
          <ul className="flex flex-wrap gap-2">{dates.map(date => <li className="rounded-md border px-2 py-1 text-sm" key={date}>{diaristDateLabel(date)}</li>)}</ul>
        </section>
      </> : <>
        <div className="space-y-2">
          <Label htmlFor="coverage-diarist-name">Buscar diarista por nome</Label>
          <Input id="coverage-diarist-name" value={nameQuery}
            onChange={event => { setNameQuery(event.target.value); setCpfSearch(null); setCpfResult(null); setCpfError(''); }} />
          {canManageDirectory && <details className="rounded-md border p-2 text-sm">
            <summary className="cursor-pointer font-medium">Buscar por CPF</summary>
            <div className="mt-2 space-y-2">
              <Label htmlFor="coverage-diarist-cpf">CPF da diarista</Label>
              <div className="flex flex-wrap gap-2">
                <Input className="min-w-40 flex-1" id="coverage-diarist-cpf" value={cpfQuery} inputMode="numeric" maxLength={14}
                  onChange={event => { setCpfQuery(event.target.value); setCpfSearch(null); setCpfResult(null); setCpfError(''); }} autoComplete="off" />
                <Button type="button" variant="outline" onClick={() => {
                  setCpfResult(null);
                  setCpfError('');
                  if (!isValidCpf(cpfQuery)) { setCpfError('Informe um CPF válido.'); return; }
                  setCpfSearch({ cpf: normalizeCpf(cpfQuery) });
                }}>Buscar CPF</Button>
              </div>
              {cpfError && <p role="alert" className="text-destructive">{cpfError}</p>}
              {cpfSearch && !cpfResult && !cpfError && <p role="status">Buscando CPF…</p>}
            </div>
          </details>}
          {!cpfSearch && candidateLoading && <p role="status" className="text-sm text-muted-foreground">Carregando diaristas…</p>}
          {!cpfSearch && candidateError && <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">{candidateError}</p>
            <Button type="button" variant="outline" onClick={() => loadCandidates(candidateAttempt.position)}>Tentar novamente</Button>
          </div>}
          {matching.length === 0 && (cpfSearch ? cpfResult : !candidateLoading && !candidateError) && (
            <p role="status" className="text-sm text-muted-foreground">
              {!cpfSearch && nextCandidatePage ? 'Nenhuma correspondência nas páginas carregadas.' : 'Nenhuma diarista ativa encontrada.'}
            </p>
          )}
          {!cpfSearch && !candidateLoading && !candidateError && nextCandidatePage && <div className="space-y-2">
            <p className="text-sm text-muted-foreground">A busca por nome considera as páginas carregadas.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => loadCandidates(nextCandidatePage)}>Carregar mais diaristas</Button>
          </div>}
          {matching.length > 0 && <fieldset className="max-h-36 space-y-1 overflow-y-auto rounded-md border px-2 pb-2">
            <legend className="px-1 text-sm font-medium">Diaristas encontradas</legend>
            {matching.map(person => {
              const blocked = unavailable(person);
              return <label key={person.id} className="flex min-h-9 items-center gap-2 rounded px-2 text-sm hover:bg-muted">
                <input type="radio" name="diarist" value={person.id} checked={diaristId === person.id} onChange={() => setDiaristId(person.id)} disabled={blocked} />
                <span>{person.fullName}{blocked && ' · Indisponível nas datas selecionadas'}</span>
              </label>;
            })}
          </fieldset>}
          {selectedDiarist && <p className="text-sm font-medium">Selecionada · {selectedDiarist.fullName}</p>}
          {canManageDirectory && <Button type="button" variant="outline" size="sm" onClick={() => setQuickCreate(true)}>Cadastrar diarista</Button>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="coverage-diarist-shift">Turno do catálogo</Label>
          <Select value={shiftId} onValueChange={setShiftId}>
            <SelectTrigger id="coverage-diarist-shift"><SelectValue placeholder="Selecione um turno" /></SelectTrigger>
            <SelectContent>{shifts.map(item => <SelectItem key={item.id} value={item.id}>{item.name} · {item.startTime}–{item.endTime}{coverageEndsNextDay(item) ? ' do dia seguinte' : ''}</SelectItem>)}</SelectContent>
          </Select>
          {shifts.length === 0 && <p className="text-sm text-muted-foreground">A unidade ainda não tem turnos ativos no catálogo.</p>}
        </div>
        <fieldset className="space-y-2 rounded-md border p-2">
          <legend className="px-1 text-sm font-medium">{current ? 'Data da cobertura' : 'Datas da cobertura'}</legend>
          {availableDates.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma data disponível para este turno.</p>
            : <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
              {availableDates.map(day => <label key={day.date} className="flex min-h-9 items-center gap-2 px-1 text-sm">
                <input type={current ? 'radio' : 'checkbox'} name={current ? 'coverage-date' : undefined} checked={dates.includes(day.date)} onChange={() => toggleDate(day.date)} />
                {diaristDateLabel(day.date)}
              </label>)}
            </div>}
          {dates.some(date => !availableDates.some(day => day.date === date)) && <p className="text-sm text-muted-foreground">
            Há datas selecionadas indisponíveis para este turno.
            {current ? ' Selecione uma data disponível.' : <Button type="button" variant="link" onClick={() => setDates(items => items.filter(date => availableDates.some(day => day.date === date)))}>Remover datas indisponíveis</Button>}
          </p>}
        </fieldset>
        <div className="space-y-2">
          <Label htmlFor="coverage-diarist-replaced">Pessoa substituída (opcional)</Label>
          <Select value={selectedReplacement?.id ?? '__none__'} onValueChange={value => setReplacedUserId(value === '__none__' ? '' : value)}>
            <SelectTrigger id="coverage-diarist-replaced"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__none__">Sem pessoa substituída</SelectItem>
              {eligiblePeople.map(person => <SelectItem key={person.id} value={person.id}>{person.username}</SelectItem>)}
            </SelectContent>
          </Select>
          {replacedUserId && !selectedReplacement && <p className="text-sm text-muted-foreground">A pessoa selecionada não está vinculada à unidade em todas as datas. <Button type="button" variant="link" onClick={() => setReplacedUserId('')}>Remover pessoa substituída</Button></p>}
        </div>
        <div className="space-y-2">
          <Label htmlFor="coverage-diarist-reason">Motivo da cobertura</Label>
          <Textarea id="coverage-diarist-reason" required minLength={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </div>
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={review ? () => { setReview(false); setError(''); } : onClose}>{review || current ? 'Voltar' : 'Fechar'}</Button>
        <Button type="submit" disabled={!canReview || saving}>{saving ? 'Salvando…' : review ? 'Confirmar cobertura' : 'Revisar cobertura'}</Button>
      </DialogFooter>
    </form>
  </>;
}

function CoverageDetails({ canPublish, ...props }: EditorProps & { canPublish: boolean }) {
  const { target, onSaved } = props;
  const api = useAuthenticatedApi();
  const url = diaristCoverageUrl(target.scheduleId);
  const mutate = useDiaristMutation(api, url);
  const [details, setDetails] = useState<DiaristCoverageDetailResult | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<'details' | 'edit' | 'cancel'>('details');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target.coverageId) return;
    const request = new AbortController();
    void api<DiaristCoverageDetailResult>(`${url}?coverageId=${encodeURIComponent(target.coverageId)}`, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setDetails(result); })
      .catch(cause => { if (!request.signal.aborted) setError(diaristErrorMessage(cause, 'Não foi possível consultar a cobertura.')); });
    return () => request.abort();
  }, [api, attempt, target.coverageId, url]);

  const coverage = details?.coverage;
  const canChange = canPublish && coverage?.mutable;

  async function cancel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canChange || !coverage || reason.trim().length < 3 || saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await mutate<DiaristCoverageMutationResult>({ action: 'cancel', coverageId: coverage.id, expectedVersion: coverage.version, reason: reason.trim() });
      onSaved('Cobertura cancelada.', result.coverages);
    } catch (cause) {
      setError(diaristErrorMessage(cause, 'Não foi possível cancelar a cobertura.'));
    } finally {
      setSaving(false);
    }
  }

  if (mode === 'edit' && coverage) return <CoverageForm {...props} current={coverage} onClose={() => setMode('details')} />;

  return <>
    <DialogHeader>
      <DialogTitle>{mode === 'cancel' ? 'Cancelar cobertura' : 'Cobertura por diarista'}</DialogTitle>
      <DialogDescription>{coverage ? `${coverage.unitName} · ${diaristDateLabel(coverage.date)}` : target.unit.name}</DialogDescription>
    </DialogHeader>
    {!coverage && !error && <p role="status" className="text-sm text-muted-foreground">Carregando cobertura…</p>}
    {!coverage && error && <div className="space-y-2">
      <p role="alert" className="text-sm text-destructive">{error}</p>
      <Button variant="outline" onClick={() => { setError(''); setAttempt(current => current + 1); }}>Tentar novamente</Button>
    </div>}
    {coverage && mode === 'cancel' && <form className="space-y-4" onSubmit={cancel}>
      <p className="text-sm">{coverage.diaristName} · {coverage.shiftName} · {coverage.startTime}–{coverage.endTime}{coverageEndsNextDay(coverage) ? ' do dia seguinte' : ''}</p>
      <div className="space-y-2">
        <Label htmlFor="coverage-cancel-reason">Motivo do cancelamento</Label>
        <Textarea id="coverage-cancel-reason" value={reason} required minLength={3} maxLength={500} disabled={saving} onChange={event => setReason(event.target.value)} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={saving} onClick={() => { setError(''); setMode('details'); }}>Voltar</Button>
        <Button type="submit" variant="destructive" disabled={saving || reason.trim().length < 3}>{saving ? 'Cancelando…' : 'Confirmar cancelamento'}</Button>
      </DialogFooter>
    </form>}
    {coverage && details && mode === 'details' && <>
      <dl className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">Diarista</dt><dd>{coverage.diaristName}</dd></div>
        <div><dt className="font-medium">Turno</dt><dd>{coverage.shiftName} · {coverage.startTime}–{coverage.endTime}{coverageEndsNextDay(coverage) ? ' do dia seguinte' : ''}</dd></div>
        <div><dt className="font-medium">Situação</dt><dd>{coverage.status === 'cancelled' ? 'Cancelada' : coverage.mutable ? 'Agendada' : 'Iniciada ou encerrada'}</dd></div>
        {coverage.replacedUserName && <div><dt className="font-medium">Pessoa substituída</dt><dd>{coverage.replacedUserName}</dd></div>}
        <div className="sm:col-span-2"><dt className="font-medium">Motivo da cobertura</dt><dd className="break-words">{coverage.reason}</dd></div>
      </dl>
      <section aria-label="Histórico da cobertura" className="space-y-2">
        <h3 className="font-semibold">Histórico da cobertura</h3>
        {details.history.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma alteração registrada.</p> : <ul className="max-h-56 divide-y overflow-y-auto">
          {details.history.map(entry => <li key={entry.id} className="space-y-0.5 py-2 text-sm">
            <p className="font-medium">{{ create: 'Cobertura lançada', update: 'Cobertura alterada', cancel: 'Cobertura cancelada' }[entry.action]}</p>
            <p className="text-muted-foreground"><time dateTime={entry.at}>{diaristTimestampLabel(entry.at)}</time></p>
            {entry.previous && entry.action === 'update' && <p>Antes · {entry.previous.diaristName} · {diaristDateLabel(entry.previous.date)} · {entry.previous.shiftName}</p>}
            <p>{entry.current.diaristName} · {diaristDateLabel(entry.current.date)} · {entry.current.shiftName}</p>
            <p className="break-words">{entry.reason}</p>
          </li>)}
        </ul>}
      </section>
      {canChange && <DialogFooter>
        <Button variant="outline" onClick={() => setMode('edit')}>Editar ou substituir</Button>
        <Button variant="destructive" onClick={() => setMode('cancel')}>Cancelar cobertura</Button>
      </DialogFooter>}
    </>}
  </>;
}

export function DiaristCoverageDialog(props: EditorProps & { canPublish: boolean }) {
  return <Dialog open onOpenChange={open => { if (!open) props.onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      {props.target.coverageId ? <CoverageDetails {...props} /> : <CoverageForm {...props} />}
    </DialogContent>
  </Dialog>;
}
