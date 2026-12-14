"use client";

/** Etapa 2 (03/12/2026, prévia aprovada): resumo do mês, dias com hora extra e a lista única dia a dia com a conferência. */
import { Fragment, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { durationLabel } from "@/features/dp/rep-p/day-list";
import type { MonthReview } from "@/features/dp/time-bank/overtime-decision";
import { REASON_LABELS } from "@/features/dp/time-bank/time-bank-card";
import { cn } from "@/lib/utils";

import { bankSplit, categoryName, destinationLabel, isOvertimeLine, monthLedger, overtimeMinutes } from "./bank-review-model";
import { OvertimeDayCard, type OvertimeMonthState } from "./overtime-decision-card";

const TH = "px-3 py-2 text-left text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-faint";
const dayMonth = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)}`;
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const weekday = (value: string) => WEEKDAYS[new Date(`${value}T12:00:00Z`).getUTCDay()];
const hm = (minutes: number) => minutes ? durationLabel(Math.abs(minutes)) : "—";
const signed = (minutes: number) => minutes ? `${minutes > 0 ? "+" : "−"}${durationLabel(Math.abs(minutes))}` : "—";
const tone = (minutes: number) => minutes < 0 ? "text-ds-danger" : minutes > 0 ? "text-ds-ok" : "text-ds-ink-muted";
const lineVariant = (nature: string) => nature === "review" ? "warn" as const : nature === "bank_debit" || nature === "payroll_discount" ? "danger" as const
  : nature === "bank_credit" ? "ok" as const : "info" as const;

function Fold({ title, aside, children }: { title: string; aside: string; children: React.ReactNode }) {
  return <details open className="overflow-hidden rounded-ds-card border border-ds-border bg-ds-surface">
    <summary aria-label={title} className="cursor-pointer px-4 py-3 text-sm font-black text-ds-ink">{title}<span className="ml-2 text-xs font-semibold text-ds-ink-muted">{aside}</span></summary>
    <div className="border-t border-ds-divider">{children}</div>
  </details>;
}

function Card({ label, value, hint, className }: { label: string; value: string; hint: string; className?: string }) {
  return <div className="rounded-ds-btn-lg bg-ds-warm/40 px-3 py-2.5">
    <p className="text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-faint">{label}</p>
    <p className={cn("font-ds-mono text-2xl font-extrabold text-ds-ink", className)}>{value}</p>
    <p className="text-xs text-ds-ink-muted">{hint}</p>
  </div>;
}

const PARTIAL = "Você não acessa todos os dias deste mês: os números abaixo são só dos dias que você vê, não o mês inteiro.";

function Line({ label, value, total, className }: { label: string; value: string; total?: boolean; className?: string }) {
  return <div className={cn("flex items-baseline justify-between gap-3 py-1.5", total ? "border-t-2 border-ds-ink font-black" : "border-b border-dashed border-ds-divider")}>
    <dt>{label}</dt><dd className={cn("whitespace-nowrap font-ds-mono font-bold", total && "text-lg", className)}>{value}</dd>
  </div>;
}

export function BankMonthSummary({ review, notes, closed = false }: { closed?: boolean; review: MonthReview; notes: React.ReactNode }) {
  const { totals, destination } = monthLedger(review);
  const split = bankSplit(review);
  return <section aria-label="Resumo do mês" className="overflow-hidden rounded-ds-card border border-ds-border bg-ds-surface">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-divider px-4 py-3">
      <h4 className="text-sm font-black text-ds-ink">Resumo do mês</h4><span className="text-xs text-ds-ink-faint">{closed ? "apuração do mês fechado" : "prévia das batidas oficiais"}</span>
    </header>
    {review.partialAccess ? <p role="alert" className="border-b border-ds-divider px-4 py-2 text-sm font-semibold text-ds-caution">{PARTIAL}</p> : null}
    <div className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-3">
      <Card label="Horas trabalhadas" value={hm(totals.worked)} hint="batidas do mês" />
      <Card label="Esperadas pelo turno" value={hm(totals.planned)} hint="escala, dias calculados" />
      <Card label="Esperadas pela jornada" value={hm(totals.reference)} hint="base do saldo, dias calculados" />
      <Card label="Horas extras" value={hm(totals.extra)} hint="detalhe abaixo" />
      <Card label="Débitos" value={totals.debit ? `−${hm(totals.debit)}` : "—"} hint="trabalhou menos" className={totals.debit ? "text-ds-danger" : undefined} />
      <Card label="Saldo do banco no mês" value={signed(destination.bank)} hint="crédito no banco menos débitos" className={tone(destination.bank)} />
    </div>
    {split.length ? <div className="overflow-x-auto border-t border-ds-divider"><table className="w-full min-w-[560px] text-sm">
      <thead><tr className="border-b border-ds-divider">{["Faixa", "Apurado", "Folha", "Banco de horas", "Sem destino"].map((title) => <th key={title} scope="col" className={TH}>{title}</th>)}</tr></thead>
      <tbody>{split.map((row) => <tr key={row.key} className="border-b border-ds-divider last:border-0">
        <th scope="row" className="px-3 py-2 text-left font-bold text-ds-ink">{row.label}</th>
        {[row.worked, row.payroll, row.bank, row.open].map((minutes, index) => <td key={index} className="px-3 py-2 font-ds-mono">{hm(minutes)}</td>)}
      </tr>)}</tbody>
    </table></div> : <p className="border-t border-ds-divider px-4 py-4 text-center text-sm text-ds-ink-muted">Nenhum lançamento de banco ou hora extra neste mês.</p>}
    {notes}
  </section>;
}

export function BankOvertimeDays({ review, overtime, definedIn, employeeUid, firebaseUser, onSaved }: {
  review: MonthReview; overtime: OvertimeMonthState; definedIn: (date: string, line: MonthReview["lines"][number]["line"]) => string;
  employeeUid: string; firebaseUser: FirebaseUser | null; onSaved: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const view = overtime.view!;
  const delta = new Map(review.days.map((day) => [day.date, day.deltaMinutes]));
  const lines = review.lines.filter((item) => isOvertimeLine(item.line, delta.get(item.date)));
  // Escolha que perdeu o efeito não gera lançamento, mas continua ajustável.
  const silent = (view?.days ?? []).filter((day) => !lines.some((item) => item.date === day.date));
  const items = [...lines.map((item) => ({ date: item.date, line: item.line as MonthReview["lines"][number]["line"] | null })),
    ...silent.map((day) => ({ date: day.date, line: null }))].sort((left, right) => left.date.localeCompare(right.date));
  const total = lines.reduce((sum, item) => sum + overtimeMinutes(item.line, delta.get(item.date)), 0);
  const open = lines.reduce((sum, item) => sum + (item.line.nature === "review" ? item.line.minutes : 0), 0);
  const days = new Set(lines.map((item) => item.date)).size;
  return <Fold title="Dias com hora extra" aside={`${days} ${days === 1 ? "dia" : "dias"} · ${hm(total)}${open ? ` · ${durationLabel(open)} sem destino` : ""}`}>
    {items.length ? <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm">
      <thead><tr className="border-b border-ds-divider">{["Dia", "Tipo de extra", "Por quê", "Horas", "Tratamento", "Definido por", "Ação"].map((title) => <th key={title} scope="col" className={TH}>{title}</th>)}</tr></thead>
      <tbody>{items.map((item, index) => {
        const first = items.findIndex((other) => other.date === item.date) === index;
        const last = items.map((other) => other.date).lastIndexOf(item.date) === index;
        const adjustable = first && !view?.closed && view?.days.some((day) => day.date === item.date);
        const name = item.line ? categoryName(review.policies, item.line.categoryId) ?? item.line.categoryId : null;
        return <Fragment key={`${item.date}-${index}`}>
          <tr className="border-b border-ds-divider">
            <td className="whitespace-nowrap px-3 py-2 font-ds-mono font-bold">{dayMonth(item.date)}</td>
            <td className="px-3 py-2 font-bold">{item.line ? name ? `${name} · ${item.line.ratePercent ?? 0}%` : "Sem faixa definida" : "—"}</td>
            <td className="px-3 py-2 text-ds-ink-2">{item.line ? REASON_LABELS[item.line.reason] : "Escolha sem efeito"}</td>
            <td className="whitespace-nowrap px-3 py-2 font-ds-mono font-bold">{item.line ? durationLabel(overtimeMinutes(item.line, delta.get(item.date))) : "—"}</td>
            <td className="whitespace-nowrap px-3 py-2">{item.line ? <StatusPill variant={lineVariant(item.line.nature)}>{destinationLabel(item.line)}</StatusPill> : "—"}</td>
            <td className="px-3 py-2 text-xs text-ds-ink-muted">{item.line ? definedIn(item.date, item.line) : "—"}</td>
            <td className="whitespace-nowrap px-3 py-2">{adjustable ? <Button type="button" variant="ds-secondary" size="sm" aria-expanded={editing === item.date}
              onClick={() => setEditing(editing === item.date ? null : item.date)} aria-label={`Ajustar a hora extra de ${item.date.split("-").reverse().join("/")}`}>{editing === item.date ? "Fechar" : "Ajustar"}</Button> : null}</td>
          </tr>
          {last && editing === item.date ? <tr className="border-b border-ds-divider bg-ds-warm/40"><td colSpan={7} className="px-3 py-3">
            <OvertimeDayCard overtime={overtime} date={item.date} employeeUid={employeeUid} firebaseUser={firebaseUser} onSaved={onSaved} />
          </td></tr> : null}
        </Fragment>;
      })}</tbody>
    </table></div> : <p className="px-4 py-4 text-center text-sm text-ds-ink-muted">Nenhuma hora extra neste mês.</p>}
  </Fold>;
}

export function BankMonthDays({ review }: { review: MonthReview }) {
  const { rows, totals, result, destination } = monthLedger(review);
  const adjustTotal = result.adjust;
  const owes = destination.bank < 0;
  // O valor "se for para o banco" só é exato quando nenhuma faixa credita com acréscimo.
  const plainFactor = review.policies.every((policy) => policy.categories.every((category) => (category.bankCreditFactor ?? 1) === 1));
  const ifBank = destination.bank + destination.open;
  const afterBank = ifBank ? `${hm(ifBank)} ${ifBank < 0 ? "de dívida" : "de crédito"}` : "zero";
  return <Fold title="Horas do mês, dia a dia" aside={`${rows.length} ${rows.length === 1 ? "dia" : "dias"} · saldo do banco ${signed(destination.bank)}`}>
    <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-sm">
      <thead><tr className="border-b border-ds-divider">{["Dia", "Trabalhadas", "Turno", "Jornada", "Ajustes", "Extra", "Débito", "Saldo do dia", "Destino"].map((title) => <th key={title} scope="col" className={TH}>{title}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.date} className="border-b border-ds-divider">
        <td className="whitespace-nowrap px-3 py-1.5 font-ds-mono font-bold">{dayMonth(row.date)} <span className="font-normal text-ds-ink-muted">{weekday(row.date)}</span></td>
        <td className="px-3 py-1.5 font-ds-mono">{hm(row.worked)}</td>
        <td className="px-3 py-1.5 font-ds-mono">{hm(row.planned ?? 0)}</td>
        <td className="px-3 py-1.5 font-ds-mono">{hm(row.reference ?? 0)}</td>
        <td className="px-3 py-1.5 font-ds-mono text-ds-ink-muted">{signed(row.adjust ?? 0)}</td>
        <td className="px-3 py-1.5 font-ds-mono">{hm(row.extra)}</td>
        <td className="px-3 py-1.5 font-ds-mono text-ds-danger">{row.debit ? `−${hm(row.debit)}` : "—"}</td>
        <td className={cn("px-3 py-1.5 font-ds-mono font-bold", tone(row.balance ?? 0))}>{row.balance === null ? row.status === "off" ? "folga" : row.status === "future" ? "a acontecer" : "sem cálculo" : signed(row.balance)}</td>
        <td className="px-3 py-1.5"><span className="flex flex-wrap gap-1">{row.lines.map((line, index) => <StatusPill key={index} variant={lineVariant(line.nature)}>{destinationLabel(line)}</StatusPill>)}</span></td>
      </tr>)}</tbody>
      <tfoot><tr className="bg-ds-ink font-extrabold text-white">
        <th scope="row" className="px-3 py-2 text-left">Total</th>
        {[hm(totals.worked), hm(totals.planned), hm(totals.reference), signed(adjustTotal), hm(totals.extra), totals.debit ? `−${hm(totals.debit)}` : "—", signed(result.total)]
          .map((value, index) => <td key={index} className="px-3 py-2 font-ds-mono">{value}</td>)}
        <td />
      </tr></tfoot>
    </table></div>
    <section aria-label="Como chegamos ao saldo" className="space-y-3 border-t border-ds-divider bg-ds-warm/40 p-4 text-sm">
      <h5 className="font-black text-ds-ink">Como chegamos ao saldo</h5>
      {review.partialAccess ? <p className="text-sm font-semibold text-ds-caution">{PARTIAL}</p> : null}
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-ds-btn-lg border border-ds-border bg-ds-surface p-3">
          <p className="font-bold">1 · Sobrou ou faltou hora no mês?</p>
          <dl>
            <Line label="Trabalhou" value={hm(result.worked)} />
            <Line label="Precisava trabalhar (jornada)" value={`− ${hm(result.reference)}`} />
            {adjustTotal ? <Line label="Ajustes (tolerância, abonos, noturno, faltas já descontadas)" value={`${adjustTotal > 0 ? "+" : "−"} ${hm(adjustTotal)}`} /> : null}
            <Line total label={result.total < 0 ? "Faltou no mês" : "Sobrou no mês"} value={signed(result.total)} className={tone(result.total)} />
          </dl>
          {result.uncomputed ? <p className="mt-1 text-xs text-ds-caution">{result.uncomputed} {result.uncomputed === 1 ? "dia ainda sem cálculo fica" : "dias ainda sem cálculo ficam"} fora desta conta{result.uncomputedWorked ? ` (${durationLabel(result.uncomputedWorked)} trabalhadas)` : ""}.</p> : null}
        </div>
        <div className="rounded-ds-btn-lg border border-ds-border bg-ds-surface p-3">
          <p className="font-bold">2 · Para onde vai?</p>
          <dl>
            <Line label={result.total < 0 ? "Faltou no mês" : "Sobrou no mês"} value={signed(result.total)} />
            {destination.payroll ? <Line label="Vai ser pago em dinheiro na folha" value={`− ${hm(destination.payroll)}`} /> : null}
            {destination.open ? <Line label="Esperando decisão do DP" value={`− ${hm(destination.open)}`} className="text-ds-caution" /> : null}
            {destination.held ? <Line label="Falta retida em conferência (não lançada no banco)" value={`+ ${hm(destination.held)}`} className="text-ds-caution" /> : null}
            {destination.factorBonus ? <Line label="Ajuste do fator do banco" value={signed(destination.factorBonus)} /> : null}
            {destination.other ? <Line label="Outros lançamentos" value={signed(destination.other)} /> : null}
            <Line total label="Fica no banco de horas" value={signed(destination.bank)} className={tone(destination.bank)} />
          </dl>
        </div>
      </div>
      {review.partialAccess ? null : <p className="rounded-ds-btn border-l-4 border-ds-accent-ink bg-ds-surface px-3 py-2">
        {destination.bank ? <>A pessoa <strong>{owes ? "fica devendo" : "fica com"} {hm(destination.bank)}</strong> {owes ? "ao banco" : "de crédito no banco"} neste mês.</> : "O banco fica zerado neste mês."}
        {destination.payroll ? ` ${hm(destination.payroll)} de hora extra vão para pagamento em dinheiro e, por isso, não entram no banco.` : ""}
        {destination.open ? <span className="block text-ds-caution">Falta decidir {hm(destination.open)}: se for para a folha, o banco não muda; se for para o banco, {plainFactor ? `o resultado passa a ${afterBank}` : "o saldo aumenta pelo crédito da faixa"}.</span> : null}
      </p>}
    </section>
  </Fold>;
}
