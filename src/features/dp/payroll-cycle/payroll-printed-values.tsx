"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { payrollMoney } from "./payroll-cards";
import { statementTotalKind } from "./statement-totals";

export type PrintedLine = { code: string | null; description: string; side: string; reference: string | null; amountCents: number | null; unreadable?: boolean };
type Amount = { label: string; amountCents: number | null };

const incomplete = (line: PrintedLine) => !line.code || line.side === "unknown" || !!line.unreadable || line.amountCents === null;

function Lines({ title, lines, lineAction, tone }: {
  title: string; lines: Array<{ line: PrintedLine; index: number }>; lineAction?: (line: PrintedLine, index: number) => ReactNode; tone?: "alert";
}) {
  return <div className={cn("min-w-0 rounded-ds-btn border", tone === "alert" ? "border-ds-alert-border bg-ds-alert-bg" : "border-ds-border")}>
    <h4 className={cn("border-b border-ds-divider px-3 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em]", tone === "alert" ? "text-ds-alert-ink" : "text-ds-ink-muted")}>{title}</h4>
    {lines.length ? <div className="overflow-x-auto"><table className="w-full text-left text-xs">
      <thead><tr className="text-ds-ink-muted"><th className="px-2 py-1.5 font-semibold">Código</th><th className="px-2 py-1.5 font-semibold">Descrição</th><th className="px-2 py-1.5 font-semibold">Referência</th><th className="px-2 py-1.5 text-right font-semibold">Valor</th>{lineAction ? <th className="px-2 py-1.5"><span className="sr-only">Conferência</span></th> : null}</tr></thead>
      <tbody>{lines.map(({ line, index }) => <tr key={index} className={cn("border-t border-ds-divider", incomplete(line) && "bg-ds-warn-bg")}>
        <td className="px-2 py-2 font-ds-mono">{line.code || "—"}</td>
        <td className="px-2 py-2">{line.description}{incomplete(line) ? <span className="block font-bold text-ds-warn">Rubrica incompleta</span> : null}</td>
        <td className="px-2 py-2">{line.reference || "—"}</td>
        <td className="whitespace-nowrap px-2 py-2 text-right font-ds-mono font-semibold">{payrollMoney(line.amountCents)}</td>
        {lineAction ? <td className="px-2 py-2 text-right">{lineAction(line, index)}</td> : null}
      </tr>)}</tbody>
    </table></div> : <p className="px-3 py-2 text-xs text-ds-ink-muted">Nenhuma linha impressa.</p>}
  </div>;
}

/** Transcrição do documento em duas colunas: proventos de um lado; descontos, totais e bases do outro. Nada é calculado aqui. */
export function PayrollPrintedValues({ lines, totals, bases, lineAction, stacked }: {
  lines: PrintedLine[]; totals: Amount[]; bases: Amount[]; lineAction?: (line: PrintedLine, index: number) => ReactNode; stacked?: boolean;
}) {
  const indexed = lines.map((line, index) => ({ line, index }));
  const unknown = indexed.filter(({ line }) => line.side !== "earning" && line.side !== "deduction");
  return <div className="space-y-3">
    <div className={cn("grid gap-3", !stacked && "xl:grid-cols-2")}>
      <Lines title="Proventos" lines={indexed.filter(({ line }) => line.side === "earning")} lineAction={lineAction} />
      <div className="min-w-0 space-y-3">
        <Lines title="Descontos" lines={indexed.filter(({ line }) => line.side === "deduction")} lineAction={lineAction} />
        <div className="rounded-ds-btn border border-ds-border bg-ds-muted">
          <h4 className="border-b border-ds-divider px-3 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-muted">Resumo impresso</h4>
          <dl className="px-3 py-2">
            {totals.map((item, index) => { const net = statementTotalKind(item.label) === "net";
              return <div key={index} className={cn("flex items-baseline justify-between gap-3 py-1", net && "mt-1 border-t border-ds-border pt-2")}>
                <dt className={cn(net ? "font-extrabold text-ds-ink" : "text-ds-ink-2")}>{item.label}</dt>
                <dd className={cn("whitespace-nowrap font-ds-mono font-bold", net && "text-lg")}>{payrollMoney(item.amountCents)}</dd></div>; })}
            {!totals.length ? <p className="py-1 text-xs text-ds-ink-muted">Totais ausentes no documento.</p> : null}
          </dl>
          <div className="border-t border-ds-border px-3 py-2">
            <h5 className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-muted">Bases impressas</h5>
            {bases.length ? <dl>{bases.map((item, index) => <div key={index} className="flex items-baseline justify-between gap-3 py-0.5 text-xs">
              <dt className="text-ds-ink-2">{item.label}</dt><dd className="whitespace-nowrap font-ds-mono font-semibold">{payrollMoney(item.amountCents)}</dd></div>)}</dl>
              : <p className="text-xs text-ds-ink-muted">Bases ausentes no documento.</p>}
          </div>
        </div>
      </div>
    </div>
    {unknown.length ? <Lines title="Outras linhas · lado não identificado" lines={unknown} lineAction={lineAction} tone="alert" /> : null}
  </div>;
}
