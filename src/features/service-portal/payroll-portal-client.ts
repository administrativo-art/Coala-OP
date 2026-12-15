import type { ComponentProps } from "react";
import type { z } from "zod";
import type { PayrollStatementPersonPanel } from "@/features/dp/payroll-cycle/payroll-statement-person-panel";
import type { DeliveryReference } from "@/features/dp/payroll-cycle/delivery.server";
import type { AuthenticatedApiRequestInit } from "@/lib/authenticated-api-client";
import type { ProviderClosureContent } from "./closure-types";
import type { operatorPayrollEnable, operatorPayrollMessage, portalPayrollMessage } from "./payroll-portal-schemas";
import { portalRequest } from "./client";

export const PAYROLL_PORTAL = "/api/service-portal/payroll";
export const PAYROLL_PORTAL_RH = "/api/dp/payroll-cycles/portal";
export type RhPayrollRequest = <T>(path: string, init: AuthenticatedApiRequestInit & { fallbackError: string }) => Promise<T>;
export type MessageInput = z.infer<typeof portalPayrollMessage>;
export type FindingReference = NonNullable<z.infer<typeof operatorPayrollMessage>["finding"]>;
export type EnableInput = z.infer<typeof operatorPayrollEnable>;

export type PortalCycle = {
  cycleId: string; organizationKey: string; regionName: string; competence: string; closureVersion: number;
  enabledAt: string | null; status: string; personCount: number; statementVersion: number; approvedStatement: boolean;
  selectedStatementVersionId: string | null;
};
export type PortalPerson = Pick<ProviderClosureContent, "employee" | "employer" | "closureVersion"> & { releasedAt: string };
export type FileKind = "statement" | "receipt";
type Cursor = { nextCursor: string | null };
export type PortalCyclesPage = Cursor & { cycles: PortalCycle[] };
export type PortalPeoplePage = Cursor & {
  cycle: PortalCycle; people: PortalPerson[];
  coverage: { authorizedPeople: number; totalPeople: number; complete: boolean };
  uploads: Record<FileKind, boolean>;
};

type Finding = {
  code: string | null; description: string; issue: string; side: string; reference: string | null; amountCents: number | null;
};
type PayrollPrinted = NonNullable<ComponentProps<typeof PayrollStatementPersonPanel>["printed"]>;
export type PortalStatement = Omit<FindingReference, "findingId"> & {
  version: number; pageNumber: number; approved: boolean;
  printed: PayrollPrinted & { printedName: string | null; printedCompetence: string | null };
  findings: (Finding & { id: string })[];
  review: { status: string; version: number; ruleCoverage?: string };
  comparison: { resolved: Finding[]; continued: Finding[]; fresh: Finding[] } | null;
  calculationCoverage: "document_math_only"; quantityComparisons: [];
};
export type PortalRubricRequest = { id: string; state: "awaiting_employee" | "confirmed" | "superseded"; createdAt: string;
  confirmedAt: string | null; requestedBy: string; items: Array<{ code: string; name: string; conclusion: string | null }> };
export type PortalPersonDetail = PortalPerson & {
  competence: string; launch: Pick<ProviderClosureContent, "schemaVersion" | "payroll" | "mirror">;
  selectedStatementVersionId: string | null;
  rubricRequests: PortalRubricRequest[];
  delivery: { kind: "initial" | "rectification"; copy: boolean; previousVersion: number | null;
    previousCycleId: string | null; launched: boolean | null };
  statement: PortalStatement | null;
};

export type MessageQuote = {
  id: string; text: string; createdAt: string; author: { kind: "rh" | "accountant"; name: string };
};
export type PortalMessage = MessageQuote & {
  replyToMessageId: string | null; replyTo: MessageQuote | null; finding: FindingReference | null; recipientMemberId?: string;
};
export type PortalMessagesPage = Cursor & { conversationId: string; messages: PortalMessage[] };
export type MessageResult = { message: PortalMessage; replayed: boolean };

export type PortalFile = {
  protocol: string; kind: FileKind; filename: string; version: number; createdAt: string;
  size: number; status: string; selected: boolean; operationId: string | null;
};
export type PortalFilesPage = Cursor & { files: PortalFile[] };
export type FileResult = Pick<PortalFile, "protocol" | "kind" | "version" | "status"> & { replayed: boolean };

export type PortalRecipient = { memberId: string; officeId: string; name: string; email: string };
export type PortalOptionsPage = Cursor & { options: PortalRecipient[]; currentMemberId: string | null };
export type PayrollDeliveryPreview = {
  cycleId: string; expectedRevision: number; previewHash: string; deliveryHash?: string;
  rectifications: { uid: string; employerCnpj: string; antecedent: DeliveryReference; confirmed: boolean; copy: boolean }[];
};
export type PortalEnablePreview = PayrollDeliveryPreview & {
  recipient: PortalRecipient; people: number; teamSize: number;
  employers: string[]; canEnable: boolean; canUpload: boolean;
};

export function payrollPortalUrl(path: string, values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) params.set(key, String(value));
  }
  return `${path}?${params}`;
}

export function readPortalPayroll<T>(query: Record<string, string | number | undefined>, signal: AbortSignal) {
  return portalRequest<T>(payrollPortalUrl(PAYROLL_PORTAL, query), undefined, { signal });
}

export function mergePortalItems<T>(previous: T[], next: T[], identify: (row: T) => string) {
  return [...new Map([...previous, ...next].map((row) => [identify(row), row])).values()];
}

export const portalDateTime = (value: string) => new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Belem",
}).format(new Date(value));
export const portalMonthLabel = (value: string) => new Intl.DateTimeFormat("pt-BR", {
  month: "long", year: "numeric", timeZone: "UTC",
}).format(new Date(value + "-01T12:00:00Z"));

export const portalFindingLabel: Record<string, string> = {
  identity_or_page_incomplete: "Identidade ou página incompleta", no_lines: "Sem rubricas", line_incomplete: "Rubrica incompleta",
  line_requires_source_rule: "Rubrica sem regra de conferência aprovada", total_unclassified_or_duplicate: "Total sem classificação ou duplicado",
  totals_inconsistent_or_missing: "Totais ausentes ou inconsistentes", base_incomplete: "Base incompleta", source_warning: "Alerta da fonte",
};

export function portalErrorText(cause: unknown, fallback: string, attemptId?: string) {
  if (!(cause instanceof Error)) return fallback;
  const error = cause as Error & { requestId?: string; payload?: { error?: { requestId?: string } } };
  const reference = error.requestId ?? error.payload?.error?.requestId ?? attemptId;
  // Transport errors may contain browser-specific text.
  const message = error instanceof TypeError ? fallback : error.message || fallback;
  return reference ? `${message} Referência ${reference}.` : message;
}
