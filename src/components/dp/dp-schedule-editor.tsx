"use client";

import React, { useCallback, useState, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@/lib/zod-resolver';
import { z } from 'zod';
import { format, getDaysInMonth, isToday, parseISO, parse, subDays } from 'date-fns';
import { ptBR } from 'date-fns/locale';

import { useDP } from '@/components/dp-context';
import { useDPStore } from '@/store/use-dp-store';
import { countExpectedDPUnitDays } from '@/lib/dp-schedule-progress';
import { notifyDPScheduleShiftsChanged, useDPShifts } from '@/hooks/use-dp-shifts';
import { useDPHolidays } from '@/hooks/use-dp-holidays';
import { useDPSiblingShifts } from '@/hooks/use-dp-sibling-shifts';
import { useDPScheduleVacations } from '@/hooks/use-dp-schedule-vacations';
import { useDPScheduleAbsences } from '@/hooks/use-dp-schedule-absences';
import { useDPScheduleJourneyValidation } from '@/hooks/use-dp-schedule-journey-validation';
import { useAuth } from '@/hooks/use-auth';
import { useAuthenticatedApi } from '@/hooks/use-authenticated-api';
import { useKiosks } from '@/hooks/use-kiosks';
import type { DPCoverageDemandWindow, DPSchedule, DPShift, DPUnit, DPVacationRecord, User } from '@/types';
import { DiaristCoverageDialog, type DiaristCoverageTarget } from './diarist-coverage-dialog';
import { diaristTimeZone, mayManageDiaristDirectory, coverageEndsNextDay } from '@/features/dp/diarists/client';
import { repPDateInZone } from '@/features/dp/rep-p/time-zones';
import type { DiaristCoverage } from '@/features/dp/diarists/types';
import { isScheduleCoverageComplete } from '@/features/dp/diarists/coverage-pagination';
import { useScheduleDiaristCoverages } from '@/features/dp/diarists/use-schedule-diarist-coverages';
import { DPManualJourneyDialog } from './dp-manual-journey-dialog';
import { reviewSplitJourney, validSplitJourneyShiftIds } from '@/features/dp/schedules/split-journey';
import { discardDraftConflicts, fetchDraftScheduleShifts, fetchSchedule, publishDraftSchedule, subscribeToDPScheduleShiftChanges } from '@/features/dp/schedules/client';
import { manualShiftDaySchema } from '@/features/dp/shifts/schemas';
import { hasPublishedScheduleVersion, schedulePublicationStatus } from '@/lib/dp-schedule-publication';
import { AbsencePreviewPanel } from '@/features/dp/absences/requests/preview-panel';
import type { PublishDayOffResult, RemoveDayOffResult } from '@/features/dp/day-offs/schemas';
import { cn } from '@/lib/utils';
import {
  activeOperationalUnits,
  canonicalOperationalUnitId,
  findOperationalUnitRecord,
  operationalUnitIdsMatch,
} from '@/lib/dp-units';

import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Dialog,
  DialogContent,
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DPScheduleRestSummary, type DPScheduleRestSummaryRow } from '@/components/dp/dp-schedule-rest-summary';
import { Plus, Pencil, Trash2, AlertTriangle, CalendarDays, CalendarOff, Clock3, Loader2, Lock, Sparkles, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { BackButton } from '@/components/navigation/back-button';
import { getUserColor } from '@/lib/utils/user-colors';
import { buildVisibleSchedulePeople } from '@/lib/dp-schedule-bulk-selection';
import { buildScheduleRestPreview } from '@/lib/dp-schedule-rest-preview';
import { useToast } from '@/hooks/use-toast';
import type { DPShiftDefinition } from '@/types';
import {
  getPrimaryShiftDefinitionUnitId,
  shiftDefinitionMatchesUnit,
} from '@/lib/dp-shift-definitions';
import { userMatchesDPUnit } from '@/lib/dp-schedule-roster';
import {
  buildCrossUnitConflictShiftIds,
  buildShiftStreakState,
  buildWorkDayOffConflictKeys,
  buildWorkDayOffConflictShiftIds,
  compareWorkShiftsByTime,
  isDayOffShift,
  isWorkShift,
} from '@/lib/dp-shift-rules';
import {
  buildDailyEmptyUnitCoverage,
  alertsWhenUnitEmpty,
  normalizeDPCoverageDemands,
  saveCoverageDemandsSchema,
  type DPDailyCoverage,
} from '@/lib/dp-coverage-demands';
import {
  buildApprovedVacationIndex,
  findApprovedVacationForDate,
  findApprovedVacationInIndex,
  formatVacationPeriod,
} from '@/lib/dp-vacation-schedule-rules';
import { DPBulkShiftEditPanel } from '@/components/dp/dp-bulk-shift-edit-dialog';
import { DPBulkShiftCreatePanel } from '@/components/dp/dp-bulk-shift-create-dialog';
import { canAccessUnit, filterUnitsByAccess, resolveUnitAccess } from '@/lib/unit-access';
import { isWorkforceEmploymentRelationship } from '@/lib/hr/employment-relationship';

// ─── Constants ────────────────────────────────────────────────────────────────

const DOW_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const WEEK_TONES = [
  { bar: 'border-l-sky-400', chip: 'border-sky-200 bg-sky-50 text-sky-700' },
  { bar: 'border-l-violet-400', chip: 'border-violet-200 bg-violet-50 text-violet-700' },
  { bar: 'border-l-emerald-400', chip: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  { bar: 'border-l-amber-400', chip: 'border-amber-200 bg-amber-50 text-amber-700' },
  { bar: 'border-l-rose-400', chip: 'border-rose-200 bg-rose-50 text-rose-700' },
  { bar: 'border-l-cyan-400', chip: 'border-cyan-200 bg-cyan-50 text-cyan-700' },
] as const;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function initials(name: string) {
  return name.split(' ').filter(Boolean).slice(0, 2).map(n => n[0]).join('').toUpperCase();
}

// Semana do mês (1-based) a que um dia pertence — alinhada ao domingo.
function weekOfMonth(year: number, month: number, day: number) {
  const firstDow = new Date(year, month - 1, 1).getDay();
  return Math.floor((day + firstDow - 1) / 7) + 1;
}

// Anel de dias consecutivos. As cores se adaptam ao limite da jornada efetiva
// do colaborador, em vez de pressuporem que toda a escala usa 6×1.
function StreakRing({ count, maxAllowed = 6 }: { count: number; maxAllowed?: number }) {
  const dangerAt = maxAllowed + 1;
  const pct = Math.round((Math.min(count, dangerAt) / dangerAt) * 100);
  const danger = count > maxAllowed;
  const warn = count >= Math.max(1, maxAllowed - 1) && count <= maxAllowed;
  const fill = danger
    ? 'hsl(var(--destructive))'
    : warn
      ? '#f59e0b'
      : 'hsl(var(--muted-foreground) / 0.55)';
  return (
    <span
      className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full"
      style={{
        background: danger
          ? 'hsl(var(--destructive))'
          : `conic-gradient(${fill} 0 ${pct}%, hsl(var(--muted)) 0)`,
      }}
      title={`${count} ${count === 1 ? 'dia consecutivo' : 'dias consecutivos'}`}
    >
      <span
        className="grid h-[16px] w-[16px] place-items-center rounded-full bg-card text-[9.5px] font-black tabular-nums"
        style={{ color: danger ? 'hsl(var(--destructive))' : warn ? '#b45309' : 'hsl(var(--muted-foreground))' }}
      >
        {count}
      </span>
    </span>
  );
}

function shiftVacationKey(shift: Pick<DPShift, 'scheduleId' | 'id'>) {
  return `${shift.scheduleId}:${shift.id}`;
}

// ─── Schema ───────────────────────────────────────────────────────────────────

const shiftSchema = z.object({
  userId: z.string().min(1, 'Selecione um colaborador.'),
  unitId: z.string().min(1, 'Selecione uma unidade.'),
  date: z.string().min(1, 'Selecione a data.'),
  shiftDefinitionId: z.string().optional(),
  manualDay: manualShiftDaySchema.nullish(),
  manualBreakStart: z.string().optional(),
  manualBreakEnd: z.string().optional(),
  startTime: z.string().min(1, 'Informe o horário de início.'),
  endTime: z.string().min(1, 'Informe o horário de fim.'),
  exceptionReason: z.string().optional(),
});

type ShiftFormValues = z.infer<typeof shiftSchema>;

// ─── Shift Dialog ─────────────────────────────────────────────────────────────

interface ShiftDialogProps {
  scheduleId: string;
  shift?: DPShift | null;
  defaultDate?: string;
  defaultUnitId?: string;
  units: DPUnit[];
  relatedUnits?: DPUnit[];
  onEditJourney?: () => void;
  shiftDefinitions: DPShiftDefinition[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** userId → Set<date> of dates already occupied in sibling units */
  siblingOccupied?: Map<string, Set<string>>;
  siblingDraftIds?: string[];
  /** userId → datas com folga explicitamente registrada */
  dayOffOccupied?: Map<string, Set<string>>;
  vacations: DPVacationRecord[];
  onDelete?: (shift: DPShift) => void;
}

function ShiftDialog({
  scheduleId, shift, defaultDate, defaultUnitId, units, relatedUnits, onEditJourney, shiftDefinitions, open, onOpenChange, siblingOccupied, siblingDraftIds, dayOffOccupied, vacations, onDelete,
}: ShiftDialogProps) {
  const { activeUsers, permissions, isDefaultAdmin } = useAuth({ directory: true });
  const { kiosks } = useKiosks();
  const { addShift, updateShift } = useDPShifts(scheduleId, true);
  const api = useAuthenticatedApi();
  const { toast } = useToast();
  const isEdit = !!shift;
  const canAssignExternal = isDefaultAdmin || permissions.dp?.schedules?.assignExternal === true;
  type ExternalCandidate = {
    id: string;
    username: string;
    originUnitId: string;
    originUnitName: string;
    affiliatedUnitNames: string[];
    jobRoleName?: string;
    jobFunctionNames?: string[];
    shiftDefinitionId?: string;
  };
  const [externalMode, setExternalMode] = useState(shift?.assignmentKind === 'external_coverage');
  const [candidateSearch, setCandidateSearch] = useState('');
  const [externalCandidates, setExternalCandidates] = useState<ExternalCandidate[]>([]);
  const [selectedExternal, setSelectedExternal] = useState<ExternalCandidate | null>(null);
  const [candidateLoading, setCandidateLoading] = useState(false);
  const [candidateError, setCandidateError] = useState<string | null>(null);

  // Pre-set unit from column click — hide unit selector if locked
  const unitLocked = !isEdit && !!defaultUnitId;

  // Active unit for filtering (defaultUnitId when locked, or single unit in per-unit mode)
  const activeUnitIdForDefs = defaultUnitId ?? (units.length === 1 ? units[0].id : undefined);

  const form = useForm<ShiftFormValues>({
    resolver: zodResolver(shiftSchema),
    defaultValues: {
      userId: shift?.userId ?? '',
      unitId: shift?.unitId ?? defaultUnitId ?? '',
      date: shift?.date ?? defaultDate ?? '',
      shiftDefinitionId: shift?.shiftDefinitionId ?? '',
      manualDay: shift?.manualDay ?? null,
      manualBreakStart: shift?.manualBreak?.start ?? '',
      manualBreakEnd: shift?.manualBreak?.end ?? '',
      startTime: shift?.startTime ?? '',
      endTime: shift?.endTime ?? '',
      exceptionReason: shift?.exceptionReason ?? '',
    },
  });

  React.useEffect(() => {
    if (open) {
      form.reset({
        userId: shift?.userId ?? '',
        unitId: shift?.unitId ?? defaultUnitId ?? '',
        date: shift?.date ?? defaultDate ?? '',
        shiftDefinitionId: shift?.shiftDefinitionId ?? '',
        manualDay: shift?.manualDay ?? null,
        manualBreakStart: shift?.manualBreak?.start ?? '',
        manualBreakEnd: shift?.manualBreak?.end ?? '',
        startTime: shift?.startTime ?? '',
        endTime: shift?.endTime ?? '',
        exceptionReason: shift?.exceptionReason ?? '',
      });
      setDetachManualDay(false);
      const isExternal = shift?.assignmentKind === 'external_coverage';
      setExternalMode(isExternal);
      setCandidateSearch('');
      setExternalCandidates([]);
      setCandidateError(null);
      setSelectedExternal(isExternal && shift ? {
        id: shift.userId,
        username: shift.userName ?? activeUsers.find((candidate) => candidate.id === shift.userId)?.username ?? 'Colaboradora externa',
        originUnitId: shift.originUnitId ?? '',
        originUnitName: units.find((unit) => unit.id === shift.originUnitId)?.name ?? shift.originUnitId ?? 'Unidade de origem',
        affiliatedUnitNames: [],
      } : null);
    }
  }, [activeUsers, defaultDate, defaultUnitId, form, open, shift, units]);

  const selectedUserId = form.watch('userId');
  const selectedDate = form.watch('date');
  // In per-unit mode, show users linked by DP unit or by the matching kiosk assignment.
  const operationalUsers = (() => {
    const all = activeUsers.filter(u => isWorkforceEmploymentRelationship(u.employmentRelationshipType));
    if (!activeUnitIdForDefs) return all;
    return all.filter(u => userMatchesDPUnit(u, activeUnitIdForDefs, units, kiosks, form.watch('date') || undefined));
  })();


  const selectedUnitId = form.watch('unitId');
  const selectedShiftDefinitionId = form.watch('shiftDefinitionId');
  const hasSelectedShiftDefinition = Boolean(selectedShiftDefinitionId);
  const manualDay = form.watch('manualDay');
  const [relatedDraft, setRelatedDraft] = useState<{
    userId: string; date: string; periods: DPShift[]; error: boolean;
  } | null>(null);
  const [lookupPending, setLookupPending] = useState(false);
  const [detachManualDay, setDetachManualDay] = useState(false);
  const activeRelated = relatedDraft?.userId === selectedUserId && relatedDraft?.date === selectedDate
    ? relatedDraft : null;
  const linkedPeriod = activeRelated?.periods[0];
  const linkedDay = detachManualDay ? null : linkedPeriod?.manualDay;
  const linkConflict = activeRelated?.periods.some((period) =>
    period.manualDayId !== linkedPeriod?.manualDayId || JSON.stringify(period.manualDay) !== JSON.stringify(linkedDay));
  React.useEffect(() => {
    if (!open || !selectedUserId || !selectedDate) return;
    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      setLookupPending(true);
      try {
        const relatedScheduleIds = [...new Set([scheduleId, ...(siblingDraftIds ?? [])])];
        const drafts = await Promise.all(relatedScheduleIds.map(fetchDraftScheduleShifts));
        if (!cancelled) setRelatedDraft({ userId: selectedUserId, date: selectedDate, error: false,
          periods: drafts.flatMap((draft) => draft.shifts.filter((period) =>
            period.userId === selectedUserId && period.date === selectedDate && Boolean(period.manualDay)
            && !(period.scheduleId === scheduleId && period.id === shift?.id))) });
      } catch {
        if (!cancelled) setRelatedDraft({ userId: selectedUserId, date: selectedDate, error: true, periods: [] });
      } finally {
        if (!cancelled) setLookupPending(false);
      }
    });
    return () => { cancelled = true; };
  }, [open, scheduleId, selectedDate, selectedUserId, shift?.id, siblingDraftIds]);
  const manualBreakStart = form.watch('manualBreakStart');
  const manualBreakEnd = form.watch('manualBreakEnd');
  const currentSegmentId = 'current-period';
  const relatedPeriods = activeRelated?.periods ?? [];
  const splitReview = linkedDay && relatedPeriods.length
    ? reviewSplitJourney([
      ...relatedPeriods.map((period) => ({ ...period, id: `${period.scheduleId}:${period.id}` })),
      { id: currentSegmentId, unitId: selectedUnitId, startTime: form.watch('startTime'), endTime: form.watch('endTime'),
        manualOrder: shift?.manualOrder, manualDay: shift?.manualDay,
        manualBreak: manualBreakStart && manualBreakEnd ? { start: manualBreakStart, end: manualBreakEnd } : null },
    ]) : null;
  const vacationConflict = useMemo(
    () => findApprovedVacationForDate(vacations, selectedUserId, selectedDate),
    [selectedDate, selectedUserId, vacations],
  );
  const modalDateLabel = selectedDate
    ? format(parseISO(selectedDate), 'dd/MM')
    : 'sem data';
  const modalUnitName = units.find((unit) => unit.id === selectedUnitId)?.name ?? 'Unidade não informada';

  function handleDefinitionChange(defId: string) {
    form.setValue('shiftDefinitionId', defId);
    if (defId) {
      form.setValue('manualDay', null);
      form.setValue('manualBreakStart', '');
      form.setValue('manualBreakEnd', '');
    }
    const def = shiftDefinitions.find(d => d.id === defId);
    if (def) {
      form.setValue('startTime', def.startTime);
      form.setValue('endTime', def.endTime);
      if (!unitLocked) {
        const primaryUnitId = getPrimaryShiftDefinitionUnitId(def);
        const currentUnitId = form.getValues('unitId');
        if (primaryUnitId && (!currentUnitId || shiftDefinitionMatchesUnit(def, currentUnitId) === false)) {
          form.setValue('unitId', primaryUnitId);
        }
      }
    }
  }

  async function searchExternalCandidates() {
    const term = candidateSearch.trim();
    if (term.length < 2) {
      setCandidateError('Digite ao menos dois caracteres para buscar.');
      return;
    }
    setCandidateLoading(true);
    setCandidateError(null);
    try {
      const result = await api<{ candidates: ExternalCandidate[]; truncated: boolean }>(
        `/api/dp/schedules/${encodeURIComponent(scheduleId)}/external-candidates?search=${encodeURIComponent(term)}&limit=15&date=${encodeURIComponent(form.getValues('date') || '')}`,
        { fallbackError: 'Falha ao buscar colaboradoras de outras unidades.' },
      );
      setExternalCandidates(result.candidates);
      if (result.candidates.length === 0) setCandidateError('Nenhuma colaboradora externa encontrada com essa busca.');
    } catch (candidateFailure) {
      setCandidateError(candidateFailure instanceof Error ? candidateFailure.message : 'Não foi possível buscar colaboradoras externas.');
    } finally {
      setCandidateLoading(false);
    }
  }

  async function onSubmit(values: ShiftFormValues) {
    if (externalMode && !values.exceptionReason?.trim()) {
      form.setError('exceptionReason', { message: 'Informe o motivo da cobertura em outra unidade.' });
      return;
    }
    if (dayOffOccupied?.get(values.userId)?.has(values.date)) {
      toast({
        title: 'Existe um DSR nesta data.',
        description: 'Remova o DSR antes de atribuir o turno.',
        variant: 'destructive',
      });
      return;
    }

    const approvedVacation = findApprovedVacationForDate(vacations, values.userId, values.date);
    if (approvedVacation) {
      toast({
        title: 'Colaborador(a) em férias nesta data.',
        description: `Período aprovado: ${formatVacationPeriod(approvedVacation)}.`,
        variant: 'destructive',
      });
      return;
    }

    const hasCrossConflict = !!siblingOccupied?.get(values.userId)?.has(values.date);
    const userName = selectedExternal?.username ?? activeUsers.find((user) => user.id === values.userId)?.username ?? shift?.userName;
    if (!detachManualDay && !values.shiftDefinitionId && (values.manualDay || linkedDay) && (lookupPending || linkConflict || activeRelated?.error)) {
      toast({ title: 'Confira os períodos das outras unidades antes de salvar a jornada manual.', variant: 'destructive' });
      return;
    }
    const { manualBreakStart, manualBreakEnd, ...shiftFields } = values;
    const manualConfiguration = values.shiftDefinitionId ? null : linkedDay ?? values.manualDay ?? null;
    if (!values.shiftDefinitionId && (linkedDay || values.manualDay) && Boolean(manualBreakStart) !== Boolean(manualBreakEnd)) {
      toast({ title: 'Informe o início e o fim do intervalo deste período.', variant: 'destructive' });
      return;
    }
    const payload = {
      ...shiftFields,
      manualBreak: !values.shiftDefinitionId && (linkedDay || values.manualDay) && manualBreakStart && manualBreakEnd
        ? { start: manualBreakStart, end: manualBreakEnd } : null,
      manualDay: manualConfiguration,
      exceptionReason: externalMode ? values.exceptionReason?.trim() : undefined,
      scheduleId,
      ...(userName ? { userName } : {}),
      type: 'work' as const,
      hasConflict: hasCrossConflict,
    };
    try {
      if (isEdit && shift) {
        await updateShift({ ...shift, ...payload });
        toast({ title: 'Turno atualizado.' });
      } else {
        await addShift(payload);
        toast({ title: externalMode ? 'Cobertura externa adicionada.' : 'Turno adicionado.' });
      }
      if (hasCrossConflict) {
        toast({
          title: 'Conflito entre unidades',
          description: 'Este colaborador já está escalado em outra unidade neste dia.',
          variant: 'destructive',
        });
      }
      onOpenChange(false);
    } catch (error) {
      toast({
        title: 'Erro ao salvar turno.',
        description: error instanceof Error ? error.message : undefined,
        variant: 'destructive',
      });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        overlayClassName="bg-[#0f172a]/42!"
        className="max-h-[86vh] max-w-[430px]! gap-0 overflow-y-auto rounded-[18px]! border-0 bg-white p-5! shadow-[0_40px_80px_-30px_rgba(15,23,42,0.6)]"
      >
        <DialogHeader className="relative space-y-0 pr-10 text-left">
          <DialogTitle className="text-[16.5px] font-black leading-tight tracking-[-0.015em] text-[#0f172a]">
            {isEdit ? 'Editar turno' : 'Novo turno'} · {modalDateLabel}
          </DialogTitle>
          <DialogDescription className="mt-1 text-[12.5px] font-semibold leading-[1.45] text-[#7d8a9d]">
            {modalUnitName} · colaboradora e faixa de horário.
          </DialogDescription>
          <DialogClose className="absolute right-0 top-0 grid h-7 w-7 place-items-center rounded-[9px] border border-[#e6ebf2] text-[#94a3b8] transition-colors hover:border-[#cbd5e1] hover:bg-[#f8fafc] hover:text-[#475569] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[#0ea5e9]">
            <X className="h-[13px] w-[13px]" strokeWidth={2.6} />
            <span className="sr-only">Fechar</span>
          </DialogClose>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-0">

            {!externalMode ? <FormField control={form.control} name="userId" render={({ field }) => (
              <FormItem className="mt-[15px] space-y-2">
                <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Colaboradora</FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl><SelectTrigger className="h-9 rounded-[9px] border-[#e3e9f1] bg-white px-2.5 text-xs font-bold text-[#334155] focus:ring-2 focus:ring-[#0ea5e9] focus:ring-offset-0"><SelectValue placeholder="Selecione" /></SelectTrigger></FormControl>
                  <SelectContent className="rounded-[11px] border-[#e3e9f1] text-xs shadow-[0_22px_44px_-24px_rgba(15,23,42,0.5)]">
                    {operationalUsers.map(u => (
                      <SelectItem key={u.id} value={u.id}>{u.username}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {operationalUsers.length === 0 ? <p className="text-[11px] font-semibold text-muted-foreground">Nenhuma colaboradora vinculada a esta unidade.</p> : null}
                <FormMessage className="text-[11px]" />
              </FormItem>
            )} /> : (
              <div className="mt-[15px] space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-black text-foreground">Cobertura externa</p>
                    <p className="text-[11px] font-semibold text-muted-foreground">Não altera o vínculo e não participa das metas desta unidade.</p>
                  </div>
                  <Badge variant="outline" className="border-primary/30 bg-background text-[10px] font-bold text-primary">Exceção</Badge>
                </div>
                {!selectedExternal || !isEdit ? (
                  <div className="flex gap-2">
                    <Input aria-label="Buscar colaboradora de outra unidade" value={candidateSearch} onChange={(event) => setCandidateSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void searchExternalCandidates(); } }} placeholder="Nome da colaboradora" className="h-9 text-xs" />
                    <Button type="button" variant="outline" size="sm" disabled={candidateLoading} onClick={() => void searchExternalCandidates()}>{candidateLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Buscar'}</Button>
                  </div>
                ) : null}
                {externalCandidates.length > 0 ? (
                  <FormField control={form.control} name="userId" render={({ field }) => (
                    <FormItem className="space-y-2">
                      <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-muted-foreground">Colaboradora externa</FormLabel>
                      <Select value={field.value} onValueChange={(value) => { field.onChange(value); setSelectedExternal(externalCandidates.find((candidate) => candidate.id === value) ?? null); }}>
                        <FormControl><SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Selecione" /></SelectTrigger></FormControl>
                        <SelectContent>{externalCandidates.map((candidate) => <SelectItem key={candidate.id} value={candidate.id}>{candidate.username} · {candidate.affiliatedUnitNames.join(' e ')}</SelectItem>)}</SelectContent>
                      </Select>
                      <FormMessage className="text-[11px]" />
                    </FormItem>
                  )} />
                ) : null}
                {selectedExternal ? (
                  <div className="rounded-lg border border-border bg-background px-3 py-2">
                    <p className="text-xs font-bold text-foreground">{selectedExternal.username}</p>
                    <p className="text-[11px] text-muted-foreground">{selectedExternal.affiliatedUnitNames.length
                      ? `${selectedExternal.affiliatedUnitNames.length === 1 ? 'Atrelado à unidade' : 'Atrelado às unidades'} ${selectedExternal.affiliatedUnitNames.join(' e ')}`
                      : 'Confira as unidades de escala e operação no cadastro da pessoa.'}</p>
                  </div>
                ) : null}
                {candidateError ? <p role="alert" className="text-[11px] font-semibold text-destructive">{candidateError}</p> : null}
                <FormField control={form.control} name="exceptionReason" render={({ field }) => (
                  <FormItem className="space-y-2">
                    <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-muted-foreground">Motivo da cobertura</FormLabel>
                    <FormControl><textarea {...field} rows={3} placeholder="Ex.: cobertura pontual por ausência" className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs outline-hidden focus:ring-2 focus:ring-ring" /></FormControl>
                    <FormMessage className="text-[11px]" />
                  </FormItem>
                )} />
              </div>
            )}

            {!isEdit && canAssignExternal ? (
              <button
                type="button"
                onClick={() => {
                  setExternalMode((current) => !current);
                  setSelectedExternal(null);
                  setExternalCandidates([]);
                  setCandidateError(null);
                  form.setValue('userId', '');
                  form.setValue('exceptionReason', '');
                }}
                className="mt-3 text-left text-xs font-extrabold text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {externalMode ? 'Voltar para colaboradora da unidade' : 'Trazer colaborador de outra unidade'}
              </button>
            ) : null}

            {(!defaultDate || isEdit) && (
              <FormField control={form.control} name="date" render={({ field }) => (
                <FormItem className="mt-[15px] space-y-2">
                  <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Data</FormLabel>
                  <FormControl><Input type="date" className="h-9 rounded-[9px] border-[#e3e9f1] bg-white px-2.5 text-xs font-bold text-[#334155] focus-visible:ring-2 focus-visible:ring-[#0ea5e9] focus-visible:ring-offset-0" {...field} /></FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )} />
            )}

            {!unitLocked && (
              <FormField control={form.control} name="unitId" render={({ field }) => (
                <FormItem className="mt-[15px] space-y-2">
                  <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Unidade</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl><SelectTrigger className="h-9 rounded-[9px] border-[#e3e9f1] bg-white px-2.5 text-xs font-bold text-[#334155] focus:ring-2 focus:ring-[#0ea5e9] focus:ring-offset-0"><SelectValue placeholder="Selecione a unidade" /></SelectTrigger></FormControl>
                    <SelectContent className="rounded-[11px] border-[#e3e9f1] text-xs shadow-[0_22px_44px_-24px_rgba(15,23,42,0.5)]">
                      {activeOperationalUnits(units).map(u => (
                        <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )} />
            )}

            <FormField control={form.control} name="shiftDefinitionId" render={({ field }) => (
              <FormItem className="mt-[15px] space-y-2">
                <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Turno</FormLabel>
                <Select
                  value={field.value || '__none__'}
                  onValueChange={v => handleDefinitionChange(v === '__none__' ? '' : v)}
                >
                  <FormControl><SelectTrigger className="h-9 rounded-[9px] border-[#e3e9f1] bg-white px-2.5 text-xs font-bold text-[#334155] focus:ring-2 focus:ring-[#0ea5e9] focus:ring-offset-0"><SelectValue placeholder="Selecionar turno" /></SelectTrigger></FormControl>
                  <SelectContent className="rounded-[11px] border-[#e3e9f1] text-xs shadow-[0_22px_44px_-24px_rgba(15,23,42,0.5)]">
                    <SelectItem value="__none__">— Manual —</SelectItem>
                    {(activeUnitIdForDefs
                      ? shiftDefinitions.filter(d => shiftDefinitionMatchesUnit(d, activeUnitIdForDefs))
                      : shiftDefinitions
                    ).filter((definition) => definition.isArchived !== true || definition.id === field.value
                    ).map(def => (
                      <SelectItem key={def.id} value={def.id}>
                        {def.name} ({def.startTime}–{def.endTime})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage className="text-[11px]" />
              </FormItem>
            )} />

            <div className="mt-[15px] grid grid-cols-2 gap-3">
              <FormField control={form.control} name="startTime" render={({ field }) => (
                <FormItem className="space-y-2">
                  <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Início</FormLabel>
                  <FormControl><Input type="time" readOnly={hasSelectedShiftDefinition} aria-readonly={hasSelectedShiftDefinition} title={hasSelectedShiftDefinition ? 'O horário é definido pelo turno selecionado.' : undefined} className={cn('h-9 rounded-[9px] border-[#e3e9f1] bg-white px-2.5 text-xs font-bold text-[#334155] focus-visible:ring-2 focus-visible:ring-[#0ea5e9] focus-visible:ring-offset-0', hasSelectedShiftDefinition && 'cursor-not-allowed bg-[#f8fafc] text-[#64748b]')} {...field} /></FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )} />
              <FormField control={form.control} name="endTime" render={({ field }) => (
                <FormItem className="space-y-2">
                  <FormLabel className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Fim</FormLabel>
                  <FormControl><Input type="time" readOnly={hasSelectedShiftDefinition} aria-readonly={hasSelectedShiftDefinition} title={hasSelectedShiftDefinition ? 'O horário é definido pelo turno selecionado.' : undefined} className={cn('h-9 rounded-[9px] border-[#e3e9f1] bg-white px-2.5 text-xs font-bold text-[#334155] focus-visible:ring-2 focus-visible:ring-[#0ea5e9] focus-visible:ring-offset-0', hasSelectedShiftDefinition && 'cursor-not-allowed bg-[#f8fafc] text-[#64748b]')} {...field} /></FormControl>
                  <FormMessage className="text-[11px]" />
                </FormItem>
              )} />
            </div>

            {!hasSelectedShiftDefinition && (
              <fieldset className="mt-4 space-y-2 rounded-md border p-3">
                <legend className="px-1 text-xs font-semibold">Apuração do turno manual</legend>
                {linkedDay && (
                  <p className="text-xs text-ds-ink-muted">
                    Jornada do dia já iniciada em {units.find((unit) => unit.id === linkedPeriod?.unitId)?.name ?? 'outra unidade'}.
                  </p>
                )}
                <Select disabled={Boolean(linkedDay)} value={(linkedDay ?? manualDay)?.mode ?? 'journey'} onValueChange={(mode) => {
                  const expectedBreakMinutes = manualDay?.expectedBreakMinutes ?? 0;
                  form.setValue('manualDay', mode === 'fixed' ? { mode, expectedBreakMinutes }
                    : mode === 'flexible' ? { mode, expectedWorkMinutes: 480, expectedBreakMinutes } : null);
                }}>
                  <SelectTrigger aria-label="Regime do turno manual"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="journey">Usar jornada vigente</SelectItem>
                    <SelectItem value="fixed">Fixo</SelectItem>
                    <SelectItem value="flexible">Flexível</SelectItem>
                  </SelectContent>
                </Select>
                {linkedDay && <p className="text-xs">Intervalo no dia: {linkedDay.expectedBreakMinutes} min.{linkedDay.mode === 'flexible' ? ` Carga líquida: ${linkedDay.expectedWorkMinutes} min.` : ''}</p>}
                {!linkedDay && manualDay && (
                  <label className="block text-xs">Intervalo previsto no dia, em minutos
                    <Input type="number" min={0} max={480} value={manualDay.expectedBreakMinutes}
                      onChange={(event) => form.setValue('manualDay', { ...manualDay, expectedBreakMinutes: event.target.valueAsNumber })} />
                  </label>
                )}
                {!linkedDay && manualDay?.mode === 'flexible' && (
                  <label className="block text-xs">Carga líquida esperada no dia, em minutos
                    <Input type="number" min={1} max={1439} value={manualDay.expectedWorkMinutes}
                      onChange={(event) => form.setValue('manualDay', { ...manualDay, expectedWorkMinutes: event.target.valueAsNumber })} />
                  </label>
                )}
                {(linkedDay ?? manualDay) && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs">Início do intervalo neste período
                      <Input type="time" {...form.register('manualBreakStart')} />
                    </label>
                    <label className="block text-xs">Fim do intervalo neste período
                      <Input type="time" {...form.register('manualBreakEnd')} />
                    </label>
                  </div>
                )}
                {(linkedDay ?? manualDay) && (
                  <>
                    {splitReview && (
                      <div className="space-y-1 text-xs">
                        <ol className="list-decimal pl-5">
                          {splitReview.segments.map((segment) => (
                            <li key={segment.id}>
                              {(relatedUnits ?? units).find((unit) => unit.id === segment.unitId)?.name ?? 'Unidade não informada'}
                              {' · '}{segment.startTime || '—'}–{segment.endTime || '—'}
                            </li>
                          ))}
                        </ol>
                        {splitReview.issues.length === 0 && (
                          <p>{splitReview.journeyMinutes} min de jornada
                            {' · '}{splitReview.breakMinutes} min de pausa</p>
                        )}
                        {splitReview.changes.some(({ minutes }) => minutes === 0) &&
                          <p className="text-amber-700">Sem janela para a troca de unidade.</p>}
                        {splitReview.segments.map((segment, index) => splitReview.issues
                          .filter((issue) => issue.segmentId === segment.id)
                          .map((issue) => <p key={`${segment.id}:${issue.code}`}>Trecho {index + 1}. {issue.message}</p>))}
                      </div>
                    )}
                    <p className="text-xs text-ds-ink-muted">
                      A escala fica em rascunho enquanto houver um período com esta configuração.
                    </p>
                    {isEdit && shift?.manualDay && (
                      <Button type="button" variant="outline" size="sm" onClick={() => {
                        setDetachManualDay(true);
                        form.setValue('manualDay', null);
                        form.setValue('manualBreakStart', '');
                        form.setValue('manualBreakEnd', '');
                      }}>Remover configuração manual</Button>
                    )}
                  </>
                )}
              </fieldset>
            )}

            {vacationConflict && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div>
                  <p className="font-semibold">Colaborador(a) em férias nesta data.</p>
                  <p>Período aprovado: {formatVacationPeriod(vacationConflict)}.</p>
                </div>
              </div>
            )}

            <DialogFooter className="mt-6! flex! flex-row! items-center! justify-between! gap-3 sm:justify-between! sm:space-x-0!">
          {onEditJourney && <Button type="button" variant="outline" onClick={onEditJourney}>Editar jornada do dia</Button>}
              {isEdit && shift && onDelete ? (
                <Button type="button" variant="outline" onClick={() => onDelete(shift)} className="h-[34px] rounded-[10px] border-[#fbd0da] px-[13px] text-[12.5px] font-extrabold text-[#be123c] hover:border-[#f7a9bc] hover:bg-[#fef2f4] hover:text-[#be123c]">
                  Remover
                </Button>
              ) : <span />}
              <div className="ml-auto flex justify-end gap-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="h-[34px] rounded-[10px] border-[#e6ebf2] px-3.5 text-[12.5px] font-extrabold text-[#475569] hover:bg-[#f8fafc]">Fechar</Button>
              <Button type="submit" disabled={form.formState.isSubmitting || !!vacationConflict} className="h-[34px] rounded-[10px] bg-[#db2777] px-4 text-[12.5px] font-extrabold text-white hover:bg-[#be185d]">
                {form.formState.isSubmitting ? 'Salvando...' : isEdit ? 'Salvar alterações' : 'Salvar turno'}
              </Button>
              </div>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** Escolha da pessoa para adicionar o DSR ao rascunho ou abrir um pedido de ausência. */
function ManualDayOffDialog({
  open,
  onOpenChange,
  date,
  unit,
  users,
  onConfirm,
  mode = 'dsr',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  date: string;
  unit?: DPUnit;
  users: User[];
  onConfirm: (userId: string) => Promise<boolean>;
  mode?: 'dsr' | 'absence';
}) {
  const absence = mode === 'absence';
  const [userId, setUserId] = useState('');
  const [submitting, setSubmitting] = useState(false);

  React.useEffect(() => {
    if (open) setUserId('');
  }, [open]);

  async function handleConfirm() {
    if (!userId) return;
    setSubmitting(true);
    try {
      const success = await onConfirm(userId);
      if (success) onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !submitting && onOpenChange(nextOpen)}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{absence ? 'Lançar ausência' : 'Adicionar DSR ao rascunho'}</DialogTitle>
          <DialogDescription>
            {absence
              ? 'Escolha a pessoa e preencha o tipo de ausência em seguida. O efeito no ponto vem da configuração do tipo.'
              : 'O DSR ficará no rascunho e será enviado ao Bizneo após a publicação da escala.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
            <p className="font-medium">
              {date ? format(parseISO(date), "dd 'de' MMMM 'de' yyyy", { locale: ptBR }) : 'Data não informada'}
            </p>
            <p className="text-xs text-muted-foreground">{unit?.name ?? 'Unidade não informada'}</p>
          </div>

          <div className="space-y-1.5">
            <Label>Colaboradora</Label>
            <Select value={userId} onValueChange={setUserId} disabled={submitting}>
              <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
              <SelectContent>
                {users.map((item) => (
                  <SelectItem key={item.id} value={item.id} disabled={!absence && !item.registrationIdBizneo}>
                    {item.username}{absence || item.registrationIdBizneo ? '' : ' — sem vínculo Bizneo'}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <p className="text-xs text-muted-foreground">
            {absence
              ? 'Abono, atestado, falta e débito no banco são tipos de ausência; o DSR é lançado à parte.'
              : 'Se houver um turno para a pessoa nesse dia, remova ou substitua o turno no rascunho antes de adicionar o DSR.'}
          </p>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" disabled={!userId || submitting} onClick={() => void handleConfirm()}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {absence ? 'Continuar' : 'Adicionar ao rascunho'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Um botão por dia: o operador escolhe o que lançar (turno, DSR ou ausência), em vez de procurar botões separados. */
function DayLaunchMenu({ canShift, canDayOff, canAbsence, onShift, onJourney, onDayOff, onAbsence, onDiarist, closed, onSetClosed }: {
  canShift: boolean; canDayOff: boolean; canAbsence: boolean; onShift: () => void; onDayOff: () => void; onAbsence: () => void;
  closed?: boolean; onSetClosed?: () => void; onJourney?: () => void; onDiarist?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const pick = (action: () => void) => () => { setOpen(false); action(); };
  const item = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-semibold text-foreground hover:bg-muted';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border/50 px-2 py-1.5 text-xs text-muted-foreground/60 transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary/70"
        >
          <Plus className="h-3 w-3 shrink-0" />
          <span>Lançar no dia</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-1" align="start">
        {canShift ? <button type="button" className={item} onClick={pick(onShift)}><Clock3 className="h-3.5 w-3.5" />Turno</button> : null}
        {canShift && onJourney ? <button type="button" className={item} onClick={pick(onJourney)}>Jornada manual</button> : null}
        {canDayOff ? <button type="button" className={item} onClick={pick(onDayOff)}><CalendarOff className="h-3.5 w-3.5" />DSR</button> : null}
        {canAbsence ? <button type="button" className={item} onClick={pick(onAbsence)}><CalendarDays className="h-3.5 w-3.5" />Ausência</button> : null}
        {onDiarist && <button type="button" className={item} onClick={pick(onDiarist)}>Cobertura por diarista</button>}
        {onSetClosed && <button type="button" className={item} onClick={pick(onSetClosed)}>
          {closed ? 'Reabrir unidade neste dia' : 'Marcar unidade como fechada'}
        </button>}
      </PopoverContent>
    </Popover>
  );
}

// ─── Shift Card ───────────────────────────────────────────────────────────────

interface ShiftCardProps {
  splitJourney?: boolean;
  shift: DPShift;
  originUnitName?: string;
  vacationConflict?: DPVacationRecord | null;
  userName: string;
  userAvatar?: string;
  userColor?: string;
  shiftDef?: DPShiftDefinition;
  canEdit: boolean;
  maxConsecutiveWorkDays?: number;
  selectionMode?: boolean;
  selected?: boolean;
  onSelect?: (shift: DPShift) => void;
  onEdit: (shift: DPShift) => void;
  onDelete: (shift: DPShift) => void;
}

function ShiftCard({
  shift,
  splitJourney,
  originUnitName,
  vacationConflict,
  userName,
  userAvatar,
  userColor,
  shiftDef,
  canEdit,
  maxConsecutiveWorkDays,
  selectionMode,
  selected,
  onSelect,
  onEdit,
  onDelete,
}: ShiftCardProps) {
  const accentColor = getUserColor(shift.userId, userColor);
  const hasVisibleConflict = shift.hasConflict || !!vacationConflict;
  const vacationPeriod = vacationConflict ? formatVacationPeriod(vacationConflict) : null;
  const regime = shift.manualDay?.mode === 'flexible' ? 'Flexível' : 'Fixo';
  const shiftLabel = shift.manualOrder != null ? `Trecho ${shift.manualOrder + 1} · ${regime}`
    : splitJourney ? 'Jornada dividida' : shiftDef?.name?.trim() || 'Turno manual';
  const periodLabel = shift.manualOrder != null && shift.manualDay?.mode === 'flexible'
    ? `${shift.manualDay.expectedWorkMinutes} min${shift.startTime && shift.endTime ? ` · Janela ${shift.startTime}–${shift.endTime}` : ''}`
    : `${shift.startTime}–${shift.endTime}`;
  const externalCoverage = shift.assignmentKind === 'external_coverage';
  const cardDetails = `${userName} · ${shiftLabel} · ${periodLabel}${externalCoverage ? ` · Cobertura externa${originUnitName ? ` de ${originUnitName}` : ''}, não participa das metas` : ''}${vacationPeriod ? ` · Conflito: férias aprovadas de ${vacationPeriod}` : ''}`;
  return (
    <div
      role={selectionMode ? 'button' : 'group'}
      aria-label={cardDetails}
      tabIndex={selectionMode ? 0 : undefined}
      onClick={selectionMode ? () => onSelect?.(shift) : undefined}
      onKeyDown={selectionMode ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect?.(shift);
        }
      } : undefined}
      className={cn(
        'group relative flex min-w-0 items-center gap-1.5 rounded-lg border border-l-[3px] px-1.5 py-1 text-[11px] transition-colors',
        hasVisibleConflict
          ? 'bg-destructive/10 border-destructive/20'
          : 'bg-card border-border hover:bg-muted/30',
        selectionMode && 'cursor-pointer',
        selected && 'ring-2 ring-primary bg-primary/5 border-primary/30'
      )}
      style={hasVisibleConflict ? undefined : { borderLeftColor: accentColor }}
      title={cardDetails}
    >
      <Avatar className="h-5 w-5 shrink-0">
        <AvatarImage src={userAvatar} />
        <AvatarFallback className="text-[9px] font-semibold">
          {initials(userName)}
        </AvatarFallback>
      </Avatar>

      <div className="flex-1 min-w-0">
        <p className="font-semibold truncate text-foreground leading-tight">{userName}</p>
        <p className="mt-px whitespace-normal wrap-break-word text-[9px] font-bold uppercase leading-[11px] tracking-[0.01em] text-muted-foreground">
          {shiftLabel}
        </p>
        {externalCoverage ? <p className="mt-0.5 text-[8.5px] font-extrabold uppercase leading-[10px] text-primary">Cobertura externa{originUnitName ? ` · origem: ${originUnitName}` : ''} · não participa das metas</p> : null}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {selectionMode && (
          <span className={cn(
            'rounded-full border px-1.5 py-0.5 text-[10px] font-semibold',
            selected
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border text-muted-foreground'
          )}>
            {selected ? 'Selecionado' : 'Selecionar'}
          </span>
        )}
        {vacationConflict && (
          <span className="rounded bg-destructive/15 px-1.5 py-0.5 text-[10px] font-bold text-destructive">
            Férias
          </span>
        )}
        {hasVisibleConflict && (
          <AlertTriangle className="h-3.5 w-3.5 text-destructive" />
        )}
        {shift.consecutiveDayCount && shift.consecutiveDayCount >= 1 && (
          <StreakRing count={shift.consecutiveDayCount} maxAllowed={maxConsecutiveWorkDays ?? shift.journeyResolution?.maxConsecutiveWorkDays ?? 6} />
        )}
      </div>

      {canEdit && !selectionMode && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-end gap-0.5 rounded-lg bg-background/90 pr-1.5 opacity-0 transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
          <button type="button" aria-label={`Editar turno de ${userName}`} onClick={() => onEdit(shift)} className="flex h-6 w-6 items-center justify-center rounded hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <Pencil className="h-3 w-3" />
          </button>
          <button type="button" aria-label={`Remover turno de ${userName}`} onClick={() => onDelete(shift)} className="flex h-6 w-6 items-center justify-center rounded text-destructive hover:bg-destructive/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Ghost Shift Badge ────────────────────────────────────────────────────────

function GhostShiftBadge({ shift, unitName, consecutiveDayCount, maxConsecutiveWorkDays = 6, user, vacationConflict }: {
  shift: DPShift;
  unitName: string;
  consecutiveDayCount: number;
  maxConsecutiveWorkDays?: number;
  user: { username: string; avatarUrl?: string; color?: string };
  vacationConflict?: DPVacationRecord | null;
}) {
  const color = user.color ?? getUserColor(user.username);
  const countColor = consecutiveDayCount > maxConsecutiveWorkDays
    ? 'text-destructive'
    : consecutiveDayCount >= Math.max(1, maxConsecutiveWorkDays - 1)
      ? 'text-orange-500'
      : 'text-muted-foreground/60';
  const vacationPeriod = vacationConflict ? formatVacationPeriod(vacationConflict) : null;
  return (
    <div
      className={cn(
        'inline-flex h-6 w-fit max-w-full min-w-0 items-center gap-1 rounded-[7px] border border-dashed px-1.5 py-0 self-start justify-self-start',
        vacationConflict
          ? 'border-destructive/30 bg-destructive/10'
          : 'border-muted-foreground/25 bg-muted/20',
      )}
      title={vacationPeriod
        ? `${user.username} — conflito com férias aprovadas de ${vacationPeriod}`
        : `${user.username} — ${shift.startTime}–${shift.endTime} (${unitName}) · ${consecutiveDayCount} dias consecutivos`}
    >
      <Avatar className="h-3.5 w-3.5 shrink-0">
        <AvatarImage src={user.avatarUrl} />
        <AvatarFallback style={{ background: color, fontSize: 6 }} className="text-white">
          {initials(user.username)}
        </AvatarFallback>
      </Avatar>
      <span className="max-w-20 truncate text-[9.5px] font-semibold text-muted-foreground">{user.username}</span>
      <span className="shrink-0 text-[9.5px] text-muted-foreground/60">{shift.startTime}–{shift.endTime}</span>
      {vacationConflict && (
        <span className="rounded bg-destructive/15 px-1 py-0.5 text-[8.5px] font-bold text-destructive">Férias</span>
      )}
      <span className={`shrink-0 text-[9.5px] font-bold ${countColor}`}>{consecutiveDayCount}</span>
      <span className="max-w-24 shrink truncate rounded bg-muted px-1 text-[8.5px] text-muted-foreground/70">{unitName}</span>
    </div>
  );
}

// ─── Last Sunday Badge ────────────────────────────────────────────────────────

function LastSundayBadge({ user, dateLabel }: {
  user: { username: string; avatarUrl?: string; color?: string };
  dateLabel: string;
}) {
  const color = user.color ?? getUserColor(user.username);
  return (
    <div
      className="inline-flex h-6 w-fit max-w-full min-w-0 items-center gap-1 rounded-[7px] border border-dashed border-muted-foreground/25 bg-muted/20 px-1.5 py-0 self-start justify-self-start"
      title={`${user.username} — trabalhou no domingo anterior (${dateLabel})`}
    >
      <Avatar className="h-3.5 w-3.5 shrink-0">
        <AvatarImage src={user.avatarUrl} />
        <AvatarFallback style={{ background: color, fontSize: 6 }} className="text-white">
          {initials(user.username)}
        </AvatarFallback>
      </Avatar>
      <span className="max-w-24 truncate text-[9.5px] font-semibold text-muted-foreground">{user.username}</span>
    </div>
  );
}

function DayOffBadge({
  explicit,
  shift,
  user,
  contextLabel,
  canPublish,
  canRemove,
  publishing,
  removing,
  onPublish,
  onRemove,
  conflictsWithWork = false,
}: {
  explicit: boolean;
  shift?: DPShift;
  user: { username: string; avatarUrl?: string; color?: string };
  contextLabel?: string;
  canPublish: boolean;
  canRemove: boolean;
  publishing: boolean;
  removing: boolean;
  onPublish: () => void;
  onRemove: () => void;
  conflictsWithWork?: boolean;
}) {
  const color = user.color ?? getUserColor(user.username);
  const status = shift?.bizneoSyncStatus;
  const isPublished = explicit && status === 'published';
  const isPublishing = publishing;
  const isRemoving = removing || status === 'removing';
  const removalFailed = status === 'removal_failed';
  const hasFailed = explicit && status === 'failed';
  const isPendingRetry = explicit && (status === 'publishing' || status === 'pending');
  const needsRetry = hasFailed || isPendingRetry;
  const canAction = canPublish && !isPublished && !isPublishing && !isRemoving && !removalFailed;
  const canRemoveAction = canRemove && explicit && !isPublishing && !isRemoving;
  const actionLabel = needsRetry ? 'Tentar novamente' : explicit ? 'Enviar ao Bizneo' : 'Adicionar ao rascunho';
  // Toda folga da escala é o DSR (decisão do programador, 20/10/2026); outro abono é ausência.
  let badgeLabel = 'DSR';
  if (isRemoving) badgeLabel = 'Removendo';
  else if (removalFailed) badgeLabel = 'Falha ao remover';
  else if (isPublishing) badgeLabel = 'Enviando';
  else if (!explicit) badgeLabel = canAction ? actionLabel : 'DSR previsto';
  else if (shift?.dayOffDraft) badgeLabel = 'DSR no rascunho';
  else if (isPublished) badgeLabel = 'DSR confirmado';
  else if (hasFailed) badgeLabel = 'Falha no Bizneo';
  else if (isPendingRetry) badgeLabel = 'Envio pendente';

  if (conflictsWithWork) badgeLabel = 'Conflito: também escalada';

  const badgeTone = conflictsWithWork || hasFailed || removalFailed
    ? 'border-destructive/30 bg-destructive/5 text-destructive'
    : isPendingRetry
      ? 'border-amber-300/60 bg-amber-50/70 text-amber-700 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300'
      : explicit
        ? 'border-emerald-200 bg-emerald-50/80 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-300'
        : 'border-sky-200 bg-sky-50/80 text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/20 dark:text-sky-300';
  return (
    <div
      className={cn(
        'rounded border px-2 py-1.5 min-w-0',
        badgeTone,
      )}
      title={`${user.username} — ${badgeLabel}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Avatar className="w-5 h-5 shrink-0">
          <AvatarImage src={user.avatarUrl} />
          <AvatarFallback style={{ background: color }} className="text-[8px] text-white">
            {initials(user.username)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-medium">{user.username}</p>
          {contextLabel && (
            <p className="truncate text-[9px] opacity-75">{contextLabel}</p>
          )}
        </div>
        {canAction ? (
          <button
            type="button"
            onClick={onPublish}
            className={cn(
              'ml-auto inline-flex h-6 shrink-0 items-center justify-center rounded-full border px-3 text-[10px] font-semibold transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
              hasFailed
                ? 'border-destructive/30 hover:bg-destructive/10'
                : 'border-border/60 bg-background/70 hover:bg-background',
            )}
          >
            {actionLabel}
          </button>
        ) : (
          <Badge variant="outline" className="ml-auto shrink-0 text-[10px]">
            {(isPublishing || isRemoving) && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            {badgeLabel}
          </Badge>
        )}
        {canRemoveAction && (
          <button
            type="button"
            onClick={onRemove}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-current/60 transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            aria-label={removalFailed ? `Tentar remover novamente o DSR de ${user.username}` : shift?.dayOffDraft ? `Remover DSR de ${user.username} do rascunho` : `Remover DSR de ${user.username}`}
            title={removalFailed ? 'Tentar remover novamente' : 'Remover DSR'}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}

function CoverageStatus({
  coverage,
  canEditDemand,
  onEditDemand,
}: {
  coverage: DPDailyCoverage;
  canEditDemand: boolean;
  onEditDemand?: () => void;
}) {
  if (coverage.mode === 'empty_day') return coverage.gaps.length ? (
    <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11px] font-semibold text-destructive">
      Unidade sem ninguém escalado neste dia
    </div>
  ) : null;
  if (coverage.mode === 'fixed_hours' && coverage.gaps.length === 0) return null;

  if (coverage.mode === 'on_demand' && !coverage.hasDemand) {
    return (
      <div className={cn(
        'flex items-center justify-between gap-2 rounded-lg border border-dashed px-2.5 py-2',
        coverage.hasUnplannedShifts
          ? 'border-amber-300 bg-amber-50/60 text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300'
          : 'border-border/70 bg-muted/20 text-muted-foreground',
      )}>
        <div className="flex min-w-0 items-center gap-2">
          <Clock3 className="h-3.5 w-3.5 shrink-0" />
          <p className="truncate text-[11px] font-medium">
            {coverage.hasUnplannedShifts ? 'Equipe escalada sem demanda' : 'Sem demanda'}
          </p>
        </div>
        {canEditDemand && onEditDemand ? (
          <button
            type="button"
            onClick={onEditDemand}
            className="shrink-0 text-[10px] font-semibold text-primary hover:underline"
          >
            Definir
          </button>
        ) : null}
      </div>
    );
  }

  if (coverage.mode === 'on_demand' && coverage.gaps.length === 0) {
    const ranges = coverage.windows
      .map((window) => `${window.startTime}–${window.endTime} · ${window.minimumPeople} pessoa${window.minimumPeople === 1 ? '' : 's'}`)
      .join(', ');
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-300 bg-emerald-50/60 px-2.5 py-2 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-300" title={ranges}>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold">Demanda coberta</p>
          <p className="truncate text-[10px]">{ranges}</p>
        </div>
        {canEditDemand && onEditDemand ? (
          <button type="button" onClick={onEditDemand} className="shrink-0 text-[10px] font-semibold hover:underline">
            Editar
          </button>
        ) : null}
      </div>
    );
  }

  const gaps = coverage.gaps.map((gap) => {
    const people = gap.requiredPeople === undefined
      ? ''
      : ` · ${gap.scheduledPeople ?? 0}/${gap.requiredPeople} pessoas`;
    return `${gap.startTime}–${gap.endTime}${people}`;
  }).join(', ');
  const wholeDayUncovered = coverage.mode === 'fixed_hours'
    && coverage.gaps.length === 1
    && coverage.gaps[0].startTime === coverage.startTime
    && coverage.gaps[0].endTime === coverage.endTime;
  return (
    <div
      className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-destructive"
      title={`Período sem cobertura: ${gaps}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold">
            {wholeDayUncovered ? 'Unidade sem cobertura' : 'Cobertura incompleta'}
          </p>
          <p className="truncate text-[10px]">Falta: {gaps}</p>
        </div>
      </div>
      {coverage.mode === 'on_demand' && canEditDemand && onEditDemand ? (
        <button type="button" onClick={onEditDemand} className="shrink-0 text-[10px] font-semibold hover:underline">
          Editar
        </button>
      ) : null}
    </div>
  );
}

type CoverageDemandRow = DPCoverageDemandWindow & { reason: string };

function emptyCoverageDemandRow(): CoverageDemandRow {
  return { startTime: '09:00', endTime: '18:00', minimumPeople: 1, reason: '' };
}

function CoverageDemandDialog({
  scheduleId,
  unit,
  date,
  initialWindows,
  open,
  onOpenChange,
  onSaved,
}: {
  scheduleId: string;
  unit: DPUnit;
  date: string;
  initialWindows: DPCoverageDemandWindow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (date: string, windows: DPCoverageDemandWindow[]) => void;
}) {
  const api = useAuthenticatedApi();
  const { toast } = useToast();
  const [rows, setRows] = useState<CoverageDemandRow[]>([]);
  const [saving, setSaving] = useState(false);

  React.useEffect(() => {
    if (!open) return;
    setRows(initialWindows.length > 0
      ? initialWindows.map((window) => ({ ...window, reason: window.reason ?? '' }))
      : [emptyCoverageDemandRow()]);
  }, [initialWindows, open]);

  const parsed = saveCoverageDemandsSchema.safeParse({
    unitId: unit.id,
    windows: rows.map((row) => ({ ...row, reason: row.reason.trim() || undefined })),
  });

  async function save(windows: DPCoverageDemandWindow[]) {
    if (saving) return;
    setSaving(true);
    try {
      const result = await api<{ date: string; windows: DPCoverageDemandWindow[] }>(
        `/api/dp/schedules/${encodeURIComponent(scheduleId)}/coverage-demands/${encodeURIComponent(date)}`,
        {
          method: 'PUT',
          json: { unitId: unit.id, windows },
          fallbackError: 'Falha ao salvar a demanda.',
        },
      );
      onSaved(result.date, result.windows);
      onOpenChange(false);
      toast({ title: windows.length > 0 ? 'Demanda salva.' : 'Demanda removida.' });
    } catch (caught) {
      toast({
        title: 'Não foi possível salvar a demanda.',
        description: caught instanceof Error ? caught.message : 'Tente novamente.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  }

  const formattedDate = format(parseISO(date), "EEEE, dd 'de' MMMM", { locale: ptBR });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Demanda do dia</DialogTitle>
          <DialogDescription className="capitalize">
            {unit.name} · {formattedDate}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {rows.map((row, index) => (
            <div key={`${index}-${row.startTime}`} className="grid gap-3 rounded-xl border p-3 sm:grid-cols-[105px_105px_100px_minmax(0,1fr)_auto]">
              <div className="space-y-1.5">
                <Label htmlFor={`demand-start-${index}`}>Início</Label>
                <Input
                  id={`demand-start-${index}`}
                  type="time"
                  value={row.startTime}
                  onChange={(event) => setRows((current) => current.map((item, itemIndex) => (
                    itemIndex === index ? { ...item, startTime: event.target.value } : item
                  )))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`demand-end-${index}`}>Fim</Label>
                <Input
                  id={`demand-end-${index}`}
                  type="time"
                  value={row.endTime}
                  onChange={(event) => setRows((current) => current.map((item, itemIndex) => (
                    itemIndex === index ? { ...item, endTime: event.target.value } : item
                  )))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`demand-people-${index}`}>Mínimo</Label>
                <Input
                  id={`demand-people-${index}`}
                  type="number"
                  min={1}
                  max={50}
                  value={row.minimumPeople}
                  onChange={(event) => setRows((current) => current.map((item, itemIndex) => (
                    itemIndex === index ? { ...item, minimumPeople: Number(event.target.value) } : item
                  )))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`demand-reason-${index}`}>Motivo</Label>
                <Input
                  id={`demand-reason-${index}`}
                  value={row.reason}
                  maxLength={160}
                  placeholder="Ex.: recebimento de carga"
                  onChange={(event) => setRows((current) => current.map((item, itemIndex) => (
                    itemIndex === index ? { ...item, reason: event.target.value } : item
                  )))}
                />
              </div>
              <div className="flex items-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setRows((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                  aria-label={`Remover intervalo ${index + 1}`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setRows((current) => [...current, emptyCoverageDemandRow()])}
            disabled={rows.length >= 12}
          >
            <Plus className="mr-2 h-4 w-4" />
            Adicionar intervalo
          </Button>
          {!parsed.success && rows.length > 0 ? (
            <p className="text-xs font-medium text-destructive">
              Confira os horários, a quantidade mínima e evite intervalos sobrepostos.
            </p>
          ) : null}
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={() => void save([])}
            disabled={saving || initialWindows.length === 0}
          >
            Remover demanda
          </Button>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={() => parsed.success && void save(parsed.data.windows)}
              disabled={saving || rows.length === 0 || !parsed.success}
            >
              {saving ? 'Salvando...' : 'Salvar demanda'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UnassignedBadge({ user, statusLabel = 'Sem turno neste dia' }: {
  user: { username: string; avatarUrl?: string; color?: string };
  statusLabel?: 'Sem turno neste dia' | 'Férias';
}) {
  const color = user.color ?? getUserColor(user.username);
  const isVacation = statusLabel === 'Férias';
  return (
    <div
      className={cn(
        'rounded border px-2 py-1.5',
        isVacation
          ? 'border-violet-200 bg-violet-50/70 text-violet-700 dark:border-violet-900 dark:bg-violet-950/20 dark:text-violet-300'
          : 'border-slate-200 bg-slate-50/70 text-slate-600 dark:border-slate-800 dark:bg-slate-950/20 dark:text-slate-300',
      )}
      title={`${user.username} — ${isVacation ? 'Férias aprovadas' : 'Sem turno neste dia'}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Avatar className="h-5 w-5 shrink-0">
          <AvatarImage src={user.avatarUrl} />
          <AvatarFallback style={{ background: color }} className="text-[8px] text-white">
            {initials(user.username)}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium">{user.username}</span>
        <Badge variant="outline" className="shrink-0 text-[10px] font-medium">
          {statusLabel}
        </Badge>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

interface DPScheduleEditorProps {
  schedule: DPSchedule;
  embedded?: boolean;
  onBack?: () => void;
  onPreviousMonth?: () => void;
  onNextMonth?: () => void;
  canGoNextMonth?: boolean;
}

export function DPScheduleEditor({ schedule, embedded = false, onBack, onPreviousMonth, onNextMonth, canGoNextMonth = true }: DPScheduleEditorProps) {
  const { activeUsers, permissions, updateUser, user, isDefaultAdmin, firebaseUser, viewAs } = useAuth({ directory: true });
  const { kiosks } = useKiosks();
  const {
    setSchedules,
    units,
    shiftDefinitions,
    schedules,
    calendars,
    unitsLoading,
    unitsError,
    shiftDefsLoading,
    shiftDefsError,
    schedulesLoading,
    schedulesError,
    calendarsLoading,
    calendarsError,
  } = useDP();
  const {
    shifts,
    loading,
    error: shiftsError,
    conflicts: draftConflicts,
    draftVersion,
    reload: reloadShifts,
    applyShiftsBatch,
    deleteShift: doDelete,
  } = useDPShifts(schedule.id, isDefaultAdmin || permissions.dp?.schedules?.edit === true);
  const {
    validation: journeyValidation,
    loading: journeyValidationLoading,
    error: journeyValidationError,
  } = useDPScheduleJourneyValidation(schedule.id);
  const {
    vacations,
    loading: vacationsLoading,
    error: vacationsError,
  } = useDPScheduleVacations(schedule.id);
  const { absences: scheduleAbsences, loading: absencesLoading, error: absencesError } = useDPScheduleAbsences(schedule.id);
  const { toast } = useToast();
  const [publication, setPublication] = useState<DPSchedule>(schedule);
  const [publishing, setPublishing] = useState(false);
  const [publicationGroup, setPublicationGroup] = useState<Array<{ scheduleId: string; expectedDraftVersion: number }> | null>(null);
  React.useEffect(() => { setPublication(schedule); }, [schedule]);
  React.useEffect(() => subscribeToDPScheduleShiftChanges([schedule.id], () => {
    void fetchSchedule(schedule.id).then((fresh) => {
      setPublication(fresh);
      setSchedules(schedules.map((item) => item.id === fresh.id ? fresh : item));
    }).catch(() => undefined);
  }), [schedule.id, schedules, setSchedules]);
  const publicationStatus = schedulePublicationStatus(publication);
  const hasPublishedVersion = hasPublishedScheduleVersion(publication);
  const api = useAuthenticatedApi();
  const bootstrapLoading =
    (unitsLoading && units.length === 0) ||
    (shiftDefsLoading && shiftDefinitions.length === 0);
  const blockingBootstrapError =
    (unitsError && units.length === 0 ? unitsError : null) ??
    (shiftDefsError && shiftDefinitions.length === 0 ? shiftDefsError : null);
  const ancillaryBootstrapError = schedulesError ?? calendarsError;
  const accessibleSchedules = useMemo(() => {
    if (!user) return [];
    const access = resolveUnitAccess(user, { isDefaultAdmin });
    return schedules.filter((candidate) =>
      candidate.unitId
        ? canAccessUnit(user, candidate.unitId, { isDefaultAdmin })
        : access.allUnits
    );
  }, [isDefaultAdmin, schedules, user]);

  // Calendar for holidays
  const { holidays } = useDPHolidays(schedule.calendarId ?? null);
  const holidaySet = useMemo(() => {
    const s = new Set<string>();
    holidays.forEach(h => {
      const d = h.date && typeof (h.date as any).toDate === 'function'
        ? format((h.date as any).toDate(), 'yyyy-MM-dd')
        : String(h.date);
      s.add(d);
    });
    return s;
  }, [holidays]);

  // Load previous month's schedule shifts for carry-over consecutive count + preview
  const prevPeriod = useMemo(() => {
    let prevMonth = schedule.month - 1;
    let prevYear = schedule.year;
    if (prevMonth < 1) { prevMonth = 12; prevYear--; }
    return { month: prevMonth, year: prevYear };
  }, [schedule.month, schedule.year]);

  const prevSchedule = useMemo(() => {
    const candidates = accessibleSchedules.filter(s => s.month === prevPeriod.month && s.year === prevPeriod.year);
    if (schedule.unitId) {
      return findOperationalUnitRecord(candidates, schedule.unitId, units) ?? null;
    }
    return candidates.find(s => !s.unitId) ?? candidates[0] ?? null;
  }, [accessibleSchedules, prevPeriod.month, prevPeriod.year, schedule.unitId, units]);
  const prevScheduleId = prevSchedule?.id ?? null;
  const { shifts: prevShifts } = useDPShifts(prevScheduleId);

  const prevScheduleSourceUnit = useMemo(() => {
    if (!schedule.unitId || !prevSchedule?.unitId || prevSchedule.unitId === schedule.unitId) return null;
    if (!operationalUnitIdsMatch(prevSchedule.unitId, schedule.unitId, units)) return null;
    return units.find(unit => unit.id === prevSchedule.unitId) ?? null;
  }, [prevSchedule?.unitId, schedule.unitId, units]);

  const prevSiblingIds = useMemo(() => {
    if (!schedule.unitId) return [];
    return accessibleSchedules
      .filter(s =>
        s.id !== prevScheduleId &&
        s.month === prevPeriod.month &&
        s.year === prevPeriod.year &&
        !!s.unitId &&
        !operationalUnitIdsMatch(s.unitId, schedule.unitId, units)
      )
      .map(s => s.id);
  }, [accessibleSchedules, prevPeriod.month, prevPeriod.year, prevScheduleId, schedule.unitId, units]);
  const { shifts: prevSiblingShifts } = useDPSiblingShifts(prevSiblingIds);

  // Last 7 days of previous month for preview
  const prevMonthDays = useMemo(() => {
    let prevMonth = schedule.month - 1;
    let prevYear = schedule.year;
    if (prevMonth < 1) { prevMonth = 12; prevYear--; }
    const lastDay = getDaysInMonth(new Date(prevYear, prevMonth - 1));
    const startDay = Math.max(1, lastDay - 6);
    return Array.from({ length: lastDay - startDay + 1 }, (_, i) => {
      const d = new Date(prevYear, prevMonth - 1, startDay + i);
      return {
        day: startDay + i,
        date: format(d, 'yyyy-MM-dd'),
        dow: d.getDay(),
        dowLabel: DOW_SHORT[d.getDay()],
        isPreview: true,
        prevMonth,
        prevYear,
      };
    });
  }, [schedule.month, schedule.year]);

  const scheduleUnit = schedule.unitId ? units.find((unit) => unit.id === schedule.unitId) : undefined;
  const isArchivedUnitSchedule = scheduleUnit?.isArchived === true;
  const canManageSchedule = (permissions.dp?.schedules?.edit ?? false) && !isArchivedUnitSchedule;
  const canPublishDayOff = !isArchivedUnitSchedule && (
    isDefaultAdmin
    || (
      (permissions.dp?.schedules?.view ?? false)
      && (permissions.dp?.schedules?.edit ?? false)
      && (permissions.dp?.schedules?.publishBizneo ?? false)
    )
  );
  const vacationDataReady = !vacationsLoading && !vacationsError;
  const canEdit = canManageSchedule && vacationDataReady;
  const canPublish = canManageSchedule && (isDefaultAdmin || permissions.dp?.schedules?.publish === true);

  const [journeyDialog, setJourneyDialog] = useState<{ date: string; seed?: DPShift } | null>(null);
  const [addDialog, setAddDialog] = useState<{ date: string; unitId: string } | null>(null);
  const [manualDayOffDialog, setManualDayOffDialog] = useState<{ date: string; unitId: string } | null>(null);
  // Ausência lançada pela escala: primeiro a pessoa, depois o pedido com a data já preenchida.
  const [absencePicker, setAbsencePicker] = useState<{ date: string; unitId: string } | null>(null);
  const [absenceLaunch, setAbsenceLaunch] = useState<{ date: string; userId: string } | null>(null);
  const canLaunchAbsence = canManageSchedule && (isDefaultAdmin || permissions.dp?.requests?.review === true);
  const [publishingDayOffKey, setPublishingDayOffKey] = useState<string | null>(null);
  const [removingDayOffKey, setRemovingDayOffKey] = useState<string | null>(null);
  const [dayOffRemovalTarget, setDayOffRemovalTarget] = useState<{
    shift: DPShift;
    userName: string;
    unitName: string;
  } | null>(null);
  const [editShift, setEditShift] = useState<DPShift | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DPShift | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [prevExpanded, setPrevExpanded] = useState(false);
  const [collapsedWeeks, setCollapsedWeeks] = useState<Set<number>>(() => new Set([1, 2, 3, 4, 5, 6]));
  const [bulkSelectionActive, setBulkSelectionActive] = useState(false);
  const [bulkCreateActive, setBulkCreateActive] = useState(false);
  const [bulkEditDialogOpen, setBulkEditDialogOpen] = useState(false);
  const [selectedShiftIds, setSelectedShiftIds] = useState<string[]>([]);
  const [vtDialogOpen, setVtDialogOpen] = useState(false);
  const [coverageDemands, setCoverageDemands] = useState(() => normalizeDPCoverageDemands(schedule.draftCoverageDemands ?? schedule.coverageDemands));
  const [coverageDemandDialog, setCoverageDemandDialog] = useState<{ date: string; unit: DPUnit } | null>(null);

  React.useEffect(() => {
    setCoverageDemands(normalizeDPCoverageDemands(publication.draftCoverageDemands ?? publication.coverageDemands));
  }, [publication.coverageDemands, publication.draftCoverageDemands, publication.id]);

  async function editDraftDayOff(params: { userId: string; unitId: string; date: string }, action: 'add' | 'remove') {
    const key = `${params.userId}::${params.date}`;
    if (publishingDayOffKey) return false;
    setPublishingDayOffKey(key);
    try {
      await api(`/api/dp/schedules/${encodeURIComponent(schedule.id)}/draft-shifts/day-off`, {
        method: 'PATCH',
        json: { ...params, action, expectedDraftVersion: draftVersion },
        fallbackError: 'Falha ao atualizar o DSR no rascunho.',
      });
      notifyDPScheduleShiftsChanged(schedule.id);
      toast({ title: action === 'add' ? 'DSR adicionado ao rascunho.' : 'DSR removido do rascunho.' });
      return true;
    } catch (caught) {
      toast({ title: 'Não foi possível atualizar o DSR no rascunho.',
        description: caught instanceof Error ? caught.message : 'Tente novamente.', variant: 'destructive' });
      return false;
    } finally {
      setPublishingDayOffKey(null);
    }
  }

  async function handlePublishDayOff(params: {
    scheduleId?: string;
    userId: string;
    unitId: string;
    date: string;
    source: 'predicted' | 'manual' | 'retry';
  }) {
    const key = `${params.userId}::${params.date}`;
    if (publishingDayOffKey) return false;
    setPublishingDayOffKey(key);
    try {
      const result = await api<PublishDayOffResult>(
        `/api/dp/schedules/${encodeURIComponent(params.scheduleId ?? schedule.id)}/day-offs`,
        {
          method: 'POST',
          json: params,
          fallbackError: 'Falha ao publicar o DSR.',
        },
      );
      toast({
        title: result.alreadyPublished ? 'DSR já confirmado.' : 'DSR confirmado.',
        description: 'O Bizneo reconheceu o dia como folga.',
      });
      notifyDPScheduleShiftsChanged(params.scheduleId ?? schedule.id);
      return true;
    } catch (caught) {
      toast({
        title: 'Não foi possível publicar o DSR.',
        description: caught instanceof Error ? caught.message : 'Tente novamente.',
        variant: 'destructive',
      });
      return false;
    } finally {
      setPublishingDayOffKey(null);
    }
  }

  async function confirmDayOffRemoval() {
    if (!dayOffRemovalTarget || removingDayOffKey) return;
    const { shift } = dayOffRemovalTarget;
    const key = `${shift.userId}::${shift.date}`;
    setRemovingDayOffKey(key);
    try {
      const result = await api<RemoveDayOffResult>(
        `/api/dp/schedules/${encodeURIComponent(shift.scheduleId)}/day-offs`,
        {
          method: 'DELETE',
          json: {
            shiftId: shift.id,
            userId: shift.userId,
            unitId: shift.unitId,
            date: shift.date,
          },
          fallbackError: 'Falha ao remover o DSR.',
        },
      );
      toast({
        title: result.alreadyRemoved ? 'DSR já removido.' : 'DSR removido.',
        description: 'O Bizneo e o Coala One foram atualizados.',
      });
      notifyDPScheduleShiftsChanged(shift.scheduleId);
      setDayOffRemovalTarget(null);
    } catch (caught) {
      toast({
        title: 'Não foi possível remover o DSR.',
        description: caught instanceof Error ? caught.message : 'Tente novamente.',
        variant: 'destructive',
      });
      setDayOffRemovalTarget(null);
    } finally {
      setRemovingDayOffKey(null);
    }
  }

  async function handlePublish(confirmedGroup?: NonNullable<typeof publicationGroup>) {
    if (!canPublish || publishing) return;
    setPublishing(true);
    try {
      const targets = confirmedGroup ?? [];
      if (!confirmedGroup) {
        const scheduleIds = new Set([schedule.id]);
        for (const id of scheduleIds) {
          const draft = await fetchDraftScheduleShifts(id);
          if (draft.conflicts.length) throw new Error('Há conflitos em um dos rascunhos vinculados. Resolva-os antes de publicar.');
          targets.push({ scheduleId: id, expectedDraftVersion: draft.draftVersion });
          for (const linkedId of draft.linkedScheduleIds ?? []) scheduleIds.add(linkedId);
          if (scheduleIds.size > 10) throw new Error('Há escalas demais vinculadas para publicar em conjunto.');
        }
        if (targets.length > 1) {
          setPublicationGroup(targets);
          return;
        }
      }
      const [primary, ...companions] = targets;
      const result = await publishDraftSchedule(primary.scheduleId, primary.expectedDraftVersion, companions);
      const publishedIds = result.publishedScheduleIds ?? [primary.scheduleId];
      const snapshots = await Promise.all(publishedIds.map((id) => fetchSchedule(id)));
      const fresh = new Map(snapshots.map((item) => [item.id, item]));
      setPublication(fresh.get(schedule.id) ?? publication);
      setSchedules(useDPStore.getState().schedules.map((item) => fresh.get(item.id) ?? item));
      await reloadShifts();
      publishedIds.forEach(notifyDPScheduleShiftsChanged);
      toast({ title: publishedIds.length > 1 ? 'Escalas publicadas em conjunto.' : 'Escala publicada.',
        description: result.dayOffSyncCount ? 'Os DSRs desta publicação serão enviados ao Bizneo.' : undefined });
    } catch (caught) {
      toast({ title: 'Não foi possível publicar a escala.', description: caught instanceof Error ? caught.message : 'Tente novamente.', variant: 'destructive' });
    } finally {
      if (confirmedGroup) setPublicationGroup(null);
      setPublishing(false);
    }
  }

  async function handleDiscardConflicts() {
    if (!canEdit || !draftConflicts.length) return;
    try {
      const result = await discardDraftConflicts(schedule.id, draftVersion);
      await reloadShifts();
      toast({ title: `${result.discarded} alteração(ões) conflitante(s) descartada(s).`,
        description: result.remaining ? 'Ainda há conflitos. Repita a resolução após revisar a escala.' : 'As alterações operacionais foram preservadas.' });
    } catch (caught) {
      toast({ title: 'Não foi possível resolver os conflitos.', description: caught instanceof Error ? caught.message : 'Atualize a escala.', variant: 'destructive' });
    }
  }

  function toggleSelectedShift(shiftId: string) {
    setSelectedShiftIds((prev) => (
      prev.includes(shiftId)
        ? prev.filter((item) => item !== shiftId)
        : [...prev, shiftId]
    ));
  }

  function resetBulkSelection() {
    setBulkSelectionActive(false);
    setBulkEditDialogOpen(false);
    setSelectedShiftIds([]);
  }

  function resetBulkCreate() {
    setBulkCreateActive(false);
  }

  React.useEffect(() => {
    setSelectedShiftIds((prev) => {
      const availableIds = new Set(shifts.filter(isWorkShift).map((shift) => shift.id));
      const next = prev.filter((id) => availableIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [shifts]);

  // Filters
  const [unitFilter, setUnitFilter] = useState<string>('__all__');
  const [userFilter, setUserFilter] = useState<string>('__all__');
  const [weekFilter, setWeekFilter] = useState<string>('__all__');
  const [onlyAlerts, setOnlyAlerts] = useState(false);

  // Days in this month
  const days = useMemo(() => {
    const count = getDaysInMonth(new Date(schedule.year, schedule.month - 1));
    return Array.from({ length: count }, (_, i) => {
      const date = new Date(schedule.year, schedule.month - 1, i + 1);
      return {
        day: i + 1,
        date: format(date, 'yyyy-MM-dd'),
        dow: date.getDay(),
        dowLabel: DOW_SHORT[date.getDay()],
        isToday: isToday(date),
        week: weekOfMonth(schedule.year, schedule.month, i + 1),
      };
    });
  }, [schedule.year, schedule.month]);

  const monthWeeks = useMemo(
    () => Array.from(new Set(days.map((d) => d.week))).sort((a, b) => a - b),
    [days],
  );
  const visibleDays = useMemo(
    () => (weekFilter === '__all__' ? days : days.filter((d) => String(d.week) === weekFilter)),
    [days, weekFilter],
  );

  // Per-unit mode flag (must come before activeUnits)
  const isPerUnit = !!schedule.unitId;

  // All units (from config or derived from shifts)
  const allUnits = useMemo(() => {
    if (units.length > 0) return units;
    const seen = new Map<string, string>();
    shifts.forEach(s => { if (!seen.has(s.unitId)) seen.set(s.unitId, s.unitId); });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name } as DPUnit));
  }, [units, shifts]);
  const accessibleUnits = useMemo(
    () => user ? filterUnitsByAccess(allUnits, user, { isDefaultAdmin }) : [],
    [allUnits, isDefaultAdmin, user],
  );

  // In per-unit mode, always show only the schedule's own unit
  const activeUnits = useMemo(() => {
    if (isPerUnit && schedule.unitId) {
      const own = accessibleUnits.find(u => u.id === schedule.unitId);
      return own ? [own] : [];
    }
    return unitFilter === '__all__' ? accessibleUnits : accessibleUnits.filter(u => u.id === unitFilter);
  }, [isPerUnit, schedule.unitId, accessibleUnits, unitFilter]);

  const canReadDiaristCoverage = !viewAs && (isDefaultAdmin || permissions.dp?.schedules?.view === true);
  const canPublishDiaristCoverage = canReadDiaristCoverage && (isDefaultAdmin
    || (permissions.dp?.schedules?.edit === true && permissions.dp?.schedules?.publish === true));
  const canManageDiaristDirectory = mayManageDiaristDirectory(user, permissions, isDefaultAdmin, viewAs);
  const [diaristTarget, setDiaristTarget] = useState<DiaristCoverageTarget | null>(null);
  const diaristSchedulesByUnit = useMemo(() => {
    const result = new Map<string, string>();
    if (!canReadDiaristCoverage) return result;
    for (const unit of activeUnits) {
      const target = schedule.unitId === unit.id ? schedule : accessibleSchedules.find(candidate =>
        candidate.unitId === unit.id && candidate.year === schedule.year && candidate.month === schedule.month);
      if (target) result.set(unit.id, target.id);
    }
    return result;
  }, [accessibleSchedules, activeUnits, canReadDiaristCoverage, schedule]);
  const diaristScheduleKey = JSON.stringify([...diaristSchedulesByUnit.values()].sort());
  const {
    pages: diaristPages, coverages: diaristCoverages, loading: diaristCoverageLoading,
    failed: diaristCoverageFailed, incomplete: diaristCoverageIncomplete, hasMore: hasMoreDiaristCoverages,
    loadMore: loadMoreDiaristCoverages, applyChanges: applyDiaristCoverageChanges,
  } = useScheduleDiaristCoverages(diaristScheduleKey);
  const diaristCoveragesByCell = useMemo(() => {
    const rows = new Map<string, DiaristCoverage[]>();
    for (const item of diaristCoverages) {
      const key = `${item.date}::${item.unitId}`;
      const existing = rows.get(key) ?? [];
      existing.push(item);
      rows.set(key, existing);
    }
    return rows;
  }, [diaristCoverages]);
  const diaristTodayByUnit = useMemo(() => new Map(activeUnits.map(unit => [
    unit.id, repPDateInZone(diaristTimeZone(unit.timeZone)),
  ])), [activeUnits]);

  // Shift definition lookup
  const defMap = useMemo(() => {
    const m = new Map<string, DPShiftDefinition>();
    shiftDefinitions.forEach(d => m.set(d.id, d));
    return m;
  }, [shiftDefinitions]);

  const operationalUsers = useMemo(() =>
    activeUsers.filter(u => isWorkforceEmploymentRelationship(u.employmentRelationshipType)),
    [activeUsers]
  );
  const usersOfUnit = useCallback((unitId: string | undefined, date?: string) => {
    if (!unitId) return operationalUsers;
    const linked = operationalUsers.filter((candidate) => userMatchesDPUnit(candidate, unitId, units, kiosks, date));
    return linked.length > 0 ? linked : operationalUsers;
  }, [kiosks, operationalUsers, units]);
  const manualDayOffUsers = useMemo(() => usersOfUnit(manualDayOffDialog?.unitId), [manualDayOffDialog?.unitId, usersOfUnit]);
  const absencePickerUsers = useMemo(() => usersOfUnit(absencePicker?.unitId), [absencePicker?.unitId, usersOfUnit]);

  // User lookup map
  const userMap = useMemo(() => {
    const m = new Map<string, { username: string; avatarUrl?: string; color?: string }>();
    operationalUsers.forEach(u => m.set(u.id, { username: u.username, avatarUrl: u.avatarUrl, color: u.color }));
    return m;
  }, [operationalUsers]);

  // A versão publicada preserva os dados de pessoas capturados na publicação.
  const effectiveUserMap = useMemo(() => {
    if (hasPublishedVersion && schedule.snapshot?.users) {
      return new Map(Object.entries(schedule.snapshot.users));
    }
    return userMap;
  }, [hasPublishedVersion, schedule.snapshot, userMap]);

  const selectedBulkShifts = useMemo(() => {
    const selectedSet = new Set(selectedShiftIds);
    return shifts
      .filter((shift) => selectedSet.has(shift.id) && isWorkShift(shift))
      .map((shift) => ({
        shift,
        userName: effectiveUserMap.get(shift.userId)?.username ?? 'Desconhecido',
        unitName: units.find((unit) => unit.id === shift.unitId)?.name ?? shift.unitId,
      }));
  }, [selectedShiftIds, shifts, effectiveUserMap, units]);

  const bulkPeople = useMemo(() => {
    if (!schedule.unitId) return operationalUsers;
    const linked = operationalUsers.filter((candidate) => (
      days.some((day) => userMatchesDPUnit(candidate, schedule.unitId, units, kiosks, day.date))
    ));
    return linked.length > 0 ? linked : operationalUsers;
  }, [days, kiosks, operationalUsers, schedule.unitId, units]);

  // ── Per-unit mode: sibling schedules (same month/year, different unitId) ──
  const siblingIds = useMemo(() => {
    if (!isPerUnit || !schedule.unitId) return [];
    return accessibleSchedules
      .filter(s =>
        s.id !== schedule.id &&
        s.month === schedule.month &&
        s.year === schedule.year &&
        s.unitId &&
        !operationalUnitIdsMatch(s.unitId, schedule.unitId, units)
      )
      .map(s => s.id);
  }, [accessibleSchedules, isPerUnit, schedule.id, schedule.month, schedule.year, schedule.unitId, units]);

  const journeySchedules = useMemo(() => {
    if (!isPerUnit) return [];
    const ids = new Set([schedule.id, ...siblingIds]);
    return accessibleSchedules.flatMap((item) => {
      const unit = accessibleUnits.find((candidate) => candidate.id === item.unitId);
      return ids.has(item.id) && unit && !unit.isArchived ? [{ id: item.id, unitId: unit.id, name: unit.name }] : [];
    });
  }, [accessibleSchedules, accessibleUnits, isPerUnit, schedule.id, siblingIds]);

  const { shifts: siblingShifts } = useDPSiblingShifts(siblingIds, canManageSchedule || (isDefaultAdmin && !isArchivedUnitSchedule));
  const workShifts = useMemo(() => shifts.filter(isWorkShift), [shifts]);
  const dayOffShifts = useMemo(() => shifts.filter(isDayOffShift), [shifts]);
  const prevWorkShifts = useMemo(() => prevShifts.filter(isWorkShift), [prevShifts]);
  const prevSiblingWorkShifts = useMemo(() => prevSiblingShifts.filter(isWorkShift), [prevSiblingShifts]);
  const siblingWorkShifts = useMemo(() => siblingShifts.filter(isWorkShift), [siblingShifts]);
  const siblingDayOffShifts = useMemo(() => siblingShifts.filter(isDayOffShift), [siblingShifts]);
  const visibleDayOffShifts = useMemo(
    () => isPerUnit ? [...dayOffShifts, ...siblingDayOffShifts] : dayOffShifts,
    [dayOffShifts, isPerUnit, siblingDayOffShifts],
  );
  const dayOffOccupied = useMemo(() => {
    const occupied = new Map<string, Set<string>>();
    visibleDayOffShifts.forEach((shift) => {
      if (!occupied.has(shift.userId)) occupied.set(shift.userId, new Set());
      occupied.get(shift.userId)!.add(shift.date);
    });
    return occupied;
  }, [visibleDayOffShifts]);
  const workDayOffConflictShiftIds = useMemo(
    () => buildWorkDayOffConflictShiftIds([
      ...workShifts,
      ...visibleDayOffShifts,
      ...(isPerUnit ? siblingWorkShifts : []),
    ]),
    [isPerUnit, siblingWorkShifts, visibleDayOffShifts, workShifts],
  );
  const workDayOffConflictKeys = useMemo(
    () => buildWorkDayOffConflictKeys([
      ...workShifts,
      ...visibleDayOffShifts,
      ...(isPerUnit ? siblingWorkShifts : []),
    ]),
    [isPerUnit, siblingWorkShifts, visibleDayOffShifts, workShifts],
  );
  const approvedVacationIndex = useMemo(
    () => buildApprovedVacationIndex(vacations),
    [vacations],
  );
  const vacationDatesByUser = useMemo(() => {
    const datesByUser = new Map<string, Set<string>>();
    bulkPeople.forEach((candidate) => {
      const dates = days
        .filter(({ date }) => !!findApprovedVacationInIndex(approvedVacationIndex, candidate.id, date))
        .map(({ date }) => date);
      if (dates.length > 0) datesByUser.set(candidate.id, new Set(dates));
    });
    return datesByUser;
  }, [approvedVacationIndex, bulkPeople, days]);

  const vacationConflictByShiftId = useMemo(() => {
    const conflicts = new Map<string, DPVacationRecord>();
    [...prevWorkShifts, ...workShifts, ...siblingWorkShifts].forEach((shift) => {
      const vacation = findApprovedVacationInIndex(approvedVacationIndex, shift.userId, shift.date);
      if (vacation) conflicts.set(shiftVacationKey(shift), vacation);
    });
    return conflicts;
  }, [approvedVacationIndex, prevWorkShifts, siblingWorkShifts, workShifts]);

  const vacationConflictForShift = (shift: DPShift) => (
    vacationConflictByShiftId.get(shiftVacationKey(shift)) ?? null
  );

  const currentMonthDateSet = useMemo(
    () => new Set(days.map((day) => day.date)),
    [days]
  );

  // Dias consecutivos: inclui mês anterior + escalas-irmãs para contagem cross-unit
  const streakState = useMemo(
    () => buildShiftStreakState(
      isPerUnit
        ? [...prevWorkShifts, ...prevSiblingWorkShifts, ...workShifts, ...siblingWorkShifts]
        : [...prevWorkShifts, ...workShifts]
    ),
    [isPerUnit, prevSiblingWorkShifts, prevWorkShifts, siblingWorkShifts, workShifts]
  );
  const consecutiveCountMap = useMemo(() => {
    const counts = new Map(streakState.countByShiftId);
    workShifts.forEach((shift) => {
      const resolvedCount = journeyValidation?.people[shift.userId]?.countsByDate[shift.date];
      if (typeof resolvedCount === 'number') counts.set(shift.id, resolvedCount);
    });
    return counts;
  }, [journeyValidation, streakState.countByShiftId, workShifts]);

  const journeyPredictedDayOffsByUser = useMemo(() => {
    const predictions = new Map<string, Array<{ date: string; sourceUnitId: string }>>();
    if (!journeyValidation) return predictions;
    const allWorkShifts = [...prevWorkShifts, ...prevSiblingWorkShifts, ...workShifts, ...siblingWorkShifts];
    Object.entries(journeyValidation.people).forEach(([userId, person]) => {
      const userShifts = allWorkShifts
        .filter((shift) => shift.userId === userId)
        .sort((left, right) => left.date.localeCompare(right.date));
      const items = person.predictedDayOffDates.map((date) => ({
        date,
        sourceUnitId: [...userShifts].reverse().find((shift) => shift.date < date)?.unitId ?? schedule.unitId ?? '',
      }));
      if (items.length) predictions.set(userId, items);
    });
    return predictions;
  }, [journeyValidation, prevSiblingWorkShifts, prevWorkShifts, schedule.unitId, siblingWorkShifts, workShifts]);

  // lastSundayShiftsByDate[date] = work shifts of THIS unit on that date.
  // Combines the current schedule with the previous month's own-unit shifts
  // (already loaded for streak carry-over) so the first Sunday of the month
  // can still look back across the month boundary.
  const lastSundayShiftsByDate = useMemo(() => {
    if (!isPerUnit) return {} as Record<string, DPShift[]>;
    const idx: Record<string, DPShift[]> = {};
    for (const s of [...workShifts, ...prevWorkShifts]) {
      if (!idx[s.date]) idx[s.date] = [];
      idx[s.date].push(s);
    }
    Object.values(idx).forEach((items) => items.sort(compareWorkShiftsByTime));
    return idx;
  }, [isPerUnit, workShifts, prevWorkShifts]);

  // ghostIndex[date][userId] = { shift, unitName, consecutiveDayCount }[]
  // Shows users from sibling units who are also linked to the current unit.
  const ghostIndex = useMemo(() => {
    if (!isPerUnit || !schedule.unitId) return {} as Record<string, Record<string, { shift: DPShift; unitName: string; consecutiveDayCount: number }[]>>;
    // Users who are officially linked to this unit (multi-unit workers)
    const idx: Record<string, Record<string, { shift: DPShift; unitName: string; consecutiveDayCount: number }[]>> = {};
    for (const s of siblingWorkShifts) {
      const person = operationalUsers.find((user) => user.id === s.userId);
      if (!person || !userMatchesDPUnit(person, schedule.unitId, units, kiosks, s.date)) continue;
      const unitName = units.find(u => u.id === s.unitId)?.name ?? s.unitId;
      const consecutiveDayCount = consecutiveCountMap.get(s.id) ?? 1;
      if (!idx[s.date]) idx[s.date] = {};
      if (!idx[s.date][s.userId]) idx[s.date][s.userId] = [];
      idx[s.date][s.userId].push({ shift: s, unitName, consecutiveDayCount });
    }
    Object.values(idx).forEach((byUser) => {
      Object.values(byUser).forEach((items) => {
        items.sort((left, right) => compareWorkShiftsByTime(left.shift, right.shift));
      });
    });
    return idx;
  }, [
    consecutiveCountMap,
    isPerUnit,
    kiosks,
    operationalUsers,
    schedule.unitId,
    siblingWorkShifts,
    units,
  ]);

  // Cross-unit conflict detection: userId → dates occupied in sibling units
  const siblingOccupied = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const s of siblingWorkShifts) {
      if (!m.has(s.userId)) m.set(s.userId, new Set());
      m.get(s.userId)!.add(s.date);
    }
    return m;
  }, [siblingWorkShifts]);

  // IDs of current-unit shifts that conflict with a sibling schedule (same user, same date).
  // This is intentionally derived from the live sibling listeners. A persisted
  // hasConflict may be stale after the conflicting shift is deleted elsewhere.
  const splitJourneyIds = useMemo(() => validSplitJourneyShiftIds([...workShifts, ...siblingWorkShifts]),
    [workShifts, siblingWorkShifts]);
  const crossConflictShiftIds = useMemo(() => {
    if (!isPerUnit) return new Set<string>();
    return new Set([...buildCrossUnitConflictShiftIds(workShifts, siblingWorkShifts)]
      .filter((id) => !splitJourneyIds.has(id)));
  }, [isPerUnit, siblingWorkShifts, splitJourneyIds, workShifts]);

  const prevCrossConflictShiftIds = useMemo(() => {
    if (!isPerUnit) return new Set<string>();
    return buildCrossUnitConflictShiftIds(prevWorkShifts, prevSiblingWorkShifts);
  }, [isPerUnit, prevSiblingWorkShifts, prevWorkShifts]);

  const shiftsWithConsecutive = useMemo(() =>
    workShifts.map(s => ({
      ...s,
      hasConflict: crossConflictShiftIds.has(s.id) || workDayOffConflictShiftIds.has(s.id),
      consecutiveDayCount: consecutiveCountMap.get(s.id) ?? 1,
    })),
  [consecutiveCountMap, crossConflictShiftIds, workDayOffConflictShiftIds, workShifts]);

  const prevShiftsWithConsecutive = useMemo(() =>
    prevWorkShifts.map(s => ({
      ...s,
      hasConflict: prevCrossConflictShiftIds.has(s.id),
      consecutiveDayCount: consecutiveCountMap.get(s.id) ?? 1,
    })),
  [consecutiveCountMap, prevCrossConflictShiftIds, prevWorkShifts]);

  // Index prev shifts with correct consecutive counts
  const prevShiftIndexWithCount = useMemo(() => {
    const idx: Record<string, Record<string, (DPShift & { consecutiveDayCount: number })[]>> = {};
    for (const shift of prevShiftsWithConsecutive) {
      const displayUnitId = canonicalOperationalUnitId(shift.unitId, units) ?? shift.unitId;
      if (!idx[shift.date]) idx[shift.date] = {};
      if (!idx[shift.date][displayUnitId]) idx[shift.date][displayUnitId] = [];
      idx[shift.date][displayUnitId].push(shift);
    }
    return idx;
  }, [prevShiftsWithConsecutive, units]);

  const dayOffIndex = useMemo(() => {
    const activeUnitIds = new Set(activeUnits.map((unit) => unit.id));
    const visibleUserIds = userFilter === '__all__' ? null : new Set([userFilter]);
    const entries = new Map<string, {
      userId: string;
      explicit: boolean;
      shift?: DPShift;
      sourceUnitId: string;
      sourceUnitName: string;
    }>();

    const registerEntry = (params: {
      date: string;
      displayUnitId: string;
      sourceUnitId: string;
      userId: string;
      explicit: boolean;
      shift?: DPShift;
    }) => {
      const { date, displayUnitId, sourceUnitId, userId, explicit, shift } = params;
      if (!currentMonthDateSet.has(date) || !activeUnitIds.has(displayUnitId)) return;
      if (visibleUserIds && !visibleUserIds.has(userId)) return;
      const key = `${date}::${displayUnitId}::${userId}`;
      const existing = entries.get(key);
      if (existing?.explicit) return;
      entries.set(key, {
        userId,
        explicit: explicit || existing?.explicit || false,
        shift: shift ?? existing?.shift,
        sourceUnitId,
        sourceUnitName: units.find((unit) => unit.id === sourceUnitId)?.name ?? sourceUnitId,
      });
    };

    const visibleExplicitDayOffs = isPerUnit ? [...dayOffShifts, ...siblingDayOffShifts] : dayOffShifts;
    visibleExplicitDayOffs.forEach((shift) => {
      let displayUnitId = shift.unitId;
      if (isPerUnit && schedule.unitId) {
        const linkedToCurrentUser = operationalUsers.find((user) => user.id === shift.userId);
        const linkedToCurrent = linkedToCurrentUser
          ? userMatchesDPUnit(linkedToCurrentUser, schedule.unitId, units, kiosks, shift.date)
          : false;
        if (linkedToCurrent || shift.unitId === schedule.unitId) displayUnitId = schedule.unitId;
        else return;
      }
      registerEntry({
        date: shift.date,
        displayUnitId,
        sourceUnitId: shift.unitId,
        userId: shift.userId,
        explicit: true,
        shift,
      });
    });

    journeyPredictedDayOffsByUser.forEach((items, userId) => {
      items.forEach((item) => {
        let displayUnitId = item.sourceUnitId;
        if (isPerUnit && schedule.unitId) {
          const linkedToCurrentUser = operationalUsers.find((user) => user.id === userId);
          const linkedToCurrent = linkedToCurrentUser
            ? userMatchesDPUnit(linkedToCurrentUser, schedule.unitId, units, kiosks, item.date)
            : false;
          if (linkedToCurrent || item.sourceUnitId === schedule.unitId) displayUnitId = schedule.unitId;
          else return;
        }
        registerEntry({
          date: item.date,
          displayUnitId,
          sourceUnitId: item.sourceUnitId,
          userId,
          explicit: false,
        });
      });
    });

    const idx: Record<string, Record<string, Array<{
      userId: string;
      explicit: boolean;
      shift?: DPShift;
      sourceUnitId: string;
      sourceUnitName: string;
    }>>> = {};
    entries.forEach((entry, key) => {
      const [date, unitId] = key.split('::');
      if (!idx[date]) idx[date] = {};
      if (!idx[date][unitId]) idx[date][unitId] = [];
      idx[date][unitId].push(entry);
    });

    return idx;
  }, [
    activeUnits,
    currentMonthDateSet,
    dayOffShifts,
    isPerUnit,
    kiosks,
    operationalUsers,
    schedule.unitId,
    siblingDayOffShifts,
    journeyPredictedDayOffsByUser,
    units,
    userFilter,
  ]);

  const occupiedUserDateKeys = useMemo(
    () => new Set(
      (isPerUnit ? [...workShifts, ...siblingWorkShifts] : workShifts)
        .map((shift) => `${shift.date}::${shift.userId}`),
    ),
    [isPerUnit, siblingWorkShifts, workShifts],
  );

  const closedDateKeys = useMemo(() => {
    const editable = isDefaultAdmin || permissions.dp?.schedules?.edit === true;
    const selected = accessibleSchedules.filter((candidate) => candidate.id !== publication.id
      && candidate.month === schedule.month && candidate.year === schedule.year);
    return new Set([...selected, publication].flatMap((candidate) =>
      ((editable ? candidate.draftClosedDates ?? candidate.closedDates : candidate.closedDates) ?? [])
        .map((date) => `${date}::${candidate.unitId}`)));
  }, [accessibleSchedules, isDefaultAdmin, permissions.dp?.schedules?.edit, publication, schedule.month, schedule.year]);
  const [savingClosedDay, setSavingClosedDay] = useState(false);
  const activeUnitIds = new Set(activeOperationalUnits(units).map((unit) => unit.id));
  const closureTargets = [...new Map([...accessibleSchedules, publication].filter((candidate) =>
    candidate.month === schedule.month && candidate.year === schedule.year
    && candidate.unitId && activeUnitIds.has(candidate.unitId))
    .map((candidate) => [candidate.unitId, candidate])).values()];
  const [manageDaysOpen, setManageDaysOpen] = useState(false);
  const [managedDate, setManagedDate] = useState('');
  const [managedScheduleIds, setManagedScheduleIds] = useState<string[]>([]);
  const selectedClosureTargets = closureTargets.filter((candidate) => managedScheduleIds.includes(candidate.id));
  const singleTarget = selectedClosureTargets.length === 1 ? selectedClosureTargets[0] : undefined;
  const singleUnit = singleTarget && units.find((unit) => unit.id === singleTarget.unitId);
  const singleClosedDates = singleTarget?.draftClosedDates ?? singleTarget?.closedDates ?? [];
  const operatingDays = singleUnit ? countExpectedDPUnitDays({
    unit: singleUnit, year: schedule.year, month: schedule.month, shiftDefinitions, closedDates: singleClosedDates,
  }) : null;
  async function setClosedDay(date: string, targets: DPSchedule[], closed: boolean) {
    if (!targets.length || !days.some((day) => day.date === date)) return;
    setSavingClosedDay(true);
    try {
      const result = await api<{ changed: string[] }>(`/api/dp/schedules/${encodeURIComponent(targets[0].id)}/coverage-demands/${date}`, {
        method: 'PATCH',
        json: { closed, schedules: targets.map((target) => ({ scheduleId: target.id, unitId: target.unitId })) },
        fallbackError: 'Falha ao atualizar o funcionamento do dia.',
      });
      const fresh = new Map((await Promise.all(result.changed.map(fetchSchedule))).map((item) => [item.id, item]));
      if (fresh.has(schedule.id)) setPublication(fresh.get(schedule.id)!);
      setSchedules(useDPStore.getState().schedules.map((item) => fresh.get(item.id) ?? item));
      result.changed.forEach(notifyDPScheduleShiftsChanged);
      toast({ title: closed ? 'Fechamento salvo no rascunho.' : 'Unidade reaberta no rascunho.' });
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : 'Falha ao atualizar o funcionamento do dia.', variant: 'destructive' });
    } finally {
      setSavingClosedDay(false);
    }
  }
  const coverageByCellKey = useMemo(() => {
    const coverage = new Map<string, DPDailyCoverage>();
    activeUnits.forEach((unit) => {
      if (!alertsWhenUnitEmpty(unit)) return;
      const diaristScheduleId = diaristSchedulesByUnit.get(unit.id);
      if (diaristScheduleId && !isScheduleCoverageComplete(diaristPages.get(diaristScheduleId))) return;
      const unitShifts = workShifts.filter((shift) => operationalUnitIdsMatch(unit.id, shift.unitId, units));
      days.forEach(({ date }) => {
        if (closedDateKeys.has(`${date}::${unit.id}`)
          || diaristCoveragesByCell.get(`${date}::${unit.id}`)?.some(item => item.status === 'scheduled')) return;
        const daily = buildDailyEmptyUnitCoverage({ date, shifts: unitShifts });
        if (daily.gaps.length > 0) {
          coverage.set(`${date}::${unit.id}`, daily);
        }
      });
    });
    return coverage;
  }, [activeUnits, closedDateKeys, days, diaristPages, diaristCoveragesByCell, diaristSchedulesByUnit, units, workShifts]);

  // Index shifts: [date][unitId] → DPShift[] (com filtros e contagem consecutiva)
  const shiftIndex = useMemo(() => {
    const idx: Record<string, Record<string, DPShift[]>> = {};
    for (const shift of shiftsWithConsecutive) {
      if (userFilter !== '__all__' && shift.userId !== userFilter) continue;
      if (!idx[shift.date]) idx[shift.date] = {};
      if (!idx[shift.date][shift.unitId]) idx[shift.date][shift.unitId] = [];
      idx[shift.date][shift.unitId].push(shift);
    }
    Object.values(idx).forEach((byUnit) => {
      Object.values(byUnit).forEach((items) => items.sort(compareWorkShiftsByTime));
    });
    return idx;
  }, [shiftsWithConsecutive, userFilter]);

  const alertsByCellKey = useMemo(() => {
    const index = new Map<string, Array<{ key: string; label: string; tone: 'danger' | 'warning' }>>();
    activeUnits.forEach((unit) => {
      days.forEach(({ date }) => {
        const alerts: Array<{ key: string; label: string; tone: 'danger' | 'warning' }> = [];
        const coverage = coverageByCellKey.get(`${date}::${unit.id}`);
        if (coverage?.gaps.length) {
          alerts.push({
            key: 'coverage',
            label: 'Unidade sem ninguém escalado',
            tone: 'danger',
          });
        } else if (coverage?.hasUnplannedShifts) {
          alerts.push({ key: 'unplanned', label: 'Equipe escalada sem demanda', tone: 'warning' });
        }

        if (closedDateKeys.has(`${date}::${unit.id}`)
          && workShifts.some((shift) => shift.date === date && shift.unitId === unit.id)) {
          alerts.push({ key: 'closed-work', label: 'Há turno em unidade fechada', tone: 'danger' });
        }
        (shiftIndex[date]?.[unit.id] ?? []).forEach((shift) => {
          const userName = effectiveUserMap.get(shift.userId)?.username ?? shift.userName ?? 'Colaborador';
          if (shift.hasConflict) {
            alerts.push({ key: `conflict:${shift.id}`, label: `${userName}: conflito de escala`, tone: 'danger' });
          }
          if (vacationConflictByShiftId.has(shiftVacationKey(shift))) {
            alerts.push({ key: `vacation:${shift.id}`, label: `${userName}: turno durante férias`, tone: 'danger' });
          }
          journeyValidation?.issues
            .filter((issue) => issue.userId === shift.userId && issue.date === date)
            .forEach((issue) => {
              alerts.push({
                key: `journey:${issue.code}:${shift.id}`,
                label: `${userName}: ${issue.message}`,
                tone: issue.blocking ? 'danger' : 'warning',
              });
            });
        });

        (dayOffIndex[date]?.[unit.id] ?? []).forEach(({ userId, shift }) => {
          const userName = effectiveUserMap.get(userId)?.username ?? shift?.userName ?? 'Colaborador';
          if (workDayOffConflictKeys.has(`${userId}::${date}`)) {
            alerts.push({ key: `day-off:${userId}`, label: `${userName}: turno e DSR no mesmo dia`, tone: 'danger' });
          }
          if (shift?.bizneoSyncStatus === 'failed' || shift?.bizneoSyncStatus === 'removal_failed') {
            alerts.push({ key: `bizneo-failed:${shift.id}`, label: `${userName}: falha no Bizneo`, tone: 'danger' });
          } else if (shift?.bizneoSyncStatus === 'pending' || shift?.bizneoSyncStatus === 'publishing') {
            alerts.push({ key: `bizneo-pending:${shift.id}`, label: `${userName}: envio ao Bizneo pendente`, tone: 'warning' });
          }
        });

        if (alerts.length > 0) index.set(`${date}::${unit.id}`, alerts);
      });
    });
    return index;
  }, [activeUnits, closedDateKeys, coverageByCellKey, dayOffIndex, days, effectiveUserMap, journeyValidation, shiftIndex, vacationConflictByShiftId, workDayOffConflictKeys, workShifts]);

  const alertDates = useMemo(
    () => new Set(Array.from(alertsByCellKey.keys()).map((key) => key.slice(0, 10))),
    [alertsByCellKey],
  );
  const renderDays = useMemo(
    () => onlyAlerts ? visibleDays.filter(({ date }) => alertDates.has(date)) : visibleDays,
    [alertDates, onlyAlerts, visibleDays],
  );
  const visiblePeople = useMemo(() => buildVisibleSchedulePeople(
    renderDays,
    collapsedWeeks,
    shiftIndex,
    effectiveUserMap,
  ), [collapsedWeeks, effectiveUserMap, renderDays, shiftIndex]);
  const visibleShiftIds = useMemo(() => Array.from(new Set(visiblePeople.flatMap((person) => person.shiftIds))), [visiblePeople]);
  const allVisibleShiftsSelected = visibleShiftIds.length > 0 && visibleShiftIds.every((id) => selectedShiftIds.includes(id));

  function toggleShiftSelectionGroup(shiftIds: string[]) {
    const groupIds = new Set(shiftIds);
    setSelectedShiftIds((previous) => {
      const allSelected = shiftIds.every((id) => previous.includes(id));
      if (allSelected) return previous.filter((id) => !groupIds.has(id));
      return Array.from(new Set([...previous, ...shiftIds]));
    });
  }

  function removeShiftSelectionGroup(shiftIds: string[]) {
    const groupIds = new Set(shiftIds);
    setSelectedShiftIds((previous) => previous.filter((id) => !groupIds.has(id)));
  }

  function toggleWeek(week: number) {
    setCollapsedWeeks((current) => {
      const next = new Set(current);
      if (next.has(week)) next.delete(week);
      else next.add(week);
      return next;
    });
  }

  // Stats
  const conflictCount = useMemo(() => {
    const issues = new Set<string>();
    workShifts.forEach((shift) => {
      if (crossConflictShiftIds.has(shift.id)) issues.add(`cross:${shift.id}`);
      if (vacationConflictByShiftId.has(shiftVacationKey(shift))) issues.add(`vacation:${shift.id}`);
    });
    workDayOffConflictKeys.forEach((key) => issues.add(`day-off:${key}`));
    journeyValidation?.issues.forEach((issue, index) => {
      if (issue.blocking) issues.add(`journey:${issue.userId}:${issue.date ?? index}:${issue.code}`);
    });
    return issues.size;
  }, [crossConflictShiftIds, journeyValidation, vacationConflictByShiftId, workDayOffConflictKeys, workShifts]);
  const diaristCoverageCountPending = diaristCoverageLoading || diaristCoverageIncomplete;
  const coverageAlertCount = useMemo(
    () => new Set([...coverageByCellKey.values()].filter((coverage) => coverage.gaps.length > 0).map((coverage) => coverage.date)).size,
    [coverageByCellKey],
  );
  const uniqueCollaborators = useMemo(() => new Set(workShifts.map(s => s.userId)).size, [workShifts]);

  // Dias por colaborador (para popover do card Pessoas)
  const pessoasBreakdown = useMemo(() => {
    const byUser = new Map<string, { name: string; uniqueDates: Set<string> }>();
    workShifts.forEach(shift => {
      const shiftDate = parse(shift.date, 'yyyy-MM-dd', new Date());
      if (shiftDate.getMonth() !== schedule.month - 1 || shiftDate.getFullYear() !== schedule.year) return;
      let userName = '';
      if (hasPublishedVersion && schedule.snapshot?.users) {
        userName = schedule.snapshot.users[shift.userId]?.username ?? shift.userId;
      } else {
        userName = operationalUsers.find(u => u.id === shift.userId)?.username ?? shift.userId;
      }
      if (!byUser.has(shift.userId)) byUser.set(shift.userId, { name: userName, uniqueDates: new Set() });
      byUser.get(shift.userId)!.uniqueDates.add(shift.date);
    });
    return [...byUser.values()]
      .map(u => ({ name: u.name, days: u.uniqueDates.size }))
      .sort((a, b) => b.days - a.days);
  }, [workShifts, operationalUsers, schedule]);

  // Vale Transporte: usa snapshot quando trancado, dados ao vivo caso contrário
  // siblingTotal acumula VT do colaborador nas outras escalas do mesmo mês (cross-quiosque)
  const vtStats = useMemo(() => {
    const workedDays = new Set<string>();
    const byUser = new Map<string, { name: string; days: number; total: number; siblingTotal: number }>();
    let total = 0;

    workShifts.forEach(shift => {
      const shiftDate = parse(shift.date, 'yyyy-MM-dd', new Date());
      if (shiftDate.getMonth() !== schedule.month - 1 || shiftDate.getFullYear() !== schedule.year) return;

      let needsVT = false;
      let vtValue = 0;
      let userName = '';

      if (hasPublishedVersion && schedule.snapshot?.users) {
        const snap = schedule.snapshot.users[shift.userId];
        needsVT = snap?.needsTransportVoucher ?? false;
        vtValue = snap?.transportVoucherValue ?? 0;
        userName = snap?.username ?? shift.userId;
      } else {
        const user = operationalUsers.find(u => u.id === shift.userId);
        needsVT = user?.needsTransportVoucher ?? false;
        vtValue = user?.transportVoucherValue ?? 0;
        userName = user?.username ?? shift.userId;
      }

      if (!needsVT || !vtValue) return;
      const dayKey = `${shift.userId}_${shift.date}`;
      if (!workedDays.has(dayKey)) {
        workedDays.add(dayKey);
        total += vtValue;
        const entry = byUser.get(shift.userId) ?? { name: userName, days: 0, total: 0, siblingTotal: 0 };
        entry.days += 1;
        entry.total += vtValue;
        byUser.set(shift.userId, entry);
      }
    });

    // Acumula VT das escalas-irmãs (outros quiosques) para colaboradores compartilhados
    if (isPerUnit) {
      const siblingWorkedDays = new Set<string>();
      siblingWorkShifts.forEach(shift => {
        const shiftDate = parse(shift.date, 'yyyy-MM-dd', new Date());
        if (shiftDate.getMonth() !== schedule.month - 1 || shiftDate.getFullYear() !== schedule.year) return;
        if (!byUser.has(shift.userId)) return;
        const user = operationalUsers.find(u => u.id === shift.userId);
        if (!user?.needsTransportVoucher || !user?.transportVoucherValue) return;
        const dayKey = `${shift.userId}_${shift.date}`;
        if (!siblingWorkedDays.has(dayKey)) {
          siblingWorkedDays.add(dayKey);
          byUser.get(shift.userId)!.siblingTotal += user.transportVoucherValue;
        }
      });
    }

    return {
      total,
      breakdown: [...byUser.values()].sort((a, b) => b.total - a.total),
    };
  }, [workShifts, siblingWorkShifts, operationalUsers, schedule, isPerUnit]);

  if (bootstrapLoading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-8 w-64 bg-muted rounded" />
        <div className="h-4 w-40 bg-muted/60 rounded" />
        <div className="rounded-xl border overflow-hidden">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-14 border-b bg-muted/20" />
          ))}
        </div>
      </div>
    );
  }

  if (blockingBootstrapError && !bootstrapLoading) {
    return <p className="text-sm text-destructive">Erro ao carregar dados da escala: {blockingBootstrapError}</p>;
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await doDelete(deleteTarget);
      toast({ title: 'Turno removido.' });
    } catch {
      toast({ title: 'Erro ao remover turno.', variant: 'destructive' });
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-8 w-64 bg-muted rounded" />
        <div className="h-4 w-40 bg-muted/60 rounded" />
        <div className="rounded-xl border overflow-hidden">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="h-14 border-b bg-muted/20" />
          ))}
        </div>
      </div>
    );
  }

  if (shiftsError && shifts.length === 0) {
    return <p className="text-sm text-destructive">Erro ao carregar os turnos da escala: {shiftsError}</p>;
  }

  const publishedRestRecord = publication.journeyValidation?.restRecord;
  const restMonthStart = parseISO(`${schedule.year}-${String(schedule.month).padStart(2, '0')}-01`);
  const restPeriodStart = format(restMonthStart, 'yyyy-MM-dd');
  const restPeriodEnd = format(new Date(schedule.year, schedule.month - 1, getDaysInMonth(restMonthStart)), 'yyyy-MM-dd');
  const restPreview = buildScheduleRestPreview({ shifts, siblingWorkShifts, periodStart: restPeriodStart, periodEnd: restPeriodEnd });
  const restSummaryUserIds = [...new Set([
    ...restPreview.userIds,
    ...Object.keys(journeyValidation?.people ?? {}),
    ...Object.keys(publishedRestRecord?.people ?? {}),
  ])].sort((left, right) => (effectiveUserMap.get(left)?.username ?? left).localeCompare(effectiveUserMap.get(right)?.username ?? right, 'pt-BR'));
  const restCompetenceLabel = format(restMonthStart, 'MMMM yyyy', { locale: ptBR });
  const fmtRestDate = (date: string) => format(parseISO(date), 'dd/MM');
  const restSummaryRows: DPScheduleRestSummaryRow[] = restSummaryUserIds.map((userId) => {
    const person = journeyValidation?.people[userId];
    const current = person?.restSummary;
    const published = publishedRestRecord?.people[userId];
    const launchedDates = restPreview.datesByUser.get(userId) ?? [];
    const notes: DPScheduleRestSummaryRow['notes'] = [];
    if (current?.nextRestDueDate) {
      notes.push({
        tone: 'info',
        text: `Próximo repouso até ${format(parseISO(current.nextRestDueDate), 'dd/MM/yyyy')}${current.nextRestDueDate > restPeriodEnd ? ' · conta no mês seguinte' : ' · neste mês'}`,
      });
    }
    for (const week of current?.weeks ?? []) {
      const hours = week.workedMinutes === null ? '' : ` · ${Math.floor(week.workedMinutes / 60)}h${String(week.workedMinutes % 60).padStart(2, '0')}`;
      const rest = week.required === 0 ? 'férias aprovadas' : `${week.granted}/${week.required}${hours}`;
      notes.push({
        tone: week.complete && week.granted < week.required ? 'warn' : 'muted',
        text: `Semana ${format(parseISO(week.start), 'dd/MM')} a ${format(parseISO(week.end), 'dd/MM')}: ${rest}${!week.complete ? ' · continua no mês seguinte' : ''}`,
      });
    }
    return {
      userId,
      name: effectiveUserMap.get(userId)?.username ?? userId,
      journeyName: person?.journey?.name ?? 'Jornada não identificada',
      resolved: !!current,
      granted: current ? current.monthGranted : launchedDates.length,
      required: current && current.distribution === 'monthly_collective' ? current.monthRequired : null,
      dates: (current ? current.monthRestDates : launchedDates).map(fmtRestDate),
      notes,
      published: published ? {
        version: publishedRestRecord?.publicationVersion,
        text: `${published.monthGranted}${published.monthRequired !== null ? `/${published.monthRequired}` : ''} repousos`
          + (published.nextRestDueDate ? ` · próximo até ${format(parseISO(published.nextRestDueDate), 'dd/MM/yyyy')}${published.nextRestDueDate > restPeriodEnd ? ' (mês seguinte)' : ''}` : ''),
        dates: published.monthRestDates.map(fmtRestDate),
      } : null,
    };
  });

  return (
    <div className={cn(embedded ? 'flex min-h-0 flex-1 flex-col bg-white text-[#0f172a]' : 'space-y-4')}>
      {/* Header */}
      <div className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2',
        embedded && 'shrink-0 border-b border-[#eef1f6] px-[22px] py-[14px]',
      )}>
        {embedded && onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label="Voltar para todos os meses"
            className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] border border-[#e6ebf2] text-[#64748b] outline-hidden transition hover:bg-[#f8fafc] focus-visible:ring-2 focus-visible:ring-[#db2777]"
          >
            <ChevronLeft className="h-[15px] w-[15px]" strokeWidth={2.4} />
          </button>
        ) : !embedded && (
          <BackButton fallbackHref="/dashboard/dp/schedules" ariaLabel="Voltar à página anterior" iconOnly variant="ghost" size="icon" iconClassName="h-4 w-4" />
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {embedded ? (
            <h1 className="dp-schedule-month-title text-[19px] font-black leading-6 tracking-[-0.02em] text-[#0f172a]">
              {MONTHS[schedule.month - 1]} de {schedule.year} · {scheduleUnit?.name ?? 'Todas as unidades'}
            </h1>
          ) : (
            <h1 className="text-xl font-semibold">{schedule.name}</h1>
          )}
          {!embedded && (
            <p className="text-sm text-muted-foreground">{MONTHS[schedule.month - 1]} {schedule.year}</p>
          )}
          {embedded && onPreviousMonth && onNextMonth && (
            <div className="flex shrink-0 items-center overflow-hidden rounded-[10px] border border-[#e6ebf2]">
              <Button type="button" variant="ghost" size="icon" aria-label="Mês anterior" className="h-8 w-8 rounded-none border-r border-[#eef1f6] text-[#64748b] hover:bg-[#f8fafc]" onClick={onPreviousMonth}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button type="button" variant="ghost" size="icon" aria-label="Próximo mês" disabled={!canGoNextMonth} className="h-8 w-8 rounded-none text-[#64748b] hover:bg-[#f8fafc]" onClick={onNextMonth}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
        <div className="col-span-full flex flex-wrap items-center justify-end gap-2">
        <Badge className={publicationStatus === 'draft' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}>
          Situação: {publicationStatus === 'draft' ? 'RASCUNHO' : 'PUBLICADA'}
        </Badge>
        {canPublish && publicationStatus === 'draft' && (
          <Button size="sm" onClick={() => void handlePublish()} disabled={publishing || loading || draftConflicts.length > 0} className="h-8 rounded-[10px] bg-emerald-600 px-3 text-[12.5px] font-bold text-white hover:bg-emerald-700">
            {publishing ? 'Publicando...' : hasPublishedVersion ? 'Publicar novamente' : 'Publicar escala'}
          </Button>
        )}
        {canEdit && !bulkSelectionActive && !bulkCreateActive && (
          <div className="flex items-center gap-2">
            {schedule.unitId ? (
              <Button size="sm" variant="outline" onClick={() => setBulkCreateActive(true)} className="h-8 rounded-[10px] border-[#e6ebf2] bg-white px-3 text-[12.5px] font-bold text-[#475569] hover:bg-[#f8fafc] hover:text-[#334155] focus-visible:text-[#334155] active:text-[#334155]">
                <Plus className="mr-2 h-4 w-4" />
                Preencher em lote
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => setBulkSelectionActive(true)} className="h-8 rounded-[10px] border-[#e6ebf2] bg-white px-3 text-[12.5px] font-bold text-[#475569] hover:bg-[#f8fafc] hover:text-[#334155] focus-visible:text-[#334155] active:text-[#334155]">
              <Sparkles className="mr-2 h-4 w-4" />
              Alterar em lote
            </Button>
          </div>
        )}
        {canEdit && !bulkSelectionActive && !bulkCreateActive && closureTargets.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => {
            setManagedDate(days[0]?.date ?? '');
            setManagedScheduleIds(closureTargets.some((target) => target.id === schedule.id) ? [schedule.id] : []);
            setManageDaysOpen(true);
          }} className="h-8 rounded-[10px] px-3 text-[12.5px] font-bold">
            <CalendarDays className="mr-2 h-4 w-4" />Gerenciar dias
          </Button>
        )}
        {canEdit && !bulkSelectionActive && !bulkCreateActive && (
          <Button
            size="sm"
            onClick={() => setAddDialog({ date: days[0]?.date ?? '', unitId: activeUnits[0]?.id ?? '' })}
            className="h-8 rounded-[10px] bg-[#db2777] px-[13px] text-[12.5px] font-extrabold text-white hover:bg-[#be185d]"
          >
            <Plus className="mr-2 h-4 w-4" />
            Adicionar turno
          </Button>
        )}
        </div>
      </div>
      <div className={cn('space-y-4', embedded && 'min-h-0 flex-1 overflow-y-auto')}>
      {publicationStatus === 'draft' && (
        <div className="mx-4 flex flex-wrap items-start gap-2 pt-3">
          <div className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {hasPublishedVersion ? 'Alterações em rascunho. Colaboradores e demais módulos continuam usando a última versão publicada.' : 'Escala em rascunho. Ela ainda não gera efeitos no sistema.'}
            {draftConflicts.length > 0 ? ` Há ${draftConflicts.length} turno(s) em conflito; revise antes de publicar.` : ''}
            {canEdit && draftConflicts.length > 0 && <Button size="sm" variant="outline" onClick={handleDiscardConflicts}>Descartar alterações conflitantes</Button>}
          </div>
          <div className="inline-flex max-w-full rounded-lg border border-sky-200 bg-sky-50 px-2 py-1 text-xs text-sky-700">
            As jornadas e conflitos operacionais serão validados ao publicar.
          </div>
        </div>
      )}
      {isArchivedUnitSchedule && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          Escala histórica preservada após a incorporação desta unidade. Alterações estão bloqueadas.
        </div>
      )}
      {canManageSchedule && vacationsLoading && (
        <div className="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/20 dark:text-sky-300">
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          Carregando férias aprovadas. A edição da escala será liberada após a validação.
        </div>
      )}
      {vacationsError && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {canManageSchedule
            ? 'Não foi possível validar as férias. A edição da escala está bloqueada até os dados serem carregados.'
            : 'Não foi possível validar as férias. Alguns conflitos podem não ser exibidos.'}
        </div>
      )}
      {absencesLoading && (
        <div className="flex items-center gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-700">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          Carregando ausências aprovadas desta escala.
        </div>
      )}
      {absencesError && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {absencesError}
        </div>
      )}
      {diaristCoverageLoading && <p role="status" className="px-3 text-xs text-muted-foreground">Carregando coberturas por diaristas…</p>}
      {diaristCoverageFailed && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
        Não foi possível carregar todas as coberturas por diaristas.
        <Button variant="outline" size="sm" disabled={diaristCoverageLoading} onClick={() => loadMoreDiaristCoverages(true)}>Tentar novamente</Button>
      </div>}
      {!diaristCoverageLoading && hasMoreDiaristCoverages && <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs text-muted-foreground">
        <p role="status">Ainda há coberturas por carregar. A contagem de dias sem escala será exibida após a leitura completa.</p>
        <Button variant="outline" size="sm" onClick={() => loadMoreDiaristCoverages()}>Carregar mais coberturas</Button>
      </div>}
      {scheduleAbsences.length > 0 && (
        <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-800">
          <div className="mb-1 flex items-center gap-2 font-extrabold"><CalendarOff className="h-3.5 w-3.5" />Ausências aprovadas na competência</div>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {scheduleAbsences.map((absence) => <span key={absence.requestId}>
              {operationalUsers.find((person) => person.id === absence.beneficiaryUid)?.username ?? 'Colaborador'}: {format(parseISO(absence.startDate), 'dd/MM/yyyy')} a {format(parseISO(absence.endDate), 'dd/MM/yyyy')}
            </span>)}
          </div>
        </div>
      )}
      {ancillaryBootstrapError && (
        <div className="flex items-center gap-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 dark:bg-amber-900/20 dark:border-amber-800 dark:text-amber-300">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          Alguns dados auxiliares da escala não carregaram: {ancillaryBootstrapError}
        </div>
      )}

      <div className="grid items-start">
        <div className={cn('min-w-0 space-y-4', embedded && 'px-[22px] pb-5 pt-[14px]')}>
      {/* Stats boxes */}
      <div className="grid grid-cols-2 gap-[10px] lg:grid-cols-5">
        <Popover>
          <PopoverTrigger asChild>
            <div className="cursor-pointer rounded-[13px] border border-[#e3e9f1] bg-white px-3 py-[10px] transition-colors hover:bg-[#f8fafc]">
              <div className="mb-1 flex items-center gap-2 text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#94a3b8]">
                <span>Pessoas</span>
              </div>
              <p className="flex items-baseline gap-1.5"><span className="text-[20px] font-black tracking-[-0.02em] text-[#0f172a]">{uniqueCollaborators}</span><span className="text-[11px] font-bold text-[#a3aec0]">no mês</span></p>
            </div>
          </PopoverTrigger>
          <PopoverContent className="w-56 p-2" align="start">
            <p className="text-xs font-medium text-muted-foreground mb-2">Por colaborador</p>
            {pessoasBreakdown.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhum colaborador na escala.</p>
            ) : (
              <div className="space-y-1">
                {pessoasBreakdown.map(row => (
                  <div key={row.name} className="flex items-center justify-between">
                    <span className="truncate text-xs">{row.name}</span>
                    <span className="text-xs text-muted-foreground ml-2 shrink-0">{row.days}d</span>
                  </div>
                ))}
              </div>
            )}
          </PopoverContent>
        </Popover>
        <button
          type="button"
          onClick={() => { setUserFilter('__all__'); setOnlyAlerts(false); }}
          className="rounded-[13px] border border-[#e3e9f1] bg-white px-3 py-[10px] text-left transition-colors hover:bg-[#f8fafc]"
        >
          <div className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#94a3b8]">
            <span>Turnos</span>
          </div>
          <p className="flex items-baseline gap-1.5"><span className="text-[20px] font-black tracking-[-0.02em] text-[#0f172a]">{workShifts.length}</span><span className="text-[11px] font-bold text-[#a3aec0]">em {days.length} dias</span></p>
        </button>
        <button
          type="button"
          onClick={() => setOnlyAlerts(true)}
          className={`rounded-[13px] border px-3 py-[10px] text-left transition-colors ${conflictCount > 0 ? 'border-[#fecdd6] bg-[#fef2f4]' : 'border-[#e3e9f1] bg-white hover:bg-[#f8fafc]'}`}
        >
          <div className={`mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.06em] ${conflictCount > 0 ? 'text-[#e11d48]' : 'text-[#94a3b8]'}`}>
            <span>Conflito{conflictCount !== 1 ? 's' : ''}</span>
          </div>
          <p className="flex items-baseline gap-1.5"><span className={`text-[20px] font-black tracking-[-0.02em] ${conflictCount > 0 ? 'text-[#e11d48]' : 'text-[#0f172a]'}`}>{conflictCount}</span><span className={`text-[11px] font-bold ${conflictCount > 0 ? 'text-[#fb7185]' : 'text-[#a3aec0]'}`}>{conflictCount > 0 ? 'exigem revisão' : 'sem alertas'}</span></p>
        </button>
        <button
          type="button"
          onClick={() => setOnlyAlerts(true)}
          className={`rounded-[13px] border px-3 py-[10px] text-left transition-colors ${coverageAlertCount > 0 ? 'border-[#fde68a] bg-[#fffbeb]' : 'border-[#e3e9f1] bg-white hover:bg-[#f8fafc]'}`}
        >
          <div className={`mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.06em] ${coverageAlertCount > 0 ? 'text-[#d97706]' : 'text-[#94a3b8]'}`}>
            <span>Escala vazia</span>
          </div>
          <p className="flex items-baseline gap-1.5"><span className={`text-[20px] font-black tracking-[-0.02em] ${coverageAlertCount > 0 ? 'text-[#d97706]' : 'text-[#0f172a]'}`}>{diaristCoverageCountPending ? '—' : coverageAlertCount}</span><span className={`text-[11px] font-bold ${coverageAlertCount > 0 ? 'text-[#d6a037]' : 'text-[#a3aec0]'}`}>{diaristCoverageCountPending ? 'Contagem pendente' : coverageAlertCount > 0 ? 'dias sem escala' : 'todos com escala'}</span></p>
        </button>
        <button
          type="button"
          onClick={() => setVtDialogOpen(true)}
          className="rounded-[13px] border border-[#e3e9f1] bg-white px-3 py-[10px] text-left transition-colors hover:bg-[#f8fafc]"
        >
          <div className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#94a3b8]">
            <span>Vale Transporte</span>
          </div>
          <p className="flex items-baseline gap-1.5"><span className="text-[20px] font-black tracking-[-0.02em] text-[#0f172a]">{vtStats.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span><span className="text-[11px] font-bold text-[#a3aec0]">{vtStats.breakdown.length} pessoas</span></p>
        </button>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Calendar badge (readonly – set at creation) */}
        {schedule.calendarId && (() => {
          const cal = calendars.find(c => c.id === schedule.calendarId);
          return cal ? (
            <div className="flex h-[30px] items-center gap-[7px] rounded-[9px] border border-[#e6ebf2] bg-[#f8fafc] px-[11px] text-xs font-bold text-[#64748b]">
              <CalendarDays className="h-3 w-3 shrink-0" />
              {cal.name}
            </div>
          ) : null;
        })()}
        {!isPerUnit && (
          <Select value={unitFilter} onValueChange={setUnitFilter}>
            <SelectTrigger flushIcon className="h-8 w-[160px] text-xs"><SelectValue placeholder="Todas as unidades" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">Todas as unidades</SelectItem>
              {allUnits.map(u => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={userFilter} onValueChange={setUserFilter}>
          <SelectTrigger flushIcon className="h-[34px] w-[250px] max-w-full rounded-[9px] border-[#e6ebf2] bg-white text-xs font-bold text-[#475569]"><SelectValue placeholder="Todas as colaboradoras" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Todas as colaboradoras</SelectItem>
            {operationalUsers.map(u => <SelectItem key={u.id} value={u.id}>{u.username}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={weekFilter} onValueChange={(value) => {
          setWeekFilter(value);
          if (value !== '__all__') setCollapsedWeeks((current) => {
            const next = new Set(current);
            next.delete(Number(value));
            return next;
          });
        }}>
          <SelectTrigger flushIcon className="h-[34px] w-[155px] rounded-[9px] border-[#e6ebf2] bg-white text-xs font-bold text-[#475569]"><SelectValue placeholder="Mês inteiro" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Mês inteiro</SelectItem>
            {monthWeeks.map(w => <SelectItem key={w} value={String(w)}>Semana {w}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            aria-pressed={onlyAlerts}
            onClick={() => setOnlyAlerts(v => !v)}
            className={`flex h-[30px] items-center gap-[7px] rounded-[9px] border px-[11px] text-xs font-extrabold transition-colors
              ${onlyAlerts
                ? 'bg-destructive/10 border-destructive/30 text-destructive'
                : 'border-border text-muted-foreground hover:bg-muted/50'
              }`}
          >
            <AlertTriangle className="h-3 w-3" />
            Ver apenas alertas
          </button>
        </div>
      </div>

      {canEdit && bulkSelectionActive && (
        <div className="sticky top-0 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 shadow-sm">
          <span className="mr-auto text-xs font-bold text-sky-900">Edição em lote · {selectedShiftIds.length} turno{selectedShiftIds.length === 1 ? '' : 's'} selecionado{selectedShiftIds.length === 1 ? '' : 's'}{selectedShiftIds.length === 0 ? ' · Abra uma semana para selecionar' : ''}</span>
          {visibleShiftIds.length > 0 && (
            <Button type="button" size="sm" variant="outline" onClick={() => toggleShiftSelectionGroup(visibleShiftIds)} className="h-8 border-sky-200 bg-white text-sky-800 hover:bg-sky-100 hover:text-sky-900">
              {allVisibleShiftsSelected ? 'Desmarcar visíveis' : 'Selecionar visíveis'}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={resetBulkSelection} className="h-8 bg-white text-slate-700 hover:text-slate-900">Cancelar</Button>
          <Button type="button" size="sm" disabled={selectedShiftIds.length === 0} onClick={() => setBulkEditDialogOpen(true)} className="h-8 bg-[#db2777] text-white hover:bg-[#be185d]">Alterar selecionados</Button>
        </div>
      )}

      {/* Grid */}
      {restSummaryRows.length ? (
        <DPScheduleRestSummary
          competenceLabel={restCompetenceLabel}
          rows={restSummaryRows}
          unresolvedMessage={journeyValidationLoading
            ? 'Conferindo a jornada e as regras de repouso…'
            : journeyValidationError
              ? 'Conferência automática indisponível. Tente atualizar a escala.'
              : 'Jornada sem regra de distribuição resolvida para este mês; meta e prazo não conferidos.'}
        />
      ) : null}
      {activeUnits.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-muted-foreground gap-3">
          <p className="text-sm">Nenhuma unidade cadastrada. Cadastre unidades em Configurações primeiro.</p>
        </div>
      ) : (
        <div className="overflow-auto rounded-[14px] border border-[#e9edf4]">
          <table className={cn('min-w-full border-collapse text-sm', isPerUnit ? 'w-full table-fixed' : 'w-max')}>
            <thead>
              <tr className="bg-muted/40">
                {/* Sticky day column header */}
                <th className="sticky left-0 z-20 w-20 border-b border-r border-[#e9edf4] bg-[#f6f8fb] px-3 py-2.5 text-left text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">
                  Data
                </th>
                {isPerUnit ? (
                  <>
                    <th className="w-[52%] border-b border-r border-[#e9edf4] bg-[#f6f8fb] px-3 py-2.5 text-left text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Turnos</th>
                    <th className="w-[30%] border-b border-r border-[#e9edf4] bg-[#f6f8fb] px-3 py-2.5 text-left text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Folgas &amp; férias</th>
                    <th className="w-[12%] border-b border-[#e9edf4] bg-[#f6f8fb] px-3 py-2.5 text-left text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#94a3b8]">Alertas</th>
                  </>
                ) : activeUnits.map(unit => (
                  <th
                    key={unit.id}
                    className="border-b border-r px-4 py-2.5 text-left font-medium text-muted-foreground min-w-[200px] text-xs uppercase tracking-wider last:border-r-0"
                  >
                    {unit.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {/* ── Previous month preview rows ── */}
              {prevMonthDays.length > 0 && (
                <>
                  <tr>
                    <td
                      colSpan={isPerUnit ? 4 : activeUnits.length + 1}
                      className="sticky left-0 border-b"
                    >
                      <button
                        type="button"
                        aria-expanded={prevExpanded}
                        onClick={() => setPrevExpanded(v => !v)}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/70 bg-muted/30 hover:bg-muted/50 transition-colors"
                      >
                        <span className={`transition-transform ${prevExpanded ? 'rotate-90' : ''}`}>▶</span>
                        {MONTHS[(prevMonthDays[0].prevMonth) - 1]} {prevMonthDays[0].prevYear} — prévia
                        {prevScheduleSourceUnit && (
                          <Badge
                            variant="outline"
                            className="ml-auto border-blue-200 bg-blue-50 text-[9px] normal-case tracking-normal text-blue-700"
                          >
                            Continuidade: {prevScheduleSourceUnit.name}
                          </Badge>
                        )}
                      </button>
                    </td>
                  </tr>
                  {prevExpanded && prevMonthDays.map(({ day, date, dow, dowLabel }) => {
                    const isSunday = dow === 0;
                    const isHoliday = holidaySet.has(date);
                    return (
                      <tr key={`prev-${date}`} className={`border-b ${isHoliday ? 'bg-orange-50 dark:bg-orange-900/10' : isSunday ? 'bg-muted/20' : 'bg-slate-50/50'}`}>
                        <td className={`sticky left-0 z-10 border-r px-3 py-2 align-top ${isHoliday ? 'bg-orange-50 dark:bg-orange-900/10' : isSunday ? 'bg-muted/30' : 'bg-background'}`}>
                          <div className="flex flex-col items-center gap-0.5">
                            <span className={`text-[10px] font-medium uppercase tracking-wider ${isSunday ? 'text-red-400' : 'text-muted-foreground/60'}`}>{dowLabel}</span>
                            <span className={`flex items-center justify-center h-7 w-7 rounded-full text-sm font-bold ${isSunday ? 'text-red-400' : 'text-muted-foreground/60'}`}>{day}</span>
                            {isHoliday && (
                              <span className="text-[9px] font-semibold bg-orange-100 dark:bg-orange-900/40 text-orange-600 dark:text-orange-400 rounded px-1 py-0.5 leading-none">
                                Feriado
                              </span>
                            )}
                          </div>
                        </td>
                        {activeUnits.map(unit => {
                          const cellShifts = prevShiftIndexWithCount[date]?.[unit.id] ?? [];
                          return (
                            <td key={unit.id} colSpan={isPerUnit ? 3 : undefined} className="border-r px-2 py-2 align-top last:border-r-0 min-w-[200px]">
                              <div className={cn('grid gap-1', isPerUnit ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3' : 'grid-cols-1')}>
                                {cellShifts.map(shift => {
                                  const user = effectiveUserMap.get(shift.userId);
                                  const def = shift.shiftDefinitionId ? defMap.get(shift.shiftDefinitionId) : undefined;
                                  return (
                                    <ShiftCard
                                      key={shift.id}
                                      shift={shift}
                                      vacationConflict={vacationConflictForShift(shift)}
                                      userName={user?.username ?? 'Desconhecido'}
                                      userAvatar={user?.avatarUrl}
                                      userColor={user?.color}
                                      shiftDef={def}
                                      canEdit={false}
                                      maxConsecutiveWorkDays={shift.journeyResolution?.maxConsecutiveWorkDays}
                                      onEdit={() => {}}
                                      onDelete={() => {}}
                                    />
                                  );
                                })}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  <tr>
                    <td
                      colSpan={isPerUnit ? 4 : activeUnits.length + 1}
                      className="sticky left-0 px-3 py-1 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground bg-muted/50 border-b"
                    >
                      {MONTHS[schedule.month - 1]} {schedule.year}
                    </td>
                  </tr>
                </>
              )}

              {/* ── Current month rows ── */}
              {renderDays.map(({ day, date, dow, dowLabel, isToday: dayIsToday, week }, dayIdx) => {
                const isSunday = dow === 0;
                const isSaturday = dow === 6;
                const isWeekend = isSunday || isSaturday;
                const isHoliday = holidaySet.has(date);
                const showWeekSeparator = dayIdx === 0 || renderDays[dayIdx - 1].week !== week;
                const weekDays = days.filter((d) => d.week === week);
                const weekCollapsed = collapsedWeeks.has(week);
                const weekTone = WEEK_TONES[(week - 1) % WEEK_TONES.length];
                const weekLabel = weekDays.length > 0
                  ? `${weekDays[0].day} a ${weekDays[weekDays.length - 1].day} de ${MONTHS[schedule.month - 1].toLowerCase()}`
                  : '';

                const rowBg = isHoliday
                  ? 'bg-orange-50 dark:bg-orange-900/10'
                  : dayIsToday ? 'bg-blue-50 dark:bg-blue-900/10'
                  : isWeekend ? 'bg-muted/20' : 'bg-background';

                const stickyBg = isHoliday
                  ? 'bg-orange-50 dark:bg-orange-900/10'
                  : dayIsToday ? 'bg-blue-50 dark:bg-blue-900/10'
                  : isWeekend ? 'bg-muted/30' : 'bg-background';

                return (
                  <React.Fragment key={date}>
                  {showWeekSeparator && (
                    <tr>
                      <td
                        colSpan={isPerUnit ? 4 : activeUnits.length + 1}
                        className={cn('sticky left-0 border-b border-l-4 p-0', weekTone.bar)}
                      >
                        <button
                          type="button"
                          aria-label={`Semana ${week}, ${weekLabel || 'sem dias'}`}
                          aria-expanded={!weekCollapsed}
                          onClick={() => toggleWeek(week)}
                          className={cn(
                            'flex w-full items-center gap-2 bg-white px-3 py-2 text-left text-[10px] font-extrabold uppercase tracking-[0.08em] text-slate-700 transition-colors hover:bg-slate-50',
                          )}
                        >
                          <ChevronRight className={cn('h-3 w-3 shrink-0 transition-transform', !weekCollapsed && 'rotate-90')} strokeWidth={2.6} />
                          <span className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-md border text-[10px] tabular-nums', weekTone.chip)}>{week}</span>
                          <span>Semana {week} · {weekLabel}</span>
                          <span className="ml-auto text-[9.5px] font-bold normal-case tracking-normal opacity-60">
                            {weekCollapsed ? 'Recolhida' : `${weekDays.length} ${weekDays.length === 1 ? 'dia' : 'dias'}`}
                          </span>
                        </button>
                      </td>
                    </tr>
                  )}
                  {!weekCollapsed && <tr
                    data-schedule-date={date}
                    className={cn('group/day border-b transition-colors last:border-b-0 hover:bg-sky-50/80 hover:shadow-[inset_0_0_0_1px_#7dd3fc]', rowBg)}
                  >
                    {/* Day label cell */}
                    <td className={cn('sticky left-0 z-10 border-r px-3 py-2 align-top transition-colors group-hover/day:bg-sky-100 group-hover/day:shadow-[inset_-3px_0_0_#0ea5e9]', stickyBg)}>
                      <div className="flex flex-col items-center gap-0.5">
                        <span className={`text-[10px] font-medium uppercase tracking-wider
                          ${isSunday ? 'text-red-500' : 'text-muted-foreground'}
                        `}>
                          {dowLabel}
                        </span>
                        <span className={`flex items-center justify-center h-7 w-7 rounded-full text-sm font-bold
                          ${dayIsToday
                            ? 'bg-primary text-primary-foreground'
                            : isSunday ? 'text-red-500'
                            : 'text-foreground'
                          }
                        `}>
                          {day}
                        </span>
                        {isHoliday && (
                          <span className="text-[9px] font-semibold bg-orange-100 dark:bg-orange-900/40 text-orange-600 dark:text-orange-400 rounded px-1 py-0.5 leading-none">
                            Feriado
                          </span>
                        )}
                        {isPerUnit && schedule.unitId && closedDateKeys.has(`${date}::${schedule.unitId}`) && (
                          <Badge variant="secondary" className="text-[9px]">Fechado</Badge>
                        )}
                      </div>
                    </td>

                    {/* Unit cells */}
                    {activeUnits.map(unit => {
                      const cellShifts = shiftIndex[date]?.[unit.id] ?? [];
                      const closed = closedDateKeys.has(`${date}::${unit.id}`);
                      const coverageAlert = coverageByCellKey.get(`${date}::${unit.id}`);
                      const dayOffEntries = dayOffIndex[date]?.[unit.id] ?? [];
                      const ghosts = isPerUnit
                        ? Object.values(ghostIndex[date] ?? {}).flat()
                        : [];
                      const visibleDayOffUserIds = new Set(dayOffEntries.map((entry) => entry.userId));
                      const unassignedUsers = operationalUsers.filter((person) => userMatchesDPUnit(person, unit.id, units, kiosks, date)).map((person) => person.id)
                        .filter((userId) => (
                          (userFilter === '__all__' || userFilter === userId)
                          && !occupiedUserDateKeys.has(`${date}::${userId}`)
                          && !visibleDayOffUserIds.has(userId)
                        ))
                        .flatMap((userId) => {
                          const candidate = effectiveUserMap.get(userId);
                          if (!candidate) return [];
                          const vacation = findApprovedVacationInIndex(approvedVacationIndex, userId, date);
                          return [{
                            userId,
                            user: candidate,
                            statusLabel: vacation ? 'Férias' as const : 'Sem turno neste dia' as const,
                          }];
                        })
                        .sort((left, right) => left.user.username.localeCompare(right.user.username, 'pt-BR'));

                      const cellAlerts = alertsByCellKey.get(`${date}::${unit.id}`) ?? [];
                      const workCards = [...cellShifts].sort(compareWorkShiftsByTime).map((shift) => {
                        const user = effectiveUserMap.get(shift.userId);
                        const def = shift.shiftDefinitionId ? defMap.get(shift.shiftDefinitionId) : undefined;
                        return (
                          <ShiftCard
                            key={`own-${shift.id}`}
                            shift={shift}
                            splitJourney={splitJourneyIds.has(shift.id) && !shift.hasConflict}
                            originUnitName={shift.originUnitId ? units.find((item) => item.id === shift.originUnitId)?.name ?? shift.originUnitId : undefined}
                            vacationConflict={vacationConflictForShift(shift)}
                            userName={user?.username ?? 'Desconhecido'}
                            userAvatar={user?.avatarUrl}
                            userColor={user?.color}
                            shiftDef={def}
                            canEdit={canEdit}
                            maxConsecutiveWorkDays={journeyValidation?.people[shift.userId]?.journey?.maxConsecutiveWorkDays}
                            selectionMode={bulkSelectionActive}
                            selected={selectedShiftIds.includes(shift.id)}
                            onSelect={(selectedShift) => toggleSelectedShift(selectedShift.id)}
                            onEdit={(target) => {
                              if (target.manualOrder != null || splitJourneyIds.has(target.id)) setJourneyDialog({ date: target.date, seed: target });
                              else setEditShift(target);
                            }}
                            onDelete={(target) => {
                              if (target.manualOrder != null) setJourneyDialog({ date: target.date, seed: target });
                              else setDeleteTarget(target);
                            }}
                          />
                        );
                      });
                      const ghostTags = [...ghosts]
                        .sort((left, right) => compareWorkShiftsByTime(left.shift, right.shift))
                        .map((ghost) => {
                          const user = effectiveUserMap.get(ghost.shift.userId);
                          if (!user) return null;
                          return (
                            <GhostShiftBadge
                              key={`ghost-${ghost.shift.id}`}
                              shift={ghost.shift}
                              unitName={ghost.unitName}
                              consecutiveDayCount={ghost.consecutiveDayCount}
                              maxConsecutiveWorkDays={journeyValidation?.people[ghost.shift.userId]?.journey?.maxConsecutiveWorkDays}
                              user={user}
                              vacationConflict={vacationConflictForShift(ghost.shift)}
                            />
                          );
                        });
                      const priorSundayDate = isSunday
                        ? format(subDays(parse(date, 'yyyy-MM-dd', new Date()), 7), 'yyyy-MM-dd')
                        : null;
                      const priorSundayDateLabel = priorSundayDate
                        ? format(parse(priorSundayDate, 'yyyy-MM-dd', new Date()), 'dd/MM')
                        : '';
                      const lastSundayTags = priorSundayDate
                        ? (lastSundayShiftsByDate[priorSundayDate] ?? []).map((shift) => {
                          const user = effectiveUserMap.get(shift.userId);
                          if (!user) return null;
                          return (
                            <LastSundayBadge
                              key={`last-sunday-${shift.id}`}
                              user={user}
                              dateLabel={priorSundayDateLabel}
                            />
                          );
                        })
                        : [];
                      const dayOffCards = dayOffEntries.map(({ userId, explicit, shift, sourceUnitId, sourceUnitName }) => {
                        const user = effectiveUserMap.get(userId);
                        if (!user) return null;
                        const shouldRetry = shift?.bizneoSyncStatus === 'failed'
                          || shift?.bizneoSyncStatus === 'publishing'
                          || shift?.bizneoSyncStatus === 'pending';
                        const source = shouldRetry ? 'retry' as const : 'manual' as const;
                        return (
                          <DayOffBadge
                            key={`${date}-${unit.id}-${userId}-${explicit ? 'explicit' : 'predicted'}`}
                            explicit={explicit}
                            shift={shift}
                            user={user}
                            contextLabel={sourceUnitId && !operationalUnitIdsMatch(sourceUnitId, unit.id, units) ? `DSR em ${sourceUnitName}` : undefined}
                            canPublish={canPublishDayOff && !shift?.dayOffDraft && (explicit || canEdit)}
                            canRemove={canPublishDayOff && explicit && Boolean(shift?.dayOffDraft ? shift.scheduleId === schedule.id : shift?.bizneoOperationId)}
                            publishing={publishingDayOffKey === `${userId}::${date}`}
                            removing={removingDayOffKey === `${userId}::${date}`}
                            onPublish={() => !explicit
                              ? void editDraftDayOff({ userId, unitId: unit.id, date }, 'add')
                              : void handlePublishDayOff({
                                scheduleId: shift?.scheduleId,
                                userId,
                                unitId: shift?.unitId ?? unit.id,
                                date,
                                source,
                              })}
                            onRemove={() => {
                              if (!shift) return;
                              if (shift.dayOffDraft) {
                                void editDraftDayOff({ userId, unitId: shift.unitId, date }, 'remove');
                                return;
                              }
                              setDayOffRemovalTarget({ shift, userName: user.username, unitName: sourceUnitName });
                            }}
                            conflictsWithWork={workDayOffConflictKeys.has(`${userId}::${date}`)}
                          />
                        );
                      });
                      const unassignedCards = unassignedUsers.map((candidate) => (
                        <UnassignedBadge
                          key={`${date}-${unit.id}-${candidate.userId}-unassigned`}
                          user={candidate.user}
                          statusLabel={candidate.statusLabel}
                        />
                      ));
                      const diaristScheduleId = diaristSchedulesByUnit.get(unit.id);
                      const canAddDiaristCoverage = canPublishDiaristCoverage && !unit.isArchived && !closed
                        && date >= (diaristTodayByUnit.get(unit.id) ?? '');
                      const diaristCards = diaristScheduleId ? (diaristCoveragesByCell.get(`${date}::${unit.id}`) ?? [])
                        .filter(item => userFilter === '__all__' || item.replacedUserId === userFilter)
                        .map(item => (
                          <button type="button" key={item.id}
                            aria-label={`Cobertura de ${item.diaristName}${item.status === 'cancelled' ? ', cancelada' : ''}`}
                            className="min-w-0 space-y-1 rounded-lg border bg-card px-2.5 py-2 text-left text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                            onClick={() => setDiaristTarget({ scheduleId: diaristScheduleId, unit, date, coverageId: item.id })}>
                            <span className="block font-semibold">{item.diaristName}</span>
                            <span className="block text-muted-foreground">Diarista · {item.shiftName}</span>
                            <span className="block text-muted-foreground">{item.startTime}–{item.endTime}{coverageEndsNextDay(item) ? ' do dia seguinte' : ''}{item.status === 'cancelled' ? ' · Cancelada' : ''}</span>
                          </button>
                        )) : [];
                      const canAddDayOff = canEdit && canPublishDayOff;
                      const addShiftButton = canEdit || canAddDayOff || canLaunchAbsence || (diaristScheduleId && canAddDiaristCoverage) ? (
                        <DayLaunchMenu
                          closed={closed}
                          canShift={canEdit && !closed}
                          onSetClosed={canEdit && !savingClosedDay && closureTargets.some((target) => target.unitId === unit.id)
                            ? () => void setClosedDay(date, closureTargets.filter((target) => target.unitId === unit.id), !closed) : undefined}
                          canDayOff={canAddDayOff}
                          canAbsence={canLaunchAbsence}
                          onShift={() => setAddDialog({ date, unitId: unit.id })}
                          onJourney={journeySchedules.some((item) => item.id === schedule.id)
                            ? () => setJourneyDialog({ date }) : undefined}
                          onDiarist={diaristScheduleId && canAddDiaristCoverage ? () => setDiaristTarget({ scheduleId: diaristScheduleId, unit, date }) : undefined}
                          onDayOff={() => setManualDayOffDialog({ date, unitId: unit.id })}
                          onAbsence={() => setAbsencePicker({ date, unitId: unit.id })}
                        />
                      ) : null;

                      return (
                        <td key={unit.id} colSpan={isPerUnit ? 3 : undefined} className="min-w-0 border-r p-0 align-top last:border-r-0">
                          {isPerUnit ? (
                            <div className="grid min-h-[52px] grid-cols-[55%_32%_13%] divide-x divide-[#eef1f6]">
                            <div className="min-w-0 p-2">
                              <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-1">
                                {closed && <span className="text-xs font-semibold text-muted-foreground">Fechado</span>}
                                {workCards}
                                {diaristCards}
                                {addShiftButton}
                              </div>
                              {(ghostTags.some(Boolean) || lastSundayTags.some(Boolean)) && (
                                <div className="mt-1.5 flex flex-col gap-1 border-t border-dashed border-[#e3e9f1] pt-1.5">
                                  {ghostTags.some(Boolean) && (
                                    <div className="flex items-start gap-1.5">
                                      <span className="shrink-0 pt-1 text-[8.5px] font-extrabold uppercase tracking-[0.08em] text-[#a3aec0]">Em outras unidades</span>
                                      <div className="flex min-w-0 flex-wrap gap-1">{ghostTags}</div>
                                    </div>
                                  )}
                                  {lastSundayTags.some(Boolean) && (
                                    <div className="flex items-start gap-1.5">
                                      <span className="shrink-0 pt-1 text-[8.5px] font-extrabold uppercase tracking-[0.08em] text-[#a3aec0]">Domingo passado</span>
                                      <div className="flex min-w-0 flex-wrap gap-1">{lastSundayTags}</div>
                                    </div>
                                  )}
                                </div>
                              )}
                              </div>
                              <div className="flex min-w-0 flex-col gap-1 p-2">
                                {dayOffCards}
                                {!closed && unassignedCards}
                              </div>
                              <div className="flex min-w-0 flex-col gap-1 p-2">
                                {coverageAlert ? (
                                  <CoverageStatus
                                    coverage={coverageAlert}
                                    canEditDemand={canEdit && coverageAlert.mode === 'on_demand'}
                                    onEditDemand={() => setCoverageDemandDialog({ date, unit })}
                                  />
                                ) : null}
                                {cellAlerts
                                  .filter((alert) => alert.key !== 'coverage' && alert.key !== 'unplanned')
                                  .map((alert) => (
                                    <div
                                      key={alert.key}
                                      className={cn(
                                        'flex items-start gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium',
                                        alert.tone === 'danger'
                                          ? 'border-destructive/30 bg-destructive/5 text-destructive'
                                          : 'border-amber-300 bg-amber-50/70 text-amber-800 dark:border-amber-800 dark:bg-amber-950/20 dark:text-amber-300',
                                      )}
                                    >
                                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                      <span>{alert.label}</span>
                                    </div>
                                  ))}
                                {!coverageAlert && cellAlerts.length === 0 && (
                                  <p className="px-1 py-2 text-[11px] text-muted-foreground">{closed ? 'Unidade fechada.' : 'Sem alertas.'}</p>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col gap-1 p-2">
                              {coverageAlert ? (
                                <CoverageStatus
                                  coverage={coverageAlert}
                                  canEditDemand={canEdit && coverageAlert.mode === 'on_demand'}
                                  onEditDemand={() => setCoverageDemandDialog({ date, unit })}
                                />
                              ) : null}
                              {workCards}
                              {diaristCards}
                              {dayOffCards}
                              {unassignedCards}
                              {addShiftButton}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>}
                  </React.Fragment>
                );
              })}
              {renderDays.length === 0 && (
                <tr>
                  <td colSpan={isPerUnit ? 4 : activeUnits.length + 1} className="px-4 py-12 text-center text-sm text-muted-foreground">
                    Nenhuma ocorrência encontrada nos filtros atuais.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
        </div>

      </div>
      </div>

      <Dialog open={manageDaysOpen && canEdit} onOpenChange={setManageDaysOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Gerenciar dias</DialogTitle>
            <DialogDescription>Defina o funcionamento da data nas unidades selecionadas.</DialogDescription>
          </DialogHeader>
          <label className="block space-y-1 text-sm font-medium">
            <span>Data</span>
            <Input type="date" min={days[0]?.date} max={days.at(-1)?.date}
              value={managedDate} onChange={(event) => setManagedDate(event.target.value)} />
          </label>
          <fieldset className="max-h-52 space-y-1 overflow-y-auto">
            <legend className="mb-1 text-sm font-medium">Unidades</legend>
            {closureTargets.map((target) => (
              <label key={target.id} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted">
                <input type="checkbox" checked={managedScheduleIds.includes(target.id)}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setManagedScheduleIds((ids) => checked ? [...ids, target.id] : ids.filter((id) => id !== target.id));
                  }} />
                <span className="flex-1">{units.find((unit) => unit.id === target.unitId)?.name ?? target.unitId}</span>
                {closedDateKeys.has(`${managedDate}::${target.unitId}`) && <Badge variant="secondary">Fechado</Badge>}
              </label>
            ))}
          </fieldset>
          {singleTarget && (
            <dl className="grid grid-cols-2 gap-2 rounded-lg border p-3 text-sm">
              <div><dt className="text-muted-foreground">Dias de funcionamento</dt><dd className="text-xl font-bold">{operatingDays ?? '—'}</dd></div>
              <div><dt className="text-muted-foreground">Dias fechados no mês</dt><dd className="text-xl font-bold">{singleClosedDates.length}</dd></div>
            </dl>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={savingClosedDay || !days.some((day) => day.date === managedDate)
              || !selectedClosureTargets.some((target) => closedDateKeys.has(`${managedDate}::${target.unitId}`))}
              onClick={() => void setClosedDay(managedDate, selectedClosureTargets, false)}>Reabrir dia</Button>
            <Button type="button" disabled={savingClosedDay || !days.some((day) => day.date === managedDate)
              || !selectedClosureTargets.some((target) => !closedDateKeys.has(`${managedDate}::${target.unitId}`))}
              onClick={() => void setClosedDay(managedDate, selectedClosureTargets, true)}>Fechar dia</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={canEdit && bulkSelectionActive && bulkEditDialogOpen} onOpenChange={setBulkEditDialogOpen}>
        <DialogContent flush hideClose className="max-h-[90vh] gap-0 overflow-hidden sm:max-w-[560px]">
          <DialogTitle className="sr-only">Edição em lote</DialogTitle>
          <DPBulkShiftEditPanel
            selectedShifts={selectedBulkShifts}
            allCurrentShifts={shifts}
            previousShifts={isPerUnit ? [...prevShifts, ...prevSiblingShifts] : prevShifts}
            siblingShifts={siblingShifts}
            shiftDefinitions={shiftDefinitions}
            people={bulkPeople.map((u) => ({ id: u.id, name: u.username }))}
            dayOffDatesByUser={dayOffOccupied}
            vacationDatesByUser={vacationDatesByUser}
            visiblePeople={visiblePeople}
            onTogglePerson={toggleShiftSelectionGroup}
            onRemoveSelected={removeShiftSelectionGroup}
            applyShiftsBatch={applyShiftsBatch}
            onApplied={resetBulkSelection}
            onCancel={() => setBulkEditDialogOpen(false)}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={canEdit && bulkCreateActive && !!schedule.unitId} onOpenChange={(open) => { if (!open) resetBulkCreate(); }}>
        <DialogContent flush hideClose className="max-h-[90vh] gap-0 overflow-hidden sm:max-w-[560px]">
          <DialogTitle className="sr-only">Preencher em lote</DialogTitle>
          <DPBulkShiftCreatePanel
            people={bulkPeople.map((person) => ({ id: person.id, name: person.username }))}
            dates={days.map((day) => ({ date: day.date, label: String(day.day), dowLabel: day.dowLabel }))}
            shiftDefinitions={shiftDefinitions}
            existingShifts={workShifts}
            dayOffDatesByUser={dayOffOccupied}
            vacationDatesByUser={vacationDatesByUser}
            siblingOccupied={siblingOccupied}
            applyShiftsBatch={applyShiftsBatch}
            onApplied={resetBulkCreate}
            onCancel={resetBulkCreate}
          />
        </DialogContent>
      </Dialog>

      {/* Dialogs */}
      <Dialog open={vtDialogOpen} onOpenChange={setVtDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Vale-transporte da escala</DialogTitle>
            <DialogDescription>
              Valor calculado por dias únicos trabalhados em {MONTHS[schedule.month - 1].toLowerCase()} de {schedule.year}.
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-xl border">
            <div className="flex items-center justify-between border-b bg-muted/30 px-4 py-3">
              <span className="text-sm font-medium">Total da unidade</span>
              <span className="text-lg font-bold">{vtStats.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
            </div>
            {vtStats.breakdown.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nenhum colaborador com VT nesta escala.</p>
            ) : (
              <div className="max-h-[50vh] divide-y overflow-y-auto">
                {vtStats.breakdown.map((row) => (
                  <div key={row.name} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 px-4 py-3 text-sm">
                    <span className="truncate font-medium">{row.name}</span>
                    <span className="text-muted-foreground">{row.days} dia{row.days === 1 ? '' : 's'}</span>
                    <div className="text-right">
                      <p className="font-semibold">{row.total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</p>
                      {row.siblingTotal > 0 && (
                        <p className="text-[10px] text-muted-foreground">
                          Outras unidades: {row.siblingTotal.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {diaristTarget && canReadDiaristCoverage && (diaristTarget.coverageId || canPublishDiaristCoverage) && diaristSchedulesByUnit.get(diaristTarget.unit.id) === diaristTarget.scheduleId && (
        <DiaristCoverageDialog
          key={diaristTarget.coverageId ?? `${diaristTarget.scheduleId}:${diaristTarget.date}`}
          target={diaristTarget}
          days={days.map(day => ({ date: day.date, closed: closedDateKeys.has(`${day.date}::${diaristTarget.unit.id}`) }))}
          shifts={shiftDefinitions.filter(definition => !definition.isArchived
            && shiftDefinitionMatchesUnit(definition, diaristTarget.unit.id))}
          people={operationalUsers}
          canManageDirectory={canManageDiaristDirectory}
          canPublish={canPublishDiaristCoverage && !diaristTarget.unit.isArchived}
          onClose={() => setDiaristTarget(null)}
          onSaved={(message, items) => {
            applyDiaristCoverageChanges(diaristTarget.scheduleId, items);
            setDiaristTarget(null);
            toast({ title: message });
          }}
        />
      )}
      {coverageDemandDialog ? (
        <CoverageDemandDialog
          scheduleId={schedule.id}
          unit={coverageDemandDialog.unit}
          date={coverageDemandDialog.date}
          initialWindows={coverageDemands[coverageDemandDialog.date] ?? []}
          open
          onOpenChange={(open) => { if (!open) setCoverageDemandDialog(null); }}
          onSaved={(date, windows) => {
            setCoverageDemands((current) => {
              const next = { ...current };
              if (windows.length > 0) next[date] = windows;
              else delete next[date];
              return next;
            });
            void fetchSchedule(schedule.id).then((fresh) => {
              setPublication(fresh);
              setSchedules(schedules.map((item) => item.id === fresh.id ? fresh : item));
            }).catch(() => undefined);
          }}
        />
      ) : null}

      {journeyDialog && <DPManualJourneyDialog
        date={journeyDialog.date}
        originScheduleId={schedule.id}
        schedules={journeySchedules}
        people={operationalUsers}
        seed={journeyDialog.seed}
        onClose={() => setJourneyDialog(null)}
      />}

      <ShiftDialog
        scheduleId={schedule.id}
        defaultDate={addDialog?.date}
        defaultUnitId={addDialog?.unitId}
        units={activeUnits}
        relatedUnits={accessibleUnits}
        shiftDefinitions={shiftDefinitions}
        open={!!addDialog}
        onOpenChange={open => { if (!open) setAddDialog(null); }}
        siblingOccupied={isPerUnit ? siblingOccupied : undefined}
        siblingDraftIds={siblingIds}
        dayOffOccupied={dayOffOccupied}
        vacations={vacations}
      />

      <ManualDayOffDialog
        mode="absence"
        open={!!absencePicker}
        onOpenChange={(open) => { if (!open) setAbsencePicker(null); }}
        date={absencePicker?.date ?? ''}
        unit={activeUnits.find((unit) => unit.id === absencePicker?.unitId)}
        users={absencePickerUsers}
        onConfirm={async (userId) => { setAbsenceLaunch({ date: absencePicker?.date ?? '', userId }); return true; }}
      />
      <AbsencePreviewPanel
        open={!!absenceLaunch}
        onOpenChange={(open) => { if (!open) setAbsenceLaunch(null); }}
        firebaseUser={firebaseUser}
        beneficiaryUid={absenceLaunch?.userId}
        beneficiaryName={operationalUsers.find((person) => person.id === absenceLaunch?.userId)?.username}
        initialDate={absenceLaunch?.date}
        onDraftCreated={() => setAbsenceLaunch(null)}
      />

      <ManualDayOffDialog
        open={!!manualDayOffDialog}
        onOpenChange={(open) => { if (!open) setManualDayOffDialog(null); }}
        date={manualDayOffDialog?.date ?? ''}
        unit={activeUnits.find((unit) => unit.id === manualDayOffDialog?.unitId)}
        users={manualDayOffUsers}
        onConfirm={(userId) => editDraftDayOff({
          userId,
          unitId: manualDayOffDialog?.unitId ?? '',
          date: manualDayOffDialog?.date ?? '',
        }, 'add')}
      />

      <ShiftDialog
        scheduleId={schedule.id}
        shift={editShift}
        onEditJourney={editShift && journeySchedules.some((item) => item.id === schedule.id) ? () => {
          setJourneyDialog({ date: editShift.date, seed: editShift });
          setEditShift(null);
        } : undefined}
        units={activeUnits}
        relatedUnits={accessibleUnits}
        shiftDefinitions={shiftDefinitions}
        open={!!editShift}
        onOpenChange={open => { if (!open) setEditShift(null); }}
        siblingOccupied={isPerUnit ? siblingOccupied : undefined}
        siblingDraftIds={siblingIds}
        dayOffOccupied={dayOffOccupied}
        vacations={vacations}
        onDelete={(shift) => {
          setEditShift(null);
          setDeleteTarget(shift);
        }}
      />

      <AlertDialog open={!!publicationGroup} onOpenChange={(open) => { if (!open && !publishing) setPublicationGroup(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Publicar escalas vinculadas?</AlertDialogTitle>
            <AlertDialogDescription>
              Todos os rascunhos abaixo serão publicados juntos, incluindo as demais alterações que estiverem neles.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {publicationGroup?.map(({ scheduleId }) => <li key={scheduleId}>
              {units.find(({ id }) => id === schedules.find((item) => item.id === scheduleId)?.unitId)?.name ?? scheduleId}
            </li>)}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={publishing}>Cancelar</AlertDialogCancel>
            <Button disabled={publishing || !publicationGroup} onClick={() => { if (publicationGroup) void handlePublish(publicationGroup); }}>
              {publishing ? 'Publicando…' : 'Publicar em conjunto'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!dayOffRemovalTarget}
        onOpenChange={(open) => {
          if (!open && !removingDayOffKey) setDayOffRemovalTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover DSR?</AlertDialogTitle>
            <AlertDialogDescription>
              O DSR de {dayOffRemovalTarget?.userName} em{' '}
              {dayOffRemovalTarget?.shift.date
                ? format(parseISO(dayOffRemovalTarget.shift.date), "dd 'de' MMMM", { locale: ptBR })
                : ''}{' '}
              ({dayOffRemovalTarget?.unitName}) será removida do Bizneo e do Coala One. Se a remoção externa falhar, o registro será mantido para nova tentativa.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!removingDayOffKey}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmDayOffRemoval();
              }}
              disabled={!!removingDayOffKey}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {removingDayOffKey ? 'Removendo...' : 'Remover DSR'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remover turno?</AlertDialogTitle>
            <AlertDialogDescription>
              O turno de {deleteTarget?.startTime}–{deleteTarget?.endTime} em{' '}
              {deleteTarget?.date
                ? format(parseISO(deleteTarget.date), "dd 'de' MMMM", { locale: ptBR })
                : ''}{' '}
              será removido permanentemente.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? 'Removendo...' : 'Remover'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
