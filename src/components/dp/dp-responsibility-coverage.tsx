"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { EmptyResults, ListShell, ListSkeleton } from '@/components/cadastros/cadastros-ui';
import { ResponsibilityLevelsEditor } from '@/components/dp/absence-approval-assignments';
import { ControlPanel, ControlSearch } from '@/components/patterns/control-panel';
import { LiftRow } from '@/components/patterns/lift-row';
import { PanelField, PanelSection, SidePanel } from '@/components/patterns/side-panel';
import { Button } from '@/components/ui/button';
import { StatusPill, type StatusPillVariant } from '@/components/ui/status-pill';
import { useAuth } from '@/hooks/use-auth';
import { useHrBootstrap } from '@/hooks/use-hr-bootstrap';
import { RESPONSIBILITY_ACTIVITY_LABELS } from '@/features/dp/responsibility-coverage/model';
import { fetchResponsibilityCandidates, fetchResponsibilityCoverages, saveResponsibilityCoverage, type ResponsibilityCoverageRow } from '@/features/dp/responsibility-coverage/client';
import type { DPAbsenceApprovalLevel, DPResponsibilityActivity, DPResponsibilityScope } from '@/types';

const statusLabels: Record<ResponsibilityCoverageRow['status'], string> = {
  covered: 'Coberto', warning: 'Coberto com atenção', uncovered: 'Sem responsável', draft: 'Rascunho',
};
const statusTones: Record<ResponsibilityCoverageRow['status'], StatusPillVariant> = {
  covered: 'ok', warning: 'warn', uncovered: 'danger', draft: 'neutral',
};
const editableActivities: DPResponsibilityActivity[] = ['schedules', 'vacations', 'time', 'payslips'];

function validLevels(levels: DPAbsenceApprovalLevel[]) {
  return levels.length > 0 && levels.every((level) => level.kind === 'people' ? level.personIds.length > 0
    : level.kind === 'function' ? Boolean(level.functionId) : Boolean(level.jobRoleId));
}

function diagnosticText(row: ResponsibilityCoverageRow) {
  if (row.gapReason === 'not_configured') return 'Nenhuma hierarquia foi configurada.';
  if (row.gapReason === 'draft') return 'A hierarquia ainda não foi ativada.';
  if (row.gapReason === 'empty_scope') return 'O grupo ainda não possui unidade ativa.';
  if (row.gapReason === 'no_eligible_user') return 'Nenhuma pessoa reúne permissão e abrangência.';
  if (row.status === 'warning') return 'Há níveis inválidos na hierarquia, mas um nível posterior mantém a cobertura.';
  return `${row.eligibleUserIds.length} pessoa(s) apta(s) no nível ${Number(row.effectiveLevel) + 1}.`;
}

export function DPResponsibilityCoverage() {
  const { firebaseUser, permissions, isDefaultAdmin } = useAuth();
  const { roles, functions } = useHrBootstrap();
  const [activity, setActivity] = useState<DPResponsibilityActivity>('schedules');
  const [rows, setRows] = useState<ResponsibilityCoverageRow[]>([]);
  const [search, setSearch] = useState('');
  const [reverseOrder, setReverseOrder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ResponsibilityCoverageRow | null>(null);
  const [levels, setLevels] = useState<DPAbsenceApprovalLevel[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [candidates, setCandidates] = useState<Array<{ id: string; username: string }> | null>(null);
  const [candidateCursor, setCandidateCursor] = useState<string | null>(null);
  const [candidateLoading, setCandidateLoading] = useState(false);
  const [candidateError, setCandidateError] = useState<string | null>(null);
  const activeActivity = useRef(activity);
  const listRequestId = useRef(0);
  const candidateRequestId = useRef(0);
  const editorSession = useRef(0);
  const currentListLoader = useRef<(() => Promise<void>) | null>(null);
  const saveInFlight = useRef(false);
  const canManage = isDefaultAdmin || permissions.dp?.responsibilities?.manage === true;

  const selectRow = (row: ResponsibilityCoverageRow | null) => {
    editorSession.current += 1;
    candidateRequestId.current += 1;
    setSelected(row);
    setLevels(row?.levels ?? []);
    setSaveError(null);
    setSaved(false);
    setCandidates(null);
    setCandidateCursor(null);
    setCandidateError(null);
    setCandidateLoading(false);
  };

  const selectActivity = (value: DPResponsibilityActivity) => {
    if (value === activeActivity.current) return;
    activeActivity.current = value;
    listRequestId.current += 1;
    selectRow(null);
    setRows([]);
    setLoading(true);
    setError(null);
    setActivity(value);
  };

  const load = useCallback(async () => {
    if (!firebaseUser || activeActivity.current !== activity) return;
    const requestId = ++listRequestId.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetchResponsibilityCoverages(firebaseUser, activity);
      if (requestId !== listRequestId.current) return;
      if (response.coverages.some((row) => row.activity !== activity)) {
        throw new Error('A consulta retornou coberturas de outra atividade.');
      }
      setRows(response.coverages);
    } catch (cause) {
      if (requestId === listRequestId.current) {
        setError(cause instanceof Error ? cause.message : 'Não foi possível carregar as coberturas.');
      }
    } finally {
      if (requestId === listRequestId.current) setLoading(false);
    }
  }, [activity, firebaseUser]);

  useEffect(() => {
    currentListLoader.current = load;
    void load();
    return () => {
      currentListLoader.current = null;
      listRequestId.current += 1;
    };
  }, [load]);

  const loadCandidates = useCallback(async (rowActivity: DPResponsibilityActivity, scope: DPResponsibilityScope, cursor?: string) => {
    if (!firebaseUser || rowActivity === 'absences' || rowActivity !== activeActivity.current) return;
    const requestId = ++candidateRequestId.current;
    setCandidateLoading(true);
    setCandidateError(null);
    try {
      const result = await fetchResponsibilityCandidates(firebaseUser, { activity: rowActivity, scope, cursor });
      if (requestId !== candidateRequestId.current) return;
      setCandidates((current) => cursor ? [...(current ?? []), ...result.candidates] : result.candidates);
      setCandidateCursor(result.nextCursor);
    } catch (cause) {
      if (requestId === candidateRequestId.current) {
        setCandidateError(cause instanceof Error ? cause.message : 'Não foi possível carregar as pessoas elegíveis.');
      }
    } finally {
      if (requestId === candidateRequestId.current) setCandidateLoading(false);
    }
  }, [firebaseUser]);

  const selectedActivity = selected?.activity;
  const selectedScope = selected?.scope;
  useEffect(() => {
    if (selectedActivity && selectedScope && canManage) void loadCandidates(selectedActivity, selectedScope);
    return () => { candidateRequestId.current += 1; };
  }, [selectedActivity, selectedScope, canManage, loadCandidates]);

  const visible = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('pt-BR');
    const filtered = term ? rows.filter((row) => row.scopeName.toLocaleLowerCase('pt-BR').includes(term)) : rows;
    return [...filtered].sort((a, b) => (reverseOrder ? -1 : 1) * a.scopeName.localeCompare(b.scopeName, 'pt-BR'));
  }, [rows, reverseOrder, search]);
  const counts = useMemo(() => ({ covered: rows.filter((row) => row.status === 'covered').length,
    attention: rows.filter((row) => row.status === 'warning').length,
    gaps: rows.filter((row) => row.status === 'uncovered' || row.status === 'draft').length }), [rows]);
  const peopleById = useMemo(() => new Map((candidates ?? []).map((person) => [person.id, person.username])), [candidates]);
  const currentDiagnosis = selected && rows.find((row) => row.id === selected.id && row.version === selected.version);

  const editLevels = (next: DPAbsenceApprovalLevel[]) => {
    if (saveInFlight.current) return;
    setLevels(next);
    setSaved(false);
    setSaveError(null);
  };

  const save = async (state: 'draft' | 'active') => {
    if (!firebaseUser || !canManage || !selected || saveInFlight.current
      || activeActivity.current !== activity || selected.activity !== activity) return;
    const editing = editorSession.current;
    const sameEditor = () => editorSession.current === editing && currentListLoader.current === load;
    saveInFlight.current = true;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const result = await saveResponsibilityCoverage(firebaseUser, { activity, scope: selected.scope, levels,
        state, expectedVersion: selected.version, operationId: crypto.randomUUID() });
      // O identificador da cobertura vincula a atividade e a abrangência no servidor.
      if (result?.id !== selected.id || result.version !== selected.version + 1) {
        throw new Error('A resposta não confirmou a gravação desta cobertura.');
      }
      if (sameEditor()) {
        setSelected({ ...selected, state, version: result.version, levels });
        setSaved(true);
      }
      if (activeActivity.current === activity) void currentListLoader.current?.();
    } catch (cause) {
      if (sameEditor()) {
        setSaveError(cause instanceof Error ? cause.message : 'Não foi possível salvar a cobertura.');
      }
    } finally {
      saveInFlight.current = false;
      if (currentListLoader.current) setSaving(false);
    }
  };

  return <div className="space-y-4">
    <ControlPanel className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {editableActivities.map((value) => <Button key={value} type="button" variant={activity === value ? 'primary-page' : 'on-dark-secondary'} size="sm" aria-pressed={activity === value} onClick={() => selectActivity(value)}>{RESPONSIBILITY_ACTIVITY_LABELS[value]}</Button>)}
      </div>
      <div className="flex flex-wrap items-center gap-3"><ControlSearch value={search} onChange={setSearch} placeholder="Buscar grupo ou unidade" /><Button type="button" variant="on-dark-secondary" size="sm" aria-label={`Ordenar ${reverseOrder ? 'A a Z' : 'Z a A'}`} onClick={() => setReverseOrder((current) => !current)}>{reverseOrder ? 'Z–A' : 'A–Z'}</Button>{!loading && !error ? <span className="text-xs text-white/80">{counts.covered} coberto(s) · {counts.attention} com atenção · {counts.gaps} pendente(s)</span> : null}</div>
    </ControlPanel>
    <p className="text-xs text-ds-ink-muted">A primeira linha da hierarquia que encontrar pessoas ativas, com a permissão da atividade e abrangência sobre todas as unidades do grupo, recebe a tarefa. Indicar uma pessoa não concede a permissão nem acesso às unidades.</p>
    <ListShell minWidth={680}>
      {loading ? <ListSkeleton rows={5} /> : error ? <div className="space-y-2 p-5"><p role="alert" className="text-sm text-ds-danger">{error}</p><Button variant="ds-secondary" size="sm" onClick={() => void load()}>Tentar novamente</Button></div>
        : visible.length ? visible.map((row) => <LiftRow key={row.id} table selected={selected?.id === row.id} onClick={() => selectRow(row)} className="grid grid-cols-[minmax(0,1fr)_100px_170px] items-center gap-4">
          <div className="min-w-0"><p className="truncate text-sm font-extrabold text-ds-ink">{row.scopeName}</p><p className="text-xs text-ds-ink-muted">{row.unitCount} unidade(s) · {row.levels.length} nível(is)</p></div>
          <span className="text-xs font-semibold text-ds-ink-muted">{RESPONSIBILITY_ACTIVITY_LABELS[row.activity]}</span>
          <StatusPill variant={statusTones[row.status]}>{statusLabels[row.status]}</StatusPill>
        </LiftRow>) : search ? <EmptyResults title="Nenhuma abrangência encontrada." onClear={() => setSearch('')} /> : <p className="p-6 text-center text-sm text-ds-ink-muted">Nenhuma unidade ou grupo disponível para esta atividade.</p>}
    </ListShell>
    <SidePanel open={Boolean(selected)} onOpenChange={(open) => { if (!open) selectRow(null); }} kicker="Cobertura do DP" title={selected?.scopeName ?? 'Cobertura'} subtitle={selected ? RESPONSIBILITY_ACTIVITY_LABELS[selected.activity] : undefined}>
      {selected ? <>
        {currentDiagnosis ? <>
        <PanelSection title="Situação">
          <PanelField label="Cobertura"><StatusPill variant={statusTones[currentDiagnosis.status]}>{statusLabels[currentDiagnosis.status]}</StatusPill></PanelField>
          <PanelField label="Diagnóstico">{diagnosticText(currentDiagnosis)}</PanelField>
          {currentDiagnosis.eligibleUserIds.length ? <PanelField label="Pessoas aptas">{candidates ? currentDiagnosis.eligibleUserIds.map((uid) => peopleById.get(uid) ?? 'Nome não carregado').join(', ') : 'Carregue os candidatos para consultar os nomes'}</PanelField> : null}
        </PanelSection>
        {currentDiagnosis.diagnostics.length ? <PanelSection title="Conferência por nível">
          {currentDiagnosis.diagnostics.map((item) => <div key={item.level} className="rounded-ds-md border border-ds-divider p-3 text-xs">
            <p className="font-extrabold text-ds-ink">Nível {item.level + 1}{item.fallbackUsed ? ' · cargo alternativo usado' : ''}</p>
            <p className="mt-1 text-ds-ink-muted">{item.eligibleCount} apta(s) · {item.missingPermissionCount} sem permissão · {item.missingScopeCount} sem abrangência · {item.inactiveCount} inativa(s)</p>
          </div>)}
        </PanelSection> : null}
        </> : <PanelSection title="Situação">
          <p className="text-xs text-ds-ink-muted">Diagnóstico ainda não atualizado.</p>
          {error ? <Button variant="ds-secondary" size="sm" onClick={() => void load()}>Atualizar diagnóstico</Button> : null}
        </PanelSection>}
        {canManage && candidateLoading && candidates === null ? <p className="text-xs text-ds-ink-muted">Carregando pessoas elegíveis…</p> : null}
        {canManage && candidateError ? <div className="space-y-2"><p role="alert" className="text-xs text-ds-danger">{candidateError}</p><Button variant="ds-secondary" size="sm" onClick={() => void loadCandidates(selected.activity, selected.scope)}>Tentar novamente</Button></div> : null}
        {canManage && candidates ? <PanelSection title="Hierarquia configurada">
          <fieldset disabled={saving} className="min-w-0"><ResponsibilityLevelsEditor levels={levels} onChange={editLevels} peopleOnly={selected.activity === 'payslips'}
            roles={roles.filter((item) => item.isActive !== false)} functions={functions.filter((item) => item.isActive !== false)}
            people={candidates} labelPrefix={`${selected.activity}-${selected.scope.id}`} /></fieldset>
          {candidateCursor ? <Button variant="ds-secondary" size="sm" loading={candidateLoading} onClick={() => void loadCandidates(selected.activity, selected.scope, candidateCursor)}>Carregar mais pessoas</Button> : null}
          {!candidates.length ? <p className="text-xs text-ds-ink-muted">{candidateCursor
            ? 'Nenhuma pessoa elegível nesta página. Carregue mais pessoas.'
            : 'Nenhuma pessoa ativa reúne a permissão e a abrangência desta cobertura.'}</p> : null}
          {selected.activity === 'payslips' ? <p className="text-xs text-ds-ink-muted">Selecione pessoas pelo nome. Cada pessoa precisa ter acesso ao DP, permissão de responder contracheques e abrangência em todas as unidades deste grupo.</p> : null}
          {saved ? <p role="status" className="text-xs text-ds-ink">Cobertura salva.</p> : null}
          {saveError ? <p role="alert" className="text-xs text-ds-danger">{saveError}</p> : null}
          <div className="flex flex-wrap justify-end gap-2 border-t border-ds-divider pt-3">
            {selected.state !== 'active' ? <Button variant="ds-secondary" disabled={saving} onClick={() => void save('draft')}>Salvar rascunho</Button> : null}
            <Button variant="primary-modal" loading={saving} disabled={!validLevels(levels) || (selected.activity === 'payslips' && levels.some((level) => level.kind !== 'people')) || Boolean(candidateError)} onClick={() => void save('active')}>{selected.state === 'active' ? 'Salvar cobertura ativa' : 'Ativar cobertura'}</Button>
          </div>
        </PanelSection> : !canManage ? <p className="text-xs text-ds-ink-muted">Você pode consultar o diagnóstico, mas não possui permissão para alterar a hierarquia.</p> : null}
      </> : null}
    </SidePanel>
  </div>;
}
