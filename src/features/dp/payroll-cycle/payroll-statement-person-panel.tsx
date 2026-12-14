"use client";

import type { ComponentProps, ReactNode } from "react";
import { PayrollAmount, PayrollDisclosure, PayrollPersonRow } from "./payroll-cards";
import { PayrollPrintedValues } from "./payroll-printed-values";
import { printedTotals } from "./statement-totals";

type PrintedValues = ComponentProps<typeof PayrollPrintedValues>;
type Document = Pick<PrintedValues, "lines" | "totals" | "bases"> & {
  registration: string | null; employerCnpj: string | null; ambiguous?: boolean; continuesOnNextPage?: boolean;
};

/** Painel da pessoa no Extrato. A resolução e as ações de cada papel entram após a mesma conferência documental. */
export function PayrollStatementPersonPanel({ name, registration, printed, identity, chips, findings, findingsAside, needsCorrection,
  identityHint = "Confira com o histórico da competência antes do vínculo.", lineAction, defaultOpen = false, children }: {
  name: string; registration?: string | null; identity?: ReactNode; printed: Document | null; chips?: ReactNode; findings?: ReactNode;
  findingsAside?: ReactNode; needsCorrection?: boolean; identityHint?: string; lineAction?: PrintedValues["lineAction"];
  defaultOpen?: boolean; children?: ReactNode;
}) {
  const totals = printedTotals(printed?.totals ?? []);
  return <PayrollPersonRow name={name} subtitle={"matrícula contábil " + (registration ?? printed?.registration ?? (printed ? "ilegível" : "indisponível"))} chips={chips} defaultOpen={defaultOpen}
    summary={<><PayrollAmount label="Proventos" value={totals.gross} /><PayrollAmount label="Descontos" value={totals.deductions} /><PayrollAmount label="Líquido" value={totals.net} emphasis /></>}>
    {identity}
    {printed ? <p className="text-ds-ink-muted">CNPJ impresso: {printed.employerCnpj || "ilegível"}. {identityHint}</p> : null}
    {printed?.continuesOnNextPage || printed?.ambiguous ? <p role="alert" className="text-ds-danger">Identidade ambígua ou continuação de página: revisão completa bloqueada.</p> : null}
    {findings ? <PayrollDisclosure title="Achados" tone={needsCorrection ? "attention" : "plain"} defaultOpen={!!needsCorrection} aside={findingsAside}>{findings}</PayrollDisclosure> : null}
    {printed ? <section aria-label="Valores do extrato"><PayrollPrintedValues lines={printed.lines} totals={printed.totals} bases={printed.bases} lineAction={lineAction} /></section> : null}
    {children}
  </PayrollPersonRow>;
}
