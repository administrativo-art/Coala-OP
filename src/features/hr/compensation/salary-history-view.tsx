'use client';

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { Field } from '@/components/patterns/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { JobFunction } from '@/types';
import { BrlAmountInput } from './brl-amount-input';
import { formatBrlCurrency } from './brl-currency';
import { businessDate, canAdjustSalaryHistory, canReadSalaryHistory, civilDateFromBrlInput, formatCivilDate, salaryAdjustmentSchema, type SalaryHistoryEvent, type SalaryHistoryPage, type SalarySnapshot } from './salary-history';

function amount(value: number | null) { return value == null ? 'Não informado' : formatBrlCurrency(value); }
function recorded(value: string) { return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Belem', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)); }
export function SalaryHistoryEntries({ entries }: { entries: SalaryHistoryEvent[] }) {
  if (!entries.length) return <p className="text-sm text-ds-ink-muted">Nenhum reajuste registrado. Valores anteriores ao primeiro registro não têm vigência comprovada.</p>;
  return <ol className="space-y-3" aria-label="Histórico de reajustes">{entries.map(entry => <li key={entry.id} className="rounded-ds-md border border-ds-divider bg-ds-surface p-3 text-sm">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><strong>Vigência: {formatCivilDate(entry.effectiveFrom)}</strong><span className="font-ds-mono">{amount(entry.before.amount)} → {amount(entry.after.amount)}</span></div>
    <p className="mt-2">{entry.reason}</p><p className="text-ds-ink-muted">Origem: {entry.sourceLabel}</p>
    {entry.after.calculation.type === 'base_plus_percentage' && <p className="mt-1 text-ds-ink-muted">Base: {amount(entry.after.calculation.baseAmount)} + adicional de {entry.after.calculation.additionalPercentage.toLocaleString('pt-BR')}%.</p>}
    <p className="mt-2 text-xs text-ds-ink-muted">{entry.actorName} · Registrado em {recorded(entry.recordedAt)}</p>
    {entry.provenance?.kind === 'recovered' && <p className="mt-1 text-xs text-ds-ink-muted">Registro recuperado de evidência preservada. Alteração original: {recorded(entry.occurredAt)}.</p>}
    {entry.triggerFunctionId && <p className="mt-1 text-xs text-ds-ink-muted">Recalculado junto com a função-base.</p>}
  </li>)}</ol>;
}

export function FunctionSalaryHistory({ item, functions, onSaved }: { item: JobFunction; functions: JobFunction[]; onSaved?: () => Promise<void> }) {
  const auth = useAuth();
  const [page, setPage] = useState<SalaryHistoryPage>({ entries: [], nextCursor: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fixedAmount, setFixedAmount] = useState<number | null>(item.salaryRange?.min ?? null);
  const [type, setType] = useState<'fixed' | 'base_plus_percentage'>(item.salaryCalculation?.type ?? 'fixed');
  const [baseId, setBaseId] = useState(item.salaryCalculation?.baseFunctionId ?? '');
  const [percentage, setPercentage] = useState(String(item.salaryCalculation?.additionalPercentage ?? ''));
  const [effectiveFrom, setEffectiveFrom] = useState(() => formatCivilDate(businessDate()));
  const [reason, setReason] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [operationId, setOperationId] = useState<string | null>(null);
  const allowed = canReadSalaryHistory(auth);
  const canAdjust = canAdjustSalaryHistory(auth);
  const load = useCallback(async (cursor?: string) => {
    if (!auth.firebaseUser || !allowed) return;
    setLoading(true); setError(null);
    try {
      const token = await auth.firebaseUser.getIdToken();
      const response = await fetch(`/api/hr/functions/${encodeURIComponent(item.id)}/salary-history${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? data.error ?? 'Não foi possível carregar os reajustes.');
      setPage(previous => ({ entries: cursor ? [...previous.entries, ...data.entries] : data.entries, nextCursor: data.nextCursor }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao carregar o histórico.'); }
    finally { setLoading(false); }
  }, [auth.firebaseUser, allowed, item.id]);
  useEffect(() => { void load(); }, [load]);
  if (!allowed) return <p className="text-sm text-ds-ink-muted">Histórico de remuneração restrito à permissão de visualizar salários.</p>;
  return <section className="space-y-3 border-t border-ds-divider pt-4" aria-label="Remuneração da função">
    <h3 className="text-sm font-semibold">Histórico de remuneração da função</h3>
    <p className="text-xs text-ds-ink-muted">Referência salarial do catálogo. Não comprova o salário contratual de cada colaborador.</p>
    {error && <p role="alert" className="text-sm text-ds-danger">{error}</p>}
    <SalaryHistoryEntries entries={page.entries} />
    {loading && <p role="status" className="text-sm text-ds-ink-muted">Carregando reajustes…</p>}
    {!loading && (page.nextCursor || error) && <Button type="button" variant="ds-secondary" onClick={() => void load(page.nextCursor ?? undefined)}>{error ? 'Tentar novamente' : 'Carregar mais'}</Button>}
    {canAdjust && !editing && <Button type="button" variant="ds-secondary" onClick={() => { setEditing(true); setOperationId(crypto.randomUUID()); }}>Registrar reajuste</Button>}
    {editing && <form className="space-y-3 rounded-ds-md border border-ds-divider p-3" onSubmit={async event => {
      event.preventDefault();
      if (!auth.firebaseUser || saving) return;
      setError(null);
      const parsed = salaryAdjustmentSchema.safeParse({ operationId, expectedUpdatedAt: item.updatedAt, effectiveFrom: civilDateFromBrlInput(effectiveFrom), reason, sourceLabel, configuration: type === 'fixed' ? { type, amount: fixedAmount } : { type, baseFunctionId: baseId, additionalPercentage: Number(percentage) } });
      if (!parsed.success) { setError('Preencha valor ou regra, vigência, motivo e origem. O valor deve ser positivo, com até duas casas decimais.'); return; }
      setSaving(true);
      try {
        const token = await auth.firebaseUser.getIdToken();
        const response = await fetch(`/api/hr/functions/${encodeURIComponent(item.id)}/salary-history`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data) });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error?.message ?? data.error ?? 'Não foi possível registrar o reajuste.');
        setEditing(false); await load(); await onSaved?.();
      } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao registrar o reajuste.'); }
      finally { setSaving(false); }
    }}>
      <Field label="Forma de cálculo" htmlFor="salary-type"><Select value={type} onValueChange={value => setType(value as typeof type)} disabled={saving}><SelectTrigger id="salary-type"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="fixed">Salário fixo</SelectItem><SelectItem value="base_plus_percentage">Base de outra função + percentual</SelectItem></SelectContent></Select></Field>
      {type === 'fixed' ? <Field label="Novo salário mensal" htmlFor="salary-amount"><BrlAmountInput id="salary-amount" value={fixedAmount} onChange={setFixedAmount} required disabled={saving} /></Field> : <>
        <Field label="Função-base" htmlFor="salary-base"><Select value={baseId} onValueChange={setBaseId} disabled={saving}><SelectTrigger id="salary-base"><SelectValue placeholder="Selecione a base" /></SelectTrigger><SelectContent>{functions.filter(fn => fn.id !== item.id && fn.isActive !== false && !fn.salaryCalculation).map(fn => <SelectItem key={fn.id} value={fn.id}>{fn.name}</SelectItem>)}</SelectContent></Select></Field>
        <Field label="Adicional (%)" htmlFor="salary-percentage"><Input id="salary-percentage" type="number" min="0.01" max="1000" step="0.01" value={percentage} onChange={event => setPercentage(event.target.value)} required disabled={saving} /></Field>
      </>}
      <Field label="Vigência" htmlFor="salary-effective-from" hint="Use DD/MM/AAAA, até hoje. A vigência não altera a folha automaticamente."><Input id="salary-effective-from" type="text" inputMode="numeric" placeholder="DD/MM/AAAA" maxLength={10} value={effectiveFrom} onChange={event => {
        const digits = event.target.value.replace(/\D/g, '').slice(0, 8);
        setEffectiveFrom([digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean).join('/'));
      }} required disabled={saving} /></Field>
      <Field label="Motivo" htmlFor="salary-reason"><Textarea id="salary-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} required disabled={saving} /></Field>
      <Field label="Origem" htmlFor="salary-source" hint="Ex.: CCT Comércio São Luís 2026/2027, cláusula 3ª."><Input id="salary-source" value={sourceLabel} onChange={event => setSourceLabel(event.target.value)} maxLength={250} required disabled={saving} /></Field>
      <p className="text-xs text-ds-ink-muted">O registro é permanente. Uma correção exige um novo reajuste; funções com adicional vinculado serão recalculadas juntas.</p>
      <div className="flex gap-2"><Button type="submit" variant="primary-modal" disabled={saving}>{saving ? 'Registrando…' : 'Confirmar reajuste'}</Button><Button type="button" variant="ds-secondary" onClick={() => setEditing(false)} disabled={saving}>Cancelar</Button></div>
    </form>}
  </section>;
}

type FunctionReference = SalaryHistoryPage & { functionId: string; name: string; current: SalarySnapshot | null };
export function EmployeeSalaryHistory({ employeeId }: { employeeId: string }) {
  const auth = useAuth();
  const allowed = !auth.viewAs && (auth.isDefaultAdmin || auth.permissions.dp?.rh?.can_view_salary === true);
  const [functions, setFunctions] = useState<FunctionReference[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async (functionId?: string, cursor?: string) => {
    if (!auth.firebaseUser || !allowed) return;
    setLoading(true); setError(null);
    try {
      const params = new URLSearchParams();
      if (functionId) params.set('functionId', functionId);
      if (cursor) params.set('cursor', cursor);
      const token = await auth.firebaseUser.getIdToken();
      const response = await fetch(`/api/rh/employee-profile/${encodeURIComponent(employeeId)}/salary-history?${params}`, { cache: 'no-store', headers: { Authorization: `Bearer ${token}` } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error?.message ?? data.error ?? 'Não foi possível consultar remunerações.');
      setFunctions(previous => !functionId ? data.functions : previous.map(fn => {
        const next = data.functions.find((item: FunctionReference) => item.functionId === fn.functionId);
        return next ? { ...next, entries: [...fn.entries, ...next.entries] } : fn;
      }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível consultar remunerações.'); }
    finally { setLoading(false); }
  }, [auth.firebaseUser, employeeId, allowed]);
  useEffect(() => { setFunctions([]); void load(); }, [load]);
  if (!allowed) return <p className="text-sm text-ds-ink-muted">Sem permissão para visualizar salários neste perfil.</p>;
  return <section className="space-y-4 rounded-ds-md border border-ds-divider bg-ds-surface p-4" aria-label="Referências de remuneração">
    <h2 className="text-base font-semibold">Remuneração de referência das funções atuais</h2>
    <p className="text-sm text-ds-ink-muted">Este histórico pertence às funções vinculadas hoje. Não comprova o salário contratual individual nem quando a pessoa exerceu cada função.</p>
    {error && <div><p role="alert" className="text-sm text-ds-danger">{error}</p><Button type="button" variant="ds-secondary" onClick={() => void load()} disabled={loading}>Tentar novamente</Button></div>}
    {loading && <p role="status" className="text-sm text-ds-ink-muted">Carregando remunerações…</p>}
    {!loading && !error && !functions.length && <p className="text-sm text-ds-ink-muted">Nenhuma função atual vinculada com identificação confirmada. Confira o cadastro do colaborador.</p>}
    {functions.map(fn => <div key={fn.functionId} className="space-y-3 border-t border-ds-divider pt-3"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-semibold">{fn.name}</h3><span className="font-ds-mono">Referência atual: {amount(fn.current?.amount ?? null)}</span></div><SalaryHistoryEntries entries={fn.entries} />{fn.nextCursor && <Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void load(fn.functionId, fn.nextCursor!)}>Carregar mais reajustes</Button>}</div>)}
  </section>;
}
