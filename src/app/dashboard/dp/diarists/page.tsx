'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { PageContainer } from '@/components/layout/page-container';
import { PageHeader } from '@/components/layout/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DiaristProfileForm } from '@/components/dp/diarist-profile-form';
import { useAuth } from '@/hooks/use-auth';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import {
  DIARIST_DIRECTORY_URL, coverageEndsNextDay, diaristDateLabel, diaristErrorMessage, diaristTimestampLabel,
  mayManageDiaristDirectory, useDiaristMutation,
} from '@/features/dp/diarists/client';
import { readNextDiaristDirectoryPage, type DiaristDirectoryPosition } from '@/features/dp/diarists/directory-pagination';
import type {
  Diarist, DiaristDetailResult, DiaristDirectoryMutation, DiaristDirectoryMutationResult,
  DiaristDirectoryEntry, DiaristDirectoryResult, DiaristInactivationPreview, DiaristStatus, DiaristProfileInput,
} from '@/features/dp/diarists/types';

const statusLabel: Record<DiaristStatus, string> = { active: 'Ativa', unavailable: 'Indisponível', inactive: 'Inativa' };
const historyLabel = { create: 'Cadastro criado', update: 'Cadastro atualizado', inactivate: 'Cadastro inativado', reactivate: 'Cadastro reativado' };
const fieldLabel: Record<keyof DiaristProfileInput, string> = {
  fullName: 'nome', cpf: 'CPF', phone: 'telefone', pixKey: 'chave Pix', defaultAmount: 'valor padrão', availability: 'indisponibilidade',
};

type Filter = DiaristStatus | 'all';

function DirectoryList({ filter, onOpen }: { filter: Filter; onOpen: (id: string) => void }) {
  const api = useAuthenticatedApi();
  const [rows, setRows] = useState<DiaristDirectoryEntry[]>([]);
  const [page, setPage] = useState<DiaristDirectoryPosition>(() => ({ cursor: null, visitedCursors: new Set() }));
  const [next, setNext] = useState<DiaristDirectoryPosition>(page);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const request = new AbortController();
    void readNextDiaristDirectoryPage(page, request.signal, (cursor, signal) => {
      const query = new URLSearchParams({ status: filter });
      if (cursor !== null) query.set('cursor', cursor);
      return api<DiaristDirectoryResult>(`${DIARIST_DIRECTORY_URL}?${query}`, { signal });
    }).then(result => {
      if (request.signal.aborted) return;
      setRows(current => page.cursor ? [...new Map([...current, ...result.diarists].map(row => [row.id, row])).values()] : result.diarists);
      setNext(result.next);
    }).catch(cause => {
      if (!request.signal.aborted) setError(diaristErrorMessage(cause, 'Não foi possível carregar as diaristas.'));
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [api, filter, page]);

  function loadPage(position: DiaristDirectoryPosition) {
    setLoading(true);
    setError('');
    setPage({ ...position });
  }

  return (
    <section aria-label="Lista de diaristas" aria-busy={loading} className="space-y-3">
      {rows.length > 0 && <ul className="divide-y overflow-hidden rounded-lg border bg-card">
        {rows.map(row => (
          <li key={row.id}>
            <button type="button" className="flex min-h-16 w-full items-center justify-between gap-4 px-4 py-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-ring" onClick={() => onOpen(row.id)}>
              <span className="min-w-0 break-words font-medium">{row.fullName}</span>
              <Badge variant={row.status === 'active' ? 'default' : 'secondary'}>{statusLabel[row.status]}</Badge>
            </button>
          </li>
        ))}
      </ul>}
      {loading && <p role="status" className="text-sm text-muted-foreground">Carregando diaristas…</p>}
      {error && <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">{error}</p>
        <Button variant="outline" onClick={() => loadPage(page)}>Tentar novamente</Button>
      </div>}
      {!loading && !error && rows.length === 0 && <p className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
        {next.cursor ? 'Nenhuma diarista corresponde ao filtro nas páginas carregadas.' : 'Nenhuma diarista encontrada.'}
      </p>}
      {!loading && !error && next.cursor && <Button variant="outline" onClick={() => loadPage(next)}>Carregar mais diaristas</Button>}
    </section>
  );
}

function DirectoryAction({ diarist, action, canCancelCoverages, onSaved, onBack }: {
  diarist: Diarist; action: 'inactivate' | 'reactivate'; canCancelCoverages: boolean;
  onSaved: (message: string) => void; onBack: () => void;
}) {
  const api = useAuthenticatedApi();
  const mutate = useDiaristMutation(api, DIARIST_DIRECTORY_URL);
  const [preview, setPreview] = useState<DiaristInactivationPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(action === 'inactivate');
  const [previewVersion, setPreviewVersion] = useState(0);
  const [previewError, setPreviewError] = useState('');
  const [mode, setMode] = useState<'keep' | 'cancel_all' | 'cancel_selected'>('keep');
  const [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (action !== 'inactivate') return;
    const request = new AbortController();
    const params = new URLSearchParams({ diaristId: diarist.id, preview: 'inactivation' });
    void api<DiaristInactivationPreview>(`${DIARIST_DIRECTORY_URL}?${params}`, { signal: request.signal })
      .then(value => { if (!request.signal.aborted) setPreview(value); })
      .catch(cause => {
        if (!request.signal.aborted) setPreviewError(diaristErrorMessage(cause, 'Não foi possível carregar a prévia.'));
      }).finally(() => { if (!request.signal.aborted) setPreviewLoading(false); });
    return () => request.abort();
  }, [action, api, diarist.id, previewVersion]);

  function refresh() {
    setPreviewLoading(true);
    setPreview(null);
    setPreviewError('');
    setError('');
    setChosen([]);
    setMode('keep');
    setPreviewVersion(value => value + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || reason.trim().length < 3 || (action === 'inactivate' && (!preview || (mode === 'cancel_selected' && !chosen.length)))) return;
    setError('');
    setSaving(true);
    const base = { diaristId: diarist.id, expectedVersion: preview?.version ?? diarist.version, reason: reason.trim() };
    const input: Omit<Extract<DiaristDirectoryMutation, { action: 'inactivate' }>, 'requestId'>
      | Omit<Extract<DiaristDirectoryMutation, { action: 'reactivate' }>, 'requestId'> =
      action === 'inactivate' && preview
        ? { ...base, action, mode, previewToken: preview.previewToken, ...(mode === 'cancel_selected' ? { coverageIds: chosen } : {}) }
        : { ...base, action: 'reactivate' };
    try {
      const result = await mutate<DiaristDirectoryMutationResult>(input);
      const count = result.cancelledCoverageIds.length;
      onSaved(action === 'reactivate' ? 'Diarista reativada.' : count === 0 ? 'Diarista inativada.' :
        `Diarista inativada. ${count === 1 ? 'Uma cobertura foi cancelada.' : `${count} coberturas foram canceladas.`}`);
    } catch (cause) {
      setError(diaristErrorMessage(cause, 'Não foi possível atualizar a situação da diarista.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      {previewLoading && <p role="status" className="text-sm text-muted-foreground">Carregando coberturas futuras…</p>}
      {previewError && <p role="alert" className="text-sm text-destructive">{previewError}</p>}
      {preview && <>
        <p className="text-sm">{preview.truncated ? 'A agenda tem mais de 200 coberturas futuras. A prévia mostra as primeiras 200.'
          : preview.coverages.length === 0 ? 'Nenhuma cobertura futura.' : `${preview.coverages.length} cobertura(s) futura(s).`}</p>
        {preview.coverages.length > 0 && <>
          {canCancelCoverages && <fieldset disabled={saving} className="space-y-2 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Coberturas futuras</legend>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="future" checked={mode === 'keep'} onChange={() => setMode('keep')} />Manter todas</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="future" checked={mode === 'cancel_all'} onChange={() => setMode('cancel_all')} disabled={preview.truncated} />Cancelar todas</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="future" checked={mode === 'cancel_selected'} onChange={() => setMode('cancel_selected')} />Cancelar selecionadas</label>
          </fieldset>}
          {!canCancelCoverages && <p className="text-sm text-muted-foreground">As coberturas serão mantidas. O cancelamento exige permissão para editar e publicar escalas.</p>}
          <ul aria-label="Prévia das coberturas futuras" className="max-h-52 divide-y overflow-y-auto rounded-md border">
            {preview.coverages.map(coverage => {
              const description = `${diaristDateLabel(coverage.date)} · ${coverage.unitName} · ${coverage.shiftName} (${coverage.startTime}–${coverage.endTime}${coverageEndsNextDay(coverage) ? ' do dia seguinte' : ''})`;
              return <li key={coverage.id} className="px-3 py-2 text-sm">{mode === 'cancel_selected'
                ? <label className="flex items-center gap-2"><input type="checkbox" disabled={saving} checked={chosen.includes(coverage.id)} onChange={(e) => setChosen(current => e.target.checked ? [...current, coverage.id] : current.filter(id => id !== coverage.id))} />{description}</label>
                : description}</li>;
            })}
          </ul>
        </>}
      </>}
      {action === 'inactivate' && !previewLoading && <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={saving}>Atualizar prévia</Button>}
      <div className="space-y-2">
        <Label htmlFor="diarist-status-reason">Motivo</Label>
        <Textarea id="diarist-status-reason" required minLength={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} disabled={saving} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack} disabled={saving}>Voltar</Button>
        <Button type="submit" variant={action === 'inactivate' ? 'destructive' : 'default'}
          disabled={saving || reason.trim().length < 3 || (action === 'inactivate' && (!preview || (mode === 'cancel_selected' && !chosen.length)))}>
          {saving ? 'Salvando…' : action === 'reactivate' ? 'Confirmar reativação' : 'Confirmar inativação'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DirectoryDetail({ id, canCancelCoverages, onSaved }: { id: string; canCancelCoverages: boolean; onSaved: (message: string) => void }) {
  const api = useAuthenticatedApi();
  const [mode, setMode] = useState<'details' | 'edit' | 'inactivate' | 'reactivate'>('details');
  const [detail, setDetail] = useState<DiaristDetailResult | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    const params = new URLSearchParams({ diaristId: id });
    void api<DiaristDetailResult>(`${DIARIST_DIRECTORY_URL}?${params}`, { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setDetail(result); })
      .catch(cause => { if (!request.signal.aborted) setError(diaristErrorMessage(cause, 'Não foi possível abrir o cadastro.')); });
    return () => request.abort();
  }, [api, id, attempt]);

  const diarist = detail?.diarist;
  const title = mode === 'edit' ? 'Editar diarista' : mode === 'inactivate' ? 'Inativar diarista' : mode === 'reactivate' ? 'Reativar diarista' : diarist?.fullName ?? 'Cadastro da diarista';
  return <>
    <DialogHeader>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{mode === 'details' ? 'Dados e histórico do cadastro.' : diarist?.fullName}</DialogDescription>
    </DialogHeader>
    {error && <div className="space-y-2">
      <p role="alert" className="text-sm text-destructive">{error}</p>
      <Button variant="outline" onClick={() => { setError(''); setAttempt(current => current + 1); }}>Tentar novamente</Button>
    </div>}
    {!error && !detail && <p role="status" className="text-sm text-muted-foreground">Carregando cadastro…</p>}
    {detail && diarist && mode === 'details' && <>
      <dl className="grid gap-3 rounded-lg border p-3 text-sm sm:grid-cols-2">
        <div><dt className="font-medium">Situação</dt><dd>{statusLabel[diarist.status]}</dd></div>
        <div><dt className="font-medium">CPF</dt><dd>{diarist.cpf}</dd></div>
        <div><dt className="font-medium">Telefone</dt><dd>{diarist.phone || '—'}</dd></div>
        <div><dt className="font-medium">Chave Pix</dt><dd className="break-all">{diarist.pixKey || '—'}</dd></div>
        <div><dt className="font-medium">Valor padrão</dt><dd>{diarist.defaultAmount == null ? '—' : diarist.defaultAmount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</dd></div>
        {diarist.availability && <div>
          <dt className="font-medium">Indisponibilidade</dt>
          <dd>{diaristDateLabel(diarist.availability.from)} a {diaristDateLabel(diarist.availability.to)}</dd>
          <dd className="break-words">{diarist.availability.reason}</dd>
        </div>}
      </dl>
      <section aria-label="Histórico do cadastro" className="space-y-2">
        <h3 className="font-semibold">Histórico do cadastro</h3>
        {detail.history.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma alteração registrada.</p> : <ul className="max-h-56 divide-y overflow-y-auto">
          {detail.history.map(entry => <li key={entry.id} className="space-y-0.5 py-2 text-sm">
            <p className="font-medium">{historyLabel[entry.action]}</p>
            <p className="text-muted-foreground"><time dateTime={entry.at}>{diaristTimestampLabel(entry.at)}</time></p>
            {entry.action === 'update' && entry.changedFields.length > 0 && <p>Campos alterados · {entry.changedFields.map(field => fieldLabel[field]).join(', ')}</p>}
            {entry.reason && <p className="break-words">{entry.reason}</p>}
          </li>)}
        </ul>}
      </section>
      <DialogFooter>
        <Button variant="outline" onClick={() => setMode('edit')}>Editar dados</Button>
        {diarist.status === 'inactive'
          ? <Button onClick={() => setMode('reactivate')}>Reativar diarista</Button>
          : <Button variant="destructive" onClick={() => setMode('inactivate')}>Inativar diarista</Button>}
      </DialogFooter>
    </>}
    {diarist && mode === 'edit' && <DiaristProfileForm diarist={diarist} onSaved={() => onSaved('Cadastro atualizado.')} onCancel={() => setMode('details')} />}
    {diarist && (mode === 'inactivate' || mode === 'reactivate') && <DirectoryAction
      key={mode} diarist={diarist} action={mode} canCancelCoverages={canCancelCoverages}
      onSaved={onSaved} onBack={() => setMode('details')} />}
  </>;
}

export default function DPDiaristsPage() {
  const { user, permissions, isDefaultAdmin, viewAs, loading } = useAuth();
  const allowed = mayManageDiaristDirectory(user, permissions, isDefaultAdmin, viewAs);
  const canCancelCoverages = isDefaultAdmin || Boolean(permissions.dp?.schedules?.view && permissions.dp?.schedules?.edit && permissions.dp?.schedules?.publish);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<{ id: string } | { create: true } | null>(null);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');

  function saved(message: string) {
    setSelected(null);
    setRevision(current => current + 1);
    setNotice(message);
  }

  return (
    <PageContainer variant="compact" className="space-y-5 p-4 sm:p-6">
      <PageHeader title="Diaristas" description="Cadastre profissionais para coberturas na escala das unidades." actions={allowed &&
        <Button onClick={() => { setNotice(''); setSelected({ create: true }); }}><Plus aria-hidden="true" className="h-4 w-4" />Nova diarista</Button>} />
      {loading ? <p role="status" className="text-sm text-muted-foreground">Carregando permissões…</p>
        : !allowed ? <p role="alert" className="text-sm text-muted-foreground">Sem permissão para administrar o cadastro de diaristas.</p>
        : <>
          {notice && <p role="status" className="rounded-md border px-3 py-2 text-sm">{notice}</p>}
          <div className="max-w-60 space-y-2">
            <Label htmlFor="diarist-status-filter">Situação do cadastro</Label>
            <Select value={filter} onValueChange={(value: Filter) => setFilter(value)}>
              <SelectTrigger id="diarist-status-filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas</SelectItem>
                <SelectItem value="active">Ativas</SelectItem>
                <SelectItem value="unavailable">Indisponíveis</SelectItem>
                <SelectItem value="inactive">Inativas</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DirectoryList key={`${filter}-${revision}`} filter={filter} onOpen={(id) => { setNotice(''); setSelected({ id }); }} />
          <Dialog open={selected !== null} onOpenChange={open => { if (!open) setSelected(null); }}>
            {selected && <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
              {'create' in selected ? <>
                <DialogHeader><DialogTitle>Nova diarista</DialogTitle><DialogDescription>Cadastre a profissional para futuras coberturas.</DialogDescription></DialogHeader>
                <DiaristProfileForm onSaved={() => saved('Diarista cadastrada.')} onCancel={() => setSelected(null)} />
              </> : <DirectoryDetail key={selected.id} id={selected.id} canCancelCoverages={canCancelCoverages} onSaved={saved} />}
            </DialogContent>}
          </Dialog>
        </>}
    </PageContainer>
  );
}
