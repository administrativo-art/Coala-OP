"use client";

import type { StatusPillVariant } from "@/components/ui/status-pill";
import { StatusPill } from "@/components/ui/status-pill";
import { PayrollCard } from "./payroll-cards";
import type { StatementFindingView } from "./payroll-statement-model";

export type StatementComparison = { resolved: StatementFindingView[]; continued: StatementFindingView[]; fresh: StatementFindingView[] };
const GROUPS: Array<{ key: keyof StatementComparison; label: string; variant: StatusPillVariant }> = [
  { key: "resolved", label: "Resolvido", variant: "ok" },
  { key: "continued", label: "Continua", variant: "warn" },
  { key: "fresh", label: "Novo", variant: "danger" },
];

/** Comparação com a versão anterior, só das pessoas da página aberta, com o que o servidor devolveu. */
export function PayrollStatementComparison({ entries, version, labelOf }: {
  entries: Array<{ id: string; printed: { printedName: string | null }; comparison: StatementComparison }>; version: number; labelOf: (issue: string) => string;
}) {
  const rows = GROUPS.map((group) => ({ ...group, items: entries.flatMap((entry) => entry.comparison[group.key].map((item, index) => ({
    key: `${entry.id}-${index}`, name: entry.printed.printedName || "Nome ilegível", item }))) }));
  if (!rows.some((row) => row.items.length)) return null;
  return <PayrollCard title="Comparação com a versão anterior">
    <p className="text-ds-ink-muted">Versão {version} · pessoas desta página.</p>
    {rows.map((row) => <div key={row.key} className="space-y-1">
      <p className="flex items-center gap-2"><StatusPill variant={row.variant}>{row.label}</StatusPill><span className="text-ds-ink-muted">{row.items.length}</span></p>
      {row.items.length ? <ul className="divide-y divide-ds-divider">{row.items.map(({ key, name, item }) =>
        <li key={key} className="py-1"><strong>{name}</strong> · {[item.code, item.description].filter(Boolean).join(" · ") || labelOf(item.issue)}</li>)}</ul> : null}
    </div>)}
  </PayrollCard>;
}
