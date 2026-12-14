"use client";
import { DayCorrectionsPanel } from "./day-corrections-panel";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";
import { ChevronLeft, ChevronRight, FileText, Info, X } from "lucide-react";
import * as DialogPrimitive from "@radix-ui/react-dialog";

import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { Textarea } from "@/components/ui/textarea";
import { actOnAbsenceRequest, getAbsenceRequest, openAbsenceAttachment } from "@/features/dp/absences/requests/client";
import type { AbsenceActionInput } from "@/features/dp/absences/requests/workflow-schemas";
import type { AbsenceRequestDto } from "@/features/dp/absences/requests/workflow-types";
import { absenceStatus, durationLabel, incidentFact, INCIDENTS } from "@/features/dp/rep-p/day-list";
import { fiscalClock, INCIDENT_SEVERITY, type DayView } from "@/features/dp/rep-p/day-model";
import { purposeLabel } from "@/features/dp/rep-p/record-strip";
import type { BankStatementLine } from "@/features/dp/time-bank/core";
import { payrollLabel } from "./bank-review-model";
import { REASON_LABELS } from "@/features/dp/time-bank/time-bank-card";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { cn } from "@/lib/utils";

import { DayCheckCard, type ClosureMarkChange, type DayCheckState } from "./closure-marks-cards";
import { DayReleaseCard, type DayReleaseState } from "./day-release-card";
import { OvertimeDayCard, type OvertimeMonthState } from "./overtime-decision-card";
import { breakSummary, dayTimeline, suppressedBreakNote, type QueueTag } from "./closure-day-view";
import { dayNeedsTreatment } from "./closure-person-record-model";
import { ADJUSTMENT_KIND_LABELS, ADJUSTMENT_STATUS_LABELS, type AdjustmentView } from "./types";

const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const OPEN_ABSENCE = ["submitted", "in_review", "adjustments_requested"];
const dateBR = (value: string) => value.slice(0, 10).split("-").reverse().join("/");
const whenBR = (value: string | null | undefined) => value ? `${dateBR(value)} às ${new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : "—";
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to.slice(0, 10)}T12:00:00Z`) - Date.parse(`${from.slice(0, 10)}T12:00:00Z`)) / 86_400_000);

export { dayNeedsTreatment };

type DayChecks = { of: (date: string) => DayCheckState | null; act: (change: ClosureMarkChange) => Promise<void>; onAbonoChanged: () => void };
type BankLines = { policyName: string | null; lines: BankStatementLine[] } | null;

/**
 * Cobertura do dia pela ausência: só um pedido de dia inteiro, já carregado e ainda válido, cobre "dia sem batidas" e
 * "batidas ímpares". Pedido por horas, ainda carregando ou ilegível não cobre (o alerta continua). Só a ausência aprovada
 * permite dizer que nenhuma batida era esperada; em análise, a cobertura depende da decisão.
 */
export function absenceCoverage(dayAbsence: DayView["absence"], request: { unit: "day" | "hour"; status: string } | null) {
  const alive = Boolean(dayAbsence && request && !["rejected", "cancelled"].includes(request.status));
  const fullDay = alive && request!.unit === "day";
  return {
    fullDay,
    approved: fullDay && request!.status === "approved",
    covers: (incident: string) => fullDay && (incident === "missing" || incident === "odd"),
  };
}

/**
 * Modo foco do saneamento: um dia por vez em tela ampla, com o que precisa de decisão em cima e as evidências embaixo.
 * O ponto é de uso exclusivo do colaborador: aqui o DP só decide pedidos feitos por ele (ajuste e ausência) e consulta
 * batidas e política; nada grava batida ou pedido em nome da pessoa. Clicar fora não fecha (Esc e "Fechar" fecham).
 */
export function ClosureFocusMode({ open, onOpenChange, startDate, queueDates, dayState, tagOf, statusOf, competenceLabel, days, today, adjustments, bank, unitNames, employeeName, employeeUid, firebaseUser, onChanged, overtime, onOvertimeSaved, release, checks }: {
  /** Aviso conferido e abono de falta automática. */
  checks?: DayChecks;
  /** Liberação de alerta dentro do modal; ausente onde não se fecha competência. */
  release?: { competence: string; of: (date: string) => DayReleaseState | null; onReleased: (fingerprint: string) => void };
  open: boolean;
  /** Hora extra por dia do mês aberto; ausente onde o modal não define destino. */
  overtime?: OvertimeMonthState;
  onOvertimeSaved?: () => void;
  onOpenChange: (open: boolean) => void;
  startDate: string | null;
  /** Fila de dias a tratar de quem abre o modal; sem ela, todos os dias que pedem ação. */
  queueDates?: string[];
  /** Só o que o servidor ou um pedido aberto garantem: trava ou liberado. Sem resposta, nada é afirmado. */
  dayState?: (date: string) => "blocks" | "released" | null;
  competenceLabel?: string;
  /** Rótulo de cada dia na fila, calculado por quem conhece a resposta do servidor. */
  tagOf?: (date: string) => QueueTag | null;
  /** Situação do dia no cabeçalho (OK ou A tratar); ocorrência de dia OK fica sem cor. */
  statusOf?: (date: string) => "ok" | "to_treat" | null;
  days: DayView[];
  today: string;
  adjustments: AdjustmentView[];
  bank: BankLines;
  unitNames: Map<string, string>;
  employeeName: string;
  employeeUid: string;
  firebaseUser: FirebaseUser | null;
  onChanged: () => void;
}) {
  const queue = useMemo(() => queueDates ?? days.filter((day) => dayNeedsTreatment(day, adjustments, today)).map((day) => day.date), [queueDates, days, adjustments, today]);
  const [date, setDate] = useState<string | null>(startDate);
  useEffect(() => { if (open) setDate(startDate ?? queue[0] ?? null); }, [open, startDate]); // eslint-disable-line react-hooks/exhaustive-deps
  const day = days.find((item) => item.date === date) ?? null;
  const position = date ? queue.indexOf(date) : -1;
  const status = date ? statusOf?.(date) ?? null : null;
  const next = position >= 0 ? queue[position + 1] : queue.find((item) => item > (date ?? ""));
  const previous = position > 0 ? queue[position - 1] : null;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-(--ds-scrim)" />
        <DialogPrimitive.Content onInteractOutside={(event) => event.preventDefault()} onPointerDownOutside={(event) => event.preventDefault()}
          className="fixed inset-2 z-50 mx-auto flex max-w-[1240px] flex-col overflow-hidden rounded-[20px] bg-ds-warm font-ds shadow-ds-side outline-hidden md:inset-8">
          {day ? <>
            <header className="space-y-3 border-b border-ds-border bg-ds-surface px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span className="basis-full text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-muted">{[employeeName, competenceLabel, "tratar o dia"].filter(Boolean).join(" · ")}</span>
                <DialogPrimitive.Title className="text-xl font-black text-ds-ink">{WEEKDAYS[new Date(`${day.date}T12:00:00Z`).getUTCDay()]}, {dateBR(day.date)}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="sr-only">Tratamento do dia de {employeeName} no saneamento da folha.</DialogPrimitive.Description>
                {status ? <StatusPill variant={status === "ok" ? "ok" : "danger"}>{status === "ok" ? "✓ OK" : "A tratar"}</StatusPill> : null}
                {day.incidents.map((incident) => <StatusPill key={incident} variant={status === "ok" ? "neutral" : INCIDENT_SEVERITY[incident] === "danger" ? "danger" : "warn"}>{INCIDENTS[incident].label}</StatusPill>)}
                {day.absence ? <StatusPill variant={absenceStatus(day.absence.status, day.absence.approvedByInaction).variant}>{day.absence.typeName} · {absenceStatus(day.absence.status, day.absence.approvedByInaction).label}</StatusPill> : null}
                {dayState?.(day.date) === "blocks" ? <StatusPill variant="danger">Trava o fechamento</StatusPill> : null}
                {!statusOf && dayState?.(day.date) === "released" ? <StatusPill variant="neutral">Liberado pelo RH</StatusPill> : null}
                <span className="ml-auto text-xs font-bold text-ds-ink-muted">{position >= 0 ? `Dia ${position + 1} de ${queue.length} a tratar` : `${queue.length} ${queue.length === 1 ? "dia" : "dias"} a tratar`}</span>
                <DialogPrimitive.Close asChild><Button variant="ds-secondary" size="sm"><X className="h-4 w-4" aria-hidden /> Fechar</Button></DialogPrimitive.Close>
              </div>
              {queue.length ? <nav aria-label="Dias a tratar" className="flex gap-1.5 overflow-x-auto pb-0.5">
                {queue.map((item) => {
                  const tag = tagOf?.(item) ?? null;
                  return <button key={item} type="button" aria-current={item === day.date ? "step" : undefined} onClick={() => setDate(item)}
                    className={cn("flex min-w-[74px] shrink-0 flex-col items-start rounded-ds-md border bg-ds-surface px-2.5 py-1.5 text-left",
                      item === day.date ? "border-ds-ink shadow-[inset_0_0_0_1px_var(--ds-ink)]" : "border-ds-border hover:border-ds-ink-faint")}>
                    <span className="font-ds-mono text-[12px] font-extrabold text-ds-ink">{item.slice(8, 10)}/{item.slice(5, 7)}</span>
                    <span className={cn("text-[10.5px] font-extrabold", tag?.tone === "ok" ? "text-ds-ok" : "text-ds-danger")}>{tag?.label}</span>
                  </button>;
                })}
              </nav> : null}
            </header>
            <div className="flex-1 overflow-y-auto px-5 py-4">
              <FocusDay key={day.date} day={day} adjustments={adjustments.filter((item) => item.workDate === day.date)} bank={bank} unitNames={unitNames}
                employeeName={employeeName} employeeUid={employeeUid} firebaseUser={firebaseUser} onChanged={onChanged} overtime={overtime} onOvertimeSaved={onOvertimeSaved} release={release} checks={checks} />
            </div>
            <footer className="flex flex-wrap items-center gap-2 border-t border-ds-border bg-ds-surface px-5 py-3">
              <Button variant="ds-secondary" size="sm" disabled={!previous} onClick={() => previous && setDate(previous)}><ChevronLeft className="h-4 w-4" aria-hidden /> Anterior</Button>
              <p className="min-w-0 flex-1 text-xs text-ds-ink-muted">O ponto é de uso exclusivo do colaborador: o DP não ajusta batida nem lança pedido por ele. Aqui você decide os pedidos feitos por {employeeName.split(" ")[0]}.</p>
              {next ? <Button variant="primary-page" size="sm" onClick={() => setDate(next)}>Próximo a tratar <ChevronRight className="h-4 w-4" aria-hidden /></Button>
                : <DialogPrimitive.Close asChild><Button variant="primary-page" size="sm">Concluir</Button></DialogPrimitive.Close>}
            </footer>
          </> : (
            <div className="grid flex-1 place-items-center p-8 text-center">
              <div className="space-y-3">
                <DialogPrimitive.Title className="text-lg font-black text-ds-ink">Nenhum dia a tratar</DialogPrimitive.Title>
                <DialogPrimitive.Description className="text-sm text-ds-ink-muted">Todos os dias deste mês estão sem pendência.</DialogPrimitive.Description>
                <DialogPrimitive.Close asChild><Button variant="ds-secondary" size="sm">Fechar</Button></DialogPrimitive.Close>
              </div>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Zone({ index, title, aside, children }: { index: number; title: string; aside?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div className="flex items-baseline gap-2">
        <h3 className="text-[10.5px] font-black uppercase tracking-[0.16em] text-ds-ink-muted">{index} · {title}</h3>
        {aside ? <span className="text-[11.5px] font-bold text-ds-ink-faint">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

function Card({ title, aside, children, className }: { title: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("overflow-hidden rounded-ds-btn-lg border border-ds-border bg-ds-surface", className)}>
      <header className="flex items-center justify-between gap-2 border-b border-ds-divider px-4 py-2.5">
        <h4 className="text-sm font-black text-ds-ink">{title}</h4>{aside}
      </header>
      {children}
    </section>
  );
}

function FocusDay({ day, adjustments, bank, unitNames, employeeName, employeeUid, firebaseUser, onChanged, overtime, onOvertimeSaved, release, checks }: {
  checks?: DayChecks;
  release?: { competence: string; of: (date: string) => DayReleaseState | null; onReleased: (fingerprint: string) => void };
  day: DayView; adjustments: AdjustmentView[]; bank: BankLines; unitNames: Map<string, string>; employeeName: string; employeeUid: string;
  firebaseUser: FirebaseUser | null; onChanged: () => void; overtime?: OvertimeMonthState; onOvertimeSaved?: () => void;
}) {
  const work = day.shift?.type === "work" ? day.shift : null;
  const [absence, setAbsence] = useState<AbsenceRequestDto | null>(null);
  const [absenceError, setAbsenceError] = useState<string | null>(null);
  const absenceId = day.absence?.id ?? null;
  const loadAbsence = useCallback(async () => {
    if (!absenceId || !firebaseUser) return;
    setAbsenceError(null);
    try { setAbsence((await getAbsenceRequest(firebaseUser, absenceId)).request); }
    catch (cause) { setAbsenceError(errorMessageOf(cause, "Não foi possível abrir o pedido de ausência.")); }
  }, [absenceId, firebaseUser]);
  useEffect(() => { void loadAbsence(); }, [loadAbsence]);

  // Ausência do dia inteiro carregada e válida cobre o dia sem batida: a pendência passa a ser decidir o pedido.
  const coverage = absenceCoverage(day.absence, absence ? { unit: absence.unit, status: absence.status } : null);
  const fullDay = coverage.fullDay;
  const covered = coverage.covers;
  const alerts = day.incidents.filter((incident) => !covered(incident));
  const coveredAlerts = day.incidents.filter(covered);
  const pendingAdjustments = adjustments.filter((item) => item.status === "in_review");
  const decisions = alerts.length + pendingAdjustments.length + (day.absence && OPEN_ABSENCE.includes(day.absence.status) ? 1 : 0);
  const odd = day.markings.length % 2 === 1 || (work && day.markings.length > 0 && day.markings.length < 4);
  const lines = (bank?.lines ?? []).filter((item) => item.date === day.date);

  const timeline = dayTimeline(day);
  const pause = breakSummary(day);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">
      <Zone index={1} title="Evidências do dia">
        <div className="space-y-3">
      <div className="grid gap-3 rounded-ds-btn-lg border border-ds-border bg-ds-surface px-4 py-3 grid-cols-2 xl:grid-cols-4">
        {[["Escala", work ? `${work.shiftName ?? "Turno"} · ${work.startTime}–${work.endTime}` : day.shift ? "DSR" : "Sem escala", work?.unitName ?? null],
          ["Trabalhado", day.markings.length ? durationLabel(day.workedMinutes) : "—", odd ? "só períodos fechados" : day.plannedWorkMinutes ? `de ${durationLabel(day.plannedWorkMinutes)} previstos` : null],
          ["Intervalo", !odd && day.breakMinutes !== null ? durationLabel(day.breakMinutes) : "—", odd ? "indisponível: falta batida" : null],
          ["Resultado", odd || day.balanceMinutes === null ? "—" : durationLabel(day.balanceMinutes, true), odd ? "falta batida" : "prévia"]].map(([label, value, hint]) => (
          <div key={label as string} className="min-w-0">
            <span className="block text-[10.5px] font-bold text-ds-ink-muted">{label}</span>
            <span className="block break-words font-ds-mono text-[15px] font-extrabold text-ds-ink">{value}</span>
            {hint ? <span className="block truncate text-[10.5px] font-semibold text-ds-ink-muted">{hint}</span> : null}
          </div>
        ))}
      </div>

          {timeline ? <Card title="Linha do dia" aside={<span className="text-xs text-ds-ink-faint">{timeline.shift ? "faixa clara = turno" : day.shift?.type === "day_off" ? "folga" : "sem turno definido"}</span>}>
            <div className="px-6 pb-2 pt-3">
              <div className="relative h-12" role="img" aria-label={timeline.marks.length ? `Batidas às ${timeline.marks.map((mark) => mark.included ? `${mark.time} (incluída por ajuste)` : mark.time).join(", ")}` : "Sem batidas"}>
                <div className="absolute inset-x-0 top-6 h-2.5 rounded-full bg-ds-neutral-bg" />
                {timeline.shift ? <div className="absolute top-5 h-[18px] rounded-ds-sm border border-dashed border-ds-ink-faint" style={{ left: `${timeline.shift.left}%`, width: `${timeline.shift.width}%` }} /> : null}
                {timeline.segments.map((segment, index) => <div key={index} className="absolute top-6 h-2.5 rounded-full bg-ds-ok" style={{ left: `${segment.left}%`, width: `${segment.width}%` }} />)}
                {timeline.marks.map((mark, index) => <span key={mark.key} className={cn("absolute -translate-x-1/2 font-ds-mono text-[10.5px] font-bold text-ds-ink", index % 2 ? "top-10" : "top-0")} style={{ left: `${mark.left}%` }}>{mark.included ? `+${mark.time}` : mark.time}</span>)}
              </div>
              <div className="mt-2 flex justify-between font-ds-mono text-[10.5px] text-ds-ink-muted">{timeline.ticks.map((tick) => <span key={tick}>{tick}</span>)}</div>
            </div>
          </Card> : null}
          {pause ? <Card title="Intervalo do dia">
            <dl className="grid grid-cols-3 gap-3 px-4 py-3">
              {([["Previsto", durationLabel(pause.expected)], ["Feito", durationLabel(pause.done)], ["Diferença", durationLabel(pause.difference, true)]] as const).map(([label, value]) =>
                <div key={label}><dt className="text-[10.5px] font-bold text-ds-ink-muted">{label}</dt><dd className="font-ds-mono text-[15px] font-extrabold text-ds-ink">{value}</dd></div>)}
            </dl>
          </Card> : null}
          <Card title="Batidas" aside={<span className="text-xs text-ds-ink-faint">{day.markings.length}{work ? ` de ${Math.max(4, day.markings.length)}` : ""}</span>}>
            <div className="space-y-2.5 px-4 py-3">
              {fullDay && !day.allMarkings.length ? <p className="text-sm text-ds-ink-muted">{coverage.approved ? "Nenhuma batida esperada: o dia inteiro está coberto pela ausência aprovada." : "Sem batidas. O dia inteiro está no pedido de ausência ainda sem decisão: se ele for recusado, as batidas da escala voltam a ser cobradas."}</p>
                : day.allMarkings.length ? day.allMarkings.map((marking, index) => (
                  <div key={marking.receiptId} className="grid grid-cols-[52px_minmax(0,1fr)] gap-x-3">
                    <span className={cn("text-right font-ds-mono text-[15px] font-extrabold", marking.treatment === "discarded" ? "text-ds-ink-faint line-through" : "text-ds-ink")}>{fiscalClock(marking.markedAt)}</span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ds-ink">{marking.treatment === "included" ? "Incluída por ajuste aprovado" : marking.treatment === "discarded" ? "Desconsiderada por ajuste"
                        : marking.classification?.purpose ? purposeLabel(marking.classification.purpose) : `${index + 1}ª batida · classificação pendente`}</p>
                      <p className="text-xs text-ds-ink-muted">{index + 1}ª · NSR {marking.nsr} · {unitNames.get(marking.executionUnitId) ?? "unidade do registro"}</p>
                    </div>
                  </div>
                )) : <p className="text-sm text-ds-danger">Nenhuma batida neste dia.</p>}
              <p className="flex gap-1.5 text-xs text-ds-ink-muted"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />A batida original nunca é apagada; ajuste aprovado aparece como inclusão ou desconsideração.</p>
            </div>
          </Card>
          <Card title="Política de horas" aside={bank?.policyName ? <span className="text-xs text-ds-ink-faint">{bank.policyName}</span> : undefined}>
            <div className="space-y-2 px-4 py-3">
              <p className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-faint">Para onde vai</p>
              {lines.length ? lines.map((item, index) => (
                <div key={index} className="flex items-center justify-between gap-3 rounded-ds-md border border-ds-border px-3 py-2 text-sm">
                  <span className="min-w-0"><span className="block font-bold text-ds-ink">{REASON_LABELS[item.line.reason]}</span>
                    <span className="block text-xs text-ds-ink-muted">{item.line.nature === "payroll_overtime" ? payrollLabel(item.line) : item.line.nature === "bank_credit" ? "Banco · crédito"
                      : item.line.nature === "bank_debit" ? "Banco · débito" : item.line.nature === "payroll_discount" ? "Folha · desconto" : item.line.nature === "payroll_indemnity" ? `Folha · ${item.line.categoryId ?? "intrajornada"}` : "Em conferência pelo DP"}</span></span>
                  <span className="font-ds-mono font-extrabold">{durationLabel(item.line.minutes)}</span>
                </div>
              )) : <p className="text-sm text-ds-ink-muted">{bank ? "Nada lançado para este dia (igual ao previsto, na tolerância ou em conferência)." : "Apuração indisponível agora."}</p>}
              <p className="text-xs text-ds-ink-muted">Prévia pela política vigente; o lançamento oficial sai no fechamento do mês.</p>
            </div>
          </Card>
        </div>
      </Zone>

      <Zone index={2} title="Decisão do DP" aside={decisions ? `${decisions} ${decisions === 1 ? "item" : "itens"}` : "nenhum"}>
        <div className="space-y-3">
          {coveredAlerts.map((incident) => (
            <p key={incident} className="flex gap-2 rounded-ds-md border border-dashed border-ds-border bg-ds-surface/60 px-3 py-2 text-xs text-ds-ink-2">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span><strong className="text-ds-ink">{INCIDENTS[incident].label}</strong> · {incidentFact(day, incident, unitNames)} Coberto pelo pedido de ausência do dia inteiro: decida o pedido. Se ele for recusado, a pendência volta.</span>
            </p>
          ))}
          {alerts.map((incident) => {
            const { label, detail, icon: Icon } = INCIDENTS[incident];
            const danger = INCIDENT_SEVERITY[incident] === "danger";
            return (
              <div key={incident} className={cn("flex gap-2.5 rounded-ds-md border px-3 py-2.5", danger ? "border-ds-trouble-border bg-ds-trouble-bg" : "border-ds-caution-border bg-ds-caution-bg")}>
                <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", danger ? "text-ds-danger" : "text-ds-caution")} aria-hidden />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-bold text-ds-ink">{label}</p>
                  {incidentFact(day, incident, unitNames) ? <p className="text-xs font-semibold text-ds-ink-2">{incidentFact(day, incident, unitNames)}</p> : null}
                  <p className="text-xs text-ds-ink-muted">{detail}</p>
                  {incident === "short_break" ? (() => {
                    const note = suppressedBreakNote(day, lines.map((item) => item.line));
                    return note ? <p className={cn("text-xs font-bold", note.pays ? "text-ds-ink" : "text-ds-ink-muted")}>{note.text}</p> : null;
                  })() : null}
                </div>
              </div>
            );
          })}
          <DayCorrectionsPanel firebaseUser={firebaseUser} month={day.date.slice(0, 7)} employeeUid={employeeUid} workDate={day.date} adjustments={adjustments} onChanged={onChanged} />
          {adjustments.map((adjustment) => <AdjustmentCard key={adjustment.id} adjustment={adjustment} day={day} firebaseUser={firebaseUser} onChanged={onChanged} />)}
          {day.absence ? (
            absence ? <AbsenceCard request={absence} firebaseUser={firebaseUser} employeeName={employeeName} onChanged={() => { void loadAbsence(); onChanged(); }} />
              : <Card title={`Ausência · ${day.absence.typeName}`}><p className="px-4 py-3 text-sm text-ds-ink-muted">{absenceError ?? "Abrindo o pedido…"}</p></Card>
          ) : null}
          {release && release.of(day.date) ? <DayReleaseCard release={release.of(day.date)!} competence={release.competence} employeeUid={employeeUid}
            firebaseUser={firebaseUser} onReleased={() => release.onReleased(release.of(day.date)!.fingerprint)} /> : null}
          {checks?.of(day.date) ? <DayCheckCard firebaseUser={firebaseUser} employeeUid={employeeUid} employeeName={employeeName} date={day.date} state={checks.of(day.date)!} act={checks.act} onAbonoChanged={checks.onAbonoChanged} /> : null}
          {overtime ? <OvertimeDayCard overtime={overtime} date={day.date} employeeUid={employeeUid} firebaseUser={firebaseUser} onSaved={onOvertimeSaved ?? onChanged} /> : null}
          {!decisions && !coveredAlerts.length && !release?.of(day.date) && !checks?.of(day.date) && !overtime?.view?.days.some((item) => item.date === day.date) ? <p className="text-sm text-ds-ink-muted">Nada a decidir neste dia.</p> : null}
        </div>
      </Zone>

    </div>
  );
}

/** Pedido de ajuste do colaborador: antigo × novo alinhado pelas batidas, justificativa, contexto e decisão. */
function AdjustmentCard({ adjustment, day, firebaseUser, onChanged }: { adjustment: AdjustmentView; day: DayView; firebaseUser: FirebaseUser | null; onChanged: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operations = adjustment.operations?.length ? adjustment.operations : [{ kind: adjustment.kind, target: adjustment.target, inclusion: adjustment.inclusion }];
  const discarded = new Set(operations.flatMap((item) => item.target && item.kind !== "include" ? [item.target.receiptId] : []));
  const before = day.allMarkings.filter((item) => item.treatment !== "included");
  const added = operations.flatMap((item) => item.inclusion && item.kind !== "discard" ? [fiscalClock(item.inclusion.markedAt)] : []);
  const after = [...before.filter((item) => !discarded.has(item.receiptId) && item.treatment !== "discarded").map((item) => ({ time: fiscalClock(item.markedAt), state: "kept" as const })),
    ...added.map((time) => ({ time, state: "added" as const }))].sort((left, right) => left.time.localeCompare(right.time));
  const requestedAt = adjustment.acts.find((act) => act.action === "requested")?.at ?? adjustment.createdAt;
  const late = daysBetween(adjustment.workDate, requestedAt);
  const inReview = adjustment.status === "in_review";

  async function decide(action: "approve" | "reject") {
    if (reason.trim().length < 10) { setError("Escreva a justificativa da decisão (mínimo de 10 caracteres)."); return; }
    setBusy(true);
    setError(null);
    try {
      await authenticatedApiRequest(`/api/dp/time-recording/adjustments/${adjustment.id}`, { method: "PATCH", json: { action, expectedVersion: adjustment.version, reason: reason.trim() },
        getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null), fallbackError: "Não foi possível registrar a decisão." });
      onChanged();
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível registrar a decisão."));
    } finally {
      setBusy(false);
    }
  }

  const chip = (time: string, state: "kept" | "added" | "removed") => (
    <span key={`${state}-${time}`} className={cn("rounded-full border px-2 py-0.5 font-ds-mono text-[13px] font-bold",
      state === "added" ? "border-ds-ok/30 bg-ds-ok-bg text-ds-ok" : state === "removed" ? "border-ds-danger/30 bg-ds-danger-bg text-ds-danger line-through" : "border-ds-border bg-ds-surface text-ds-ink")}>
      {state === "added" ? `+ ${time}` : time}
    </span>
  );
  return (
    <Card title={`Pedido de ajuste · ${ADJUSTMENT_KIND_LABELS[adjustment.kind].title}`}
      aside={<StatusPill variant={inReview ? "info" : adjustment.status === "approved" ? "ok" : "neutral"}>{ADJUSTMENT_STATUS_LABELS[adjustment.status]}</StatusPill>}>
      <div className="grid gap-0">
        <div className="space-y-3 px-4 py-3">
          <div className="space-y-1.5 text-xs">
            <p className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-faint">Antigo × novo</p>
            <div className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-y-1.5">
              <span className="font-bold text-ds-ink-muted">Registrado</span>
              <div className="flex flex-wrap gap-1.5">{before.length ? before.map((item) => chip(fiscalClock(item.markedAt), discarded.has(item.receiptId) ? "removed" : "kept")) : <span className="text-ds-ink-muted">sem batida</span>}</div>
              <span className="font-bold text-ds-ink-muted">Com o ajuste</span>
              <div className="flex flex-wrap gap-1.5">{after.map((item) => chip(item.time, item.state))}</div>
            </div>
          </div>
          <div>
            <p className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-faint">Justificativa do colaborador</p>
            <p className="whitespace-pre-wrap rounded-ds-sm border-l-[3px] border-ds-border bg-ds-warm px-3 py-1.5 text-sm text-ds-ink-2">“{adjustment.reason}”</p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11.5px] font-bold text-ds-ink-2">
            <span className="rounded-full bg-ds-neutral-bg px-2.5 py-0.5">Pedido em {whenBR(requestedAt)}</span>
            <span className="rounded-full bg-ds-neutral-bg px-2.5 py-0.5">{late <= 0 ? "No mesmo dia" : `${late} ${late === 1 ? "dia" : "dias"} depois`}</span>
          </div>
        </div>
        <div className="space-y-2.5 border-t border-ds-divider bg-ds-warm/40 px-4 py-3">
          {inReview ? <>
            <Textarea value={reason} onChange={(event) => { setReason(event.target.value); setError(null); }} maxLength={1000} placeholder="Justificativa da decisão (mínimo de 10 caracteres)" className="min-h-20" />
            {error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary-page" size="sm" loading={busy} loadingLabel="Registrando…" onClick={() => void decide("approve")}>Aprovar ajuste</Button>
              <Button variant="ds-secondary" size="sm" disabled={busy} onClick={() => void decide("reject")}>Recusar</Button>
            </div>
          </> : <p className="text-sm text-ds-ink-muted">Decidido em {whenBR(adjustment.decidedAt)}.</p>}
          <details>
            <summary className="cursor-pointer text-xs font-bold text-ds-ink">Trilha de autoria e verificação</summary>
            <ol className="mt-2 space-y-2 text-xs">
              {adjustment.acts.map((act) => (
                <li key={act.hash}><p className="font-bold text-ds-ink">{act.action === "requested" ? "Solicitado" : act.action === "approved" ? "Aprovado" : act.action === "rejected" ? "Recusado" : "Cancelado"} · {whenBR(act.at)}</p>
                  <p className="text-ds-ink-muted">{act.clockSource === "hora_legal" ? "hora oficial" : "relógio do servidor"} · verificação <span className="font-ds-mono">{act.hash.slice(0, 4)}…{act.hash.slice(-4)}</span></p></li>
              ))}
            </ol>
          </details>
          <p className="text-xs text-ds-ink-muted">A batida original continua guardada no registro oficial; o ajuste aparece no espelho e no documento de fechamento do mês.</p>
        </div>
      </div>
    </Card>
  );
}

/** Pedido de ausência do colaborador: fatos, comprovante, aprovação e decisão (aprovar, pedir correção ou recusar). */
function AbsenceCard({ request, firebaseUser, employeeName, onChanged }: { request: AbsenceRequestDto; firebaseUser: FirebaseUser | null; employeeName: string; onChanged: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const attempt = useRef<AbsenceActionInput | null>(null);
  const status = absenceStatus(request.status, request.approvedByInaction);
  const input = request.input as { startDate?: string; endDate?: string; startTime?: string; endTime?: string };
  const period = input.startDate === input.endDate || !input.endDate ? dateBR(input.startDate ?? "") : `${dateBR(input.startDate ?? "")} a ${dateBR(input.endDate)}`;
  const hours = input.startTime && input.endTime ? ` · ${input.startTime} às ${input.endTime}` : "";
  const sentAt = request.submittedAt ?? request.createdAt;
  const late = input.startDate ? daysBetween(input.startDate, sentAt) : 0;
  const first = employeeName.split(" ")[0];

  async function run(action: "approve" | "reject" | "request_adjustments") {
    if (!firebaseUser) return;
    if (action === "request_adjustments" && reason.trim().length < 10) { setError("Explique o que corrigir (mínimo de 10 caracteres)."); return; }
    const payload = attempt.current?.action === action && attempt.current.expectedVersion === request.version ? attempt.current
      : ({ action, expectedVersion: request.version, operationId: crypto.randomUUID(), ...(action === "approve" ? {} : reason.trim() ? { reason: reason.trim() } : {}) } as AbsenceActionInput);
    attempt.current = payload;
    setBusy(true);
    setError(null);
    try {
      await actOnAbsenceRequest(firebaseUser, request.id, payload);
      attempt.current = null;
      setReason("");
      onChanged();
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível registrar a decisão."));
    } finally {
      setBusy(false);
    }
  }
  async function openFile(fileId: string) {
    if (!firebaseUser) return;
    setOpening(fileId);
    setError(null);
    try { await openAbsenceAttachment(firebaseUser, request.id, fileId); }
    catch (cause) { setError(errorMessageOf(cause, "Não foi possível abrir o comprovante.")); }
    finally { setOpening(null); }
  }

  return (
    <Card title={`Ausência · ${request.typeName}`} aside={<StatusPill variant={status.variant}>{status.label}</StatusPill>}>
      <div className="grid gap-0">
        <div className="space-y-3 px-4 py-3">
          <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
            <dt className="font-semibold text-ds-ink-muted">Para o período</dt><dd className="font-semibold text-ds-ink">{period}{hours} · {request.quantity} {request.unit === "hour" ? "h" : request.quantity === 1 ? "dia" : "dias"}</dd>
            <dt className="font-semibold text-ds-ink-muted">Pedido em</dt><dd className="font-semibold text-ds-ink">{whenBR(sentAt)} · {late <= 0 ? "antes ou no próprio dia" : `${late} ${late === 1 ? "dia" : "dias"} depois`}</dd>
            <dt className="font-semibold text-ds-ink-muted">Comprovante</dt>
            <dd className="space-y-1.5">
              {request.attachments.length ? request.attachments.map((file, index) => (
                <Button key={file.id} variant="primary-page" size="sm" disabled={!file.canRead} loading={opening === file.id} loadingLabel="Abrindo…" onClick={() => void openFile(file.id)}
                  title={file.canRead ? undefined : "Sem acesso a este anexo nesta etapa."}>
                  <FileText className="h-4 w-4" aria-hidden /> Abrir comprovante{request.attachments.length > 1 ? ` ${index + 1}` : ""}
                </Button>
              )) : <span className="text-sm text-ds-ink-muted">Sem comprovante</span>}
              {request.attachments.length ? <p className="text-[11.5px] text-ds-ink-muted">A abertura fica registrada na auditoria da ausência.</p> : null}
            </dd>
          </dl>
          <div>
            <p className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-faint">Justificativa do colaborador</p>
            {request.reason ? <p className="whitespace-pre-wrap rounded-ds-sm border-l-[3px] border-ds-border bg-ds-warm px-3 py-1.5 text-sm text-ds-ink-2">“{request.reason}”</p>
              : <p className="text-sm text-ds-ink-muted">Não informada (campo opcional).</p>}
          </div>
          <div>
            <p className="mb-1 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-faint">Histórico</p>
            <ol className="space-y-1 text-xs text-ds-ink-2">
              {request.history.slice(-4).map((item) => <li key={`${item.action}-${item.at}`}>{whenBR(item.at)} · {item.action === "submit" ? "enviado" : item.action === "approve" ? "aprovado" : item.action === "reject" ? "recusado" : item.action === "request_adjustments" ? "correção pedida" : item.action}{item.reason ? `: ${item.reason}` : ""}</li>)}
            </ol>
          </div>
        </div>
        <div className="space-y-2.5 border-t border-ds-divider bg-ds-warm/40 px-4 py-3">
          <p className="text-xs text-ds-ink-2">Prazo, comprovante e limite do tipo foram conferidos pelo sistema no envio{request.tacitApprovalDays ? `; sem análise em ${request.tacitApprovalDays} dias, a etapa é aprovada automaticamente` : ""}.</p>
          {request.canReview ? <>
            <Textarea value={reason} onChange={(event) => { setReason(event.target.value); setError(null); attempt.current = null; }} maxLength={1000} className="min-h-20"
              placeholder="Motivo (obrigatório para pedir correção; na recusa, conforme a regra do tipo)" />
            {error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary-page" size="sm" loading={busy} loadingLabel="Registrando…" onClick={() => void run("approve")}>Aprovar ausência</Button>
              <Button variant="ds-secondary" size="sm" disabled={busy} onClick={() => void run("request_adjustments")}>Pedir correção do pedido a {first}</Button>
              <Button variant="ds-secondary" size="sm" disabled={busy} onClick={() => void run("reject")}>Recusar</Button>
            </div>
            <p className="text-xs text-ds-ink-muted"><strong>Pedir correção</strong> devolve o pedido a {first} para trocar o comprovante ou o período; <strong>Recusar</strong> encerra o pedido.</p>
          </> : <p className="text-sm text-ds-ink-muted">{request.status === "in_review" ? "A decisão desta etapa cabe a outro responsável." : "Pedido sem decisão pendente."}</p>}
          {error && !request.canReview ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
          <p className="text-xs text-ds-ink-muted">Tipo, justificativa e comprovante são vistos só por quem decide; o banco de horas recebe apenas o efeito (LGPD art. 11).</p>
        </div>
      </div>
    </Card>
  );
}
