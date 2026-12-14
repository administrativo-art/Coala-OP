import { closureDateFromIso } from "@/features/financial/cash-closures/date";
import type { CashCountingSession } from "./types";

export type KanbanPeriod = "30d" | "7d" | "month" | "lastMonth" | "all";
export const DEFAULT_KANBAN_PERIOD: KanbanPeriod = "30d";
export const KANBAN_PERIODS: Array<{ id: KanbanPeriod; label: string }> = [
  { id: "30d", label: "Últimos 30 dias" },
  { id: "7d", label: "Últimos 7 dias" },
  { id: "month", label: "Este mês" },
  { id: "lastMonth", label: "Mês passado" },
  { id: "all", label: "Tudo" },
];

function shiftDay(dateKey: string, days: number) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Inclusive [from, to] day keys (YYYY-MM-DD, closure timezone) for a period; null bound = open. `today` is a day key. */
export function kanbanPeriodRange(period: KanbanPeriod, today: string): { from: string | null; to: string | null } {
  if (period === "all") return { from: null, to: null };
  if (period === "30d") return { from: shiftDay(today, -29), to: null };
  if (period === "7d") return { from: shiftDay(today, -6), to: null };
  if (period === "month") return { from: `${today.slice(0, 7)}-01`, to: null };
  const lastMonthEnd = shiftDay(`${today.slice(0, 7)}-01`, -1);
  return { from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd };
}

/** The day a finished session left the board: completion, else last update, else opening. */
export function sessionFinishedDay(session: Pick<CashCountingSession, "completedAt" | "updatedAt" | "openedAt">): string | null {
  const raw = session.completedAt ?? session.updatedAt ?? session.openedAt;
  try { return raw ? closureDateFromIso(raw) : null; } catch { return null; }
}

export function isInKanbanPeriod(session: Pick<CashCountingSession, "completedAt" | "updatedAt" | "openedAt">, period: KanbanPeriod, today: string) {
  const { from, to } = kanbanPeriodRange(period, today);
  if (!from && !to) return true;
  const day = sessionFinishedDay(session);
  if (!day) return true; // unknown date: never hide it
  return (!from || day >= from) && (!to || day <= to);
}
