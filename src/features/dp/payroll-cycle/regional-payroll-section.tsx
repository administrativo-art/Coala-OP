"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { LiftRow } from "@/components/patterns/lift-row";
import { SidePanel } from "@/components/patterns/side-panel";
import { PayrollStatementSources, type StatementSourceVersion } from "./payroll-statement-sources";
import { PayrollRubricPanel } from "./payroll-rubric-panel";
import { PayrollReceiptsFinance } from "./payroll-receipts-finance";
import { PayrollPortalEnable } from "./payroll-portal-enable";
import { PayrollPortalConversation } from "@/features/service-portal/payroll-portal-conversation";
import { PAYROLL_PORTAL_RH, payrollPortalUrl, portalErrorText, type PortalOptionsPage, type RhPayrollRequest } from "@/features/service-portal/payroll-portal-client";
import { AuthenticatedApiError, authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { errorMessageOf } from "@/components/patterns/panel-form";
import type { PermissionSet } from "@/types";
import { PayrollMacroStages, type PayrollMacroStage } from "./payroll-macro-stages";
import { PayrollConversationQueue } from "./payroll-conversation-queue";
import { PayrollTrackingPanel } from "./payroll-tracking-panel";
import { competenceLabel } from "../time-adjustments/closure-year-overview";
import { sortByTitle } from "@/lib/sort-by-title";
import { StatusPill } from "@/components/ui/status-pill";
import { CYCLE_STATUS_LABELS, PayrollAccountantCard } from "./payroll-accountant-card";
import { PayrollCard, PayrollDisclosure, payrollMoney } from "./payroll-cards";
import { GOAL_BONUS_SOURCE_CHANGED, goalBonusStatementCents } from "./goal-bonus";
import { PayrollGoalBonus, type PayrollGoalBonusView } from "./payroll-goal-bonus";
import { PayrollStatementPersonPanel } from "./payroll-statement-person-panel";
import { PayrollStatementComparison, type StatementComparison } from "./payroll-statement-comparison";
import { statementEntryState, statementPageCounts } from "./payroll-statement-model";
import { PayrollReceiptRequest } from "./payroll-receipt-request";
import { payrollStageStatus } from "./receipt-request-model";

type Grants = NonNullable<PermissionSet["dp"]["payroll"]>;
export type Region = { organizationKey: string; name: string; status: "open" | "closed"; closureVersion: number; personCount: number | null; cycleId: string | null };
type Cycle = { id: string; closureVersion: number; personCount: number; status: string; revision: number; receiptRequestStatus?: string | null; portalMemberId?: string | null; portalOfficeId?: string | null; portalEnabledAt?: string | null };
const AFTER_APPROVAL: Record<string, string> = {
  receipts_not_requested: "Extrato aprovado. A aprovação não envia e-mail: o pedido de recibos ao contador é feito na parte Recibos.",
  receipt_request_sending: "Extrato aprovado. O pedido de recibos está em envio.",
  receipt_request_unconfirmed: "Extrato aprovado. O pedido de recibos está sem confirmação; confira na parte Recibos.",
  awaiting_receipts: "Extrato aprovado. Pedido de recibos enviado; aguardando os recibos.",
};
type Contact = { accountantEntityId: string; version: number; responseReminderHours: number | null; recipient?: { companyName: string; department: string; email: string } | null } | null;
type ContactOption = { id: string; companyName: string; department: string; email: string };
type Candidate = { id: string; username: string; employeeId: string; jobRoleName: string | null; cpfLastFour: string | null };
type Printed = { employerCnpj: string | null; registration: string | null; printedName: string | null; ambiguous: boolean; continuesOnNextPage: boolean;
  lines: Array<{ code: string | null; description: string; side: string; reference: string | null; amountCents: number | null; unreadable: boolean }>;
  totals: Array<{ label: string; amountCents: number | null }>; bases: Array<{ label: string; amountCents: number | null }>; warnings: string[] };
type Entry = { id: string; analysisHash?: string; printed: Printed; analysis: { status: string; findings: Array<{ issue: string; description: string; code: string | null }> };
  comparison: StatementComparison;
  findingsWithIds: Array<{ id: string; issue: string; description: string; code: string | null }>;
  review: { status: string; version: number; ruleCoverage?: string };
  goalBonus?: PayrollGoalBonusView | null;
  binding: { status: "incomplete" | "unbound" | "current" | "stale"; expectedVersion: number; uid?: string; employeeId?: string } };
type Analysis = { statementHash: string; versionStatus: string; page: { number: number; pageCount: number; pageTextHash: string }; entries: Entry[] };
type StatementPage = { statementHash: string; pageCount: number; page: { pageNumber: number; text: string; textHash: string } };
const uuid = () => crypto.randomUUID();
type GoalChoice = { referenceHash: string; lineIndices: number[]; noLines: boolean; justification: string };
function goalSourceChanged(cause: unknown) {
  const payload = cause instanceof AuthenticatedApiError ? cause.payload as { error?: { code?: string } } | null : null;
  return payload?.error?.code === GOAL_BONUS_SOURCE_CHANGED;
}
type ReceivedSource = { sourceId: string; channel?: string; filename: string | null; sha256: string | null; emailSubject?: string | null; receivedAt?: string | null };
const RECEIPTS_VIEWS = ["receipts", "payment", "documents"] as const;
const isReceiptsView = (stage: PayrollMacroStage): stage is typeof RECEIPTS_VIEWS[number] => (RECEIPTS_VIEWS as readonly string[]).includes(stage);
const issueLabel: Record<string, string> = { identity_or_page_incomplete: "Identidade ou página incompleta", no_lines: "Sem rubricas", line_incomplete: "Rubrica incompleta", line_requires_source_rule: "Rubrica sem regra de conferência aprovada", total_unclassified_or_duplicate: "Total sem classificação ou duplicado", totals_inconsistent_or_missing: "Totais ausentes ou inconsistentes", base_incomplete: "Base incompleta", source_warning: "Alerta da fonte" };
function previousCompetence() { const now = new Date(); return new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7); }
function query(path: string, values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams(); Object.entries(values).forEach(([key, value]) => { if (value !== undefined) params.set(key, String(value)); });
  return `${path}?${params}`;
}

export function RegionalPayrollSection({ firebaseUser, grants, externalContext, stage: controlledStage, onStageChange, onCycleStatus, closingPdf }: { firebaseUser: FirebaseUser | null; grants: Grants;
  externalContext?: { competence: string; region: Region }; stage?: PayrollMacroStage; onStageChange?: (stage: PayrollMacroStage) => void; onCycleStatus?: (status: string | null) => void;
  /** Só para quem pode fechar o ponto: gera o PDF do fechamento na hora e registra o download. */
  closingPdf?: () => Promise<void> }) {
  const [competence, setCompetence] = useState(externalContext?.competence ?? previousCompetence);
  const [regions, setRegions] = useState<Region[]>([]);
  const [regionCursor, setRegionCursor] = useState<string | null>(null);
  const [selectedRegion, setRegion] = useState<Region | null>(externalContext?.region ?? null);
  const [internalStage, setInternalStage] = useState<PayrollMacroStage>("accountant");
  const stageChosen = useRef(false);
  const activeStage = controlledStage ?? internalStage;
  useEffect(() => { setConfirm(null); setRubricTarget(null); setConfirmApprove(false); setContactOpen(false); setPortalOpen(false); setTeamConversationOpen(false); }, [activeStage]);
  const goToStage = (next: PayrollMacroStage) => { stageChosen.current = true; setInternalStage(next); onStageChange?.(next); };
  const [portalOpen, setPortalOpen] = useState(false);
  const [teamConversationOpen, setTeamConversationOpen] = useState(false);
  const [teamConversationUid, setTeamConversationUid] = useState("");
  const [portalMembership, setPortalMembership] = useState<{ cycleId: string; memberId: string | null; error?: string } | null>(null);
  const [contactOpen, setContactOpen] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [sourcesPending, setSourcesPending] = useState<boolean | null>(null);
  const [sourcesToggled, setSourcesToggled] = useState<boolean | null>(null);
  const [onlyPending, setOnlyPending] = useState(false);
  const [peopleDescending, setPeopleDescending] = useState(false);
  const region = externalContext?.region ?? selectedRegion;
  const [cycle, setCycle] = useState<Cycle | null>(null);
  const portalMember = cycle?.portalMemberId === undefined
    ? (portalMembership?.cycleId === cycle?.id ? portalMembership?.memberId : null) : cycle.portalMemberId;
  const portalEnabled = !!portalMember;
  const portalReadOnlyFallback = !!cycle && cycle.portalMemberId === undefined && !grants?.sendToAccountant;
  const [stale, setStale] = useState(false);
  const stageStatus = stale || !cycle ? null : portalEnabled && cycle.status === "awaiting_receipts" && !cycle.receiptRequestStatus
    ? cycle.status : payrollStageStatus(cycle);
  const receiptGrants = stale && grants ? { ...grants, reviewReceipts: false, handoffFinance: false, releaseReceipts: false,
    sendCorrections: false } : grants;
  useEffect(() => { onCycleStatus?.(stageStatus); }, [stageStatus, onCycleStatus]);
  useEffect(() => {
    if (externalContext || stageChosen.current || !cycle) return;
    if (["awaiting_receipts", "receipt_review", "financial_handoff", "documents_available"].includes(cycle.status)) setInternalStage("receipts");
    else if (cycle.status === "statement_review") setInternalStage("statement");
  }, [cycle?.status, externalContext]);
  const [contact, setContact] = useState<Contact>(null);
  const [contactOptions, setContactOptions] = useState<ContactOption[]>([]);
  const [contactCursor, setContactCursor] = useState<string | null>(null);
  const [contactChoice, setContactChoice] = useState("");
  const [reminderHours, setReminderHours] = useState("");
  const [contactAttempt, setContactAttempt] = useState<Record<string, unknown> | null>(null);
  const [activeVersion, setActiveVersion] = useState<StatementSourceVersion | null>(null);
  const activeStatementVersion = activeVersion?.version ?? null;
  const [availableSources, setAvailableSources] = useState<ReceivedSource[]>([]);
  const canEmailCorrections = !stale && (!portalEnabled || activeVersion?.channel === "email" ||
    !!activeVersion?.sourceIds.some((sourceId) => availableSources.some((source) => source.sourceId === sourceId && source.channel === "email")));
  const [statementVersion, setStatementVersion] = useState(1);
  const [pageNumber, setPageNumber] = useState(1);
  const [page, setPage] = useState<StatementPage | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candidateCursor, setCandidateCursor] = useState<string | null>(null);
  const [candidateChoice, setCandidateChoice] = useState<Record<string, string>>({});
  const [bindingVersions, setBindingVersions] = useState<Record<string, number>>({});
  const [bindingReason, setBindingReason] = useState<Record<string, string>>({});
  const [reviewReason, setReviewReason] = useState<Record<string, string>>({});
  const [goalChoices, setGoalChoices] = useState<Record<string, GoalChoice>>({});
  const [manualEntries, setManualEntries] = useState<Record<string, boolean>>({});
  const [manualJustification, setManualJustification] = useState<Record<string, string>>({});
  const [manualReference, setManualReference] = useState<Record<string, string>>({});
  const [manualChannel, setManualChannel] = useState<Record<string, string>>({});
  const [manualDate, setManualDate] = useState<Record<string, string>>({});
  const [manualSource, setManualSource] = useState<Record<string, string>>({});
  const [reviewAttempts, setReviewAttempts] = useState<Record<string, Record<string, unknown>>>({});
  const [rubricTarget, setRubricTarget] = useState<{ entryId: string; lineIndex: number; code: string; description: string; side: string; employerCnpj: string } | null>(null);
  const [selectedEntries, setSelectedEntries] = useState<string[]>([]);
  const [correctionText, setCorrectionText] = useState("");
  const [correctionAttempt, setCorrectionAttempt] = useState<Record<string, unknown> | null>(null);
  const [sortDescending, setSortDescending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<"correction" | null>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [approvalAttempt, setApprovalAttempt] = useState<Record<string, unknown> | null>(null);
  const scopeEpoch = useRef(0);
  const pageEpoch = useRef(0);
  const regionEpoch = useRef(0);
  const request: RhPayrollRequest = useCallback((path, init) =>
    authenticatedApiRequest(path, { ...init, getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null) }), [firebaseUser]);
  const cycleId = cycle?.id;
  useEffect(() => {
    if (!cycleId || cycle?.portalMemberId !== undefined || !grants?.sendToAccountant) return;
    const controller = new AbortController();
    void request<PortalOptionsPage>(payrollPortalUrl(PAYROLL_PORTAL_RH, { view: "options", cycleId, limit: 1 }), {
      signal: controller.signal, fallbackError: "Não foi possível consultar a disponibilidade do portal.",
    }).then((result) => {
      if (!controller.signal.aborted) setPortalMembership({ cycleId, memberId: result.currentMemberId });
    }).catch((cause) => {
      if (!controller.signal.aborted) setPortalMembership({ cycleId, memberId: null, error: portalErrorText(cause, "Não foi possível consultar a disponibilidade do portal.") });
    });
    return () => controller.abort();
  }, [cycleId, cycle?.portalMemberId, cycle?.revision, grants?.sendToAccountant, request]);
  const run = useCallback(async (action: () => Promise<void>) => {
    const expectedRegion = regionEpoch.current;
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (cause) { if (expectedRegion === regionEpoch.current) setError(errorMessageOf(cause, "A operação não pôde ser concluída.")); }
    finally { if (expectedRegion === regionEpoch.current) setBusy(false); }
  }, []);
  const clearReviewAttempt = (entryId: string) => setReviewAttempts((old) => { const next = { ...old }; delete next[entryId]; return next; });
  const goalChoice = (entry: Entry) => {
    const stored = goalChoices[entry.id], referenceHash = entry.goalBonus?.reference.hash ?? "";
    return stored?.referenceHash === referenceHash ? stored : { referenceHash, lineIndices: [], noLines: false, justification: "" };
  };
  const changeGoalChoice = (entry: Entry, patch: Partial<GoalChoice>) => {
    setGoalChoices((old) => ({ ...old, [entry.id]: { ...goalChoice(entry), ...patch } }));
    clearReviewAttempt(entry.id);
  };
  const loadRegions = useCallback(async (cursor?: string, append = false) => {
    const expectedScope = scopeEpoch.current;
    setLoading(true); setError("");
    try {
      const result = await request<{ regions: Region[]; nextCursor: string | null }>(query("/api/dp/payroll-cycles/context", { competence, limit: 20, cursor }), { fallbackError: "Não foi possível carregar as regionais." });
      if (expectedScope !== scopeEpoch.current) return;
      setRegions((old) => append ? [...old, ...result.regions] : result.regions); setRegionCursor(result.nextCursor);
    } catch (cause) { if (expectedScope === scopeEpoch.current) setError(errorMessageOf(cause, "Não foi possível carregar as regionais.")); }
    finally { if (expectedScope === scopeEpoch.current) setLoading(false); }
  }, [competence, request]);
  useEffect(() => { if (!externalContext) void loadRegions(); }, [externalContext, loadRegions]);
  const loadCycle = useCallback(async (chosen: Region, expectedRegion = regionEpoch.current, signal?: AbortSignal, onLoaded?: () => void) => {
    const result = await request<{ cycle: Cycle | null; stale: boolean }>(query("/api/dp/payroll-cycles", { competence, organizationKey: chosen.organizationKey, closureVersion: chosen.closureVersion }), { signal, fallbackError: "Não foi possível carregar o ciclo." });
    if (expectedRegion === regionEpoch.current && !signal?.aborted) {
      setCycle(result.cycle);
      setStale(result.stale);
      onLoaded?.();
    }
  }, [competence, request]);
  const refreshSelectedCycle = useCallback(async () => { if (region) await loadCycle(region); }, [region, loadCycle]);
  const resetPage = () => { pageEpoch.current += 1; setPage(null); setAnalysis(null); setCandidates([]); setCandidateCursor(null); setCandidateChoice({}); setBindingVersions({}); setBindingReason({}); setReviewReason({}); setGoalChoices({}); setReviewAttempts({}); setManualEntries({}); setManualJustification({}); setManualReference({}); setManualDate({}); setManualSource({}); setSelectedEntries([]); setCorrectionText(""); setCorrectionAttempt(null); setRubricTarget(null); setConfirm(null); setConfirmApprove(false); setApprovalAttempt(null); };
  const selectStatementVersion = useCallback((version: number) => { pageEpoch.current += 1; setStatementVersion(version); setPage(null); setAnalysis(null); setCandidates([]); setCandidateCursor(null); setCandidateChoice({}); setBindingVersions({}); setGoalChoices({}); setReviewAttempts({}); setSelectedEntries([]); setCorrectionAttempt(null); setRubricTarget(null); setConfirmApprove(false); setApprovalAttempt(null); }, []);
  const collectSources = useCallback((newSources: ReceivedSource[]) =>
    setAvailableSources((old) => [...new Map([...old, ...newSources].map((item) => [item.sourceId, item])).values()]), []);
  const chooseRegion = (chosen: Region) => {
    const expectedRegion = ++regionEpoch.current;
    stageChosen.current = false;
    setInternalStage("accountant");
    resetPage();
    setRegion(chosen); setCycle(null); setStale(false); setContact(null); setContactChoice(""); setReminderHours(""); setContactAttempt(null); setContactOptions([]); setContactCursor(null);
    setActiveVersion(null); setPortalOpen(false); setPortalMembership(null); setTeamConversationOpen(false); setTeamConversationUid(""); setStatementVersion(1); setPageNumber(1); setAvailableSources([]);
    setContactOpen(false); setSourcesPending(null); setSourcesToggled(null); setOnlyPending(false);
    void run(async () => {
      await Promise.all([chosen.closureVersion > 0 ? loadCycle(chosen, expectedRegion) : Promise.resolve(), request<{ contact: Contact }>(query("/api/dp/payroll-contacts", { organizationKey: chosen.organizationKey }), { fallbackError: "Não foi possível carregar o contato." }).then(({ contact: value }) => {
        if (expectedRegion !== regionEpoch.current) return;
        setContact(value); setContactChoice(value?.accountantEntityId ?? ""); setReminderHours(value?.responseReminderHours === null || value?.responseReminderHours === undefined ? "" : String(value.responseReminderHours));
      })]);
    });
  };
  useEffect(() => { if (externalContext) chooseRegion(externalContext.region); }, []); // context is keyed by competence, regional and closure version at the parent
  const loadContacts = (cursor?: string, append = false) => { if (!region) return;
    const expectedRegion = regionEpoch.current;
    void run(async () => {
      const result = await request<{ options: ContactOption[]; nextCursor: string | null }>(query("/api/dp/payroll-contacts/options", { organizationKey: region.organizationKey, limit: 25, cursor }), { fallbackError: "Não foi possível carregar os contatos." });
      if (expectedRegion !== regionEpoch.current) return;
      setContactOptions((old) => append ? [...old, ...result.options] : result.options); setContactCursor(result.nextCursor);
    });
  };
  const saveContact = () => { if (!region || !contactChoice) return;
    const expectedRegion = regionEpoch.current;
    void run(async () => {
      const frozen = contactAttempt ?? { organizationKey: region.organizationKey, accountantEntityId: contactChoice,
        responseReminderHours: reminderHours === "" ? null : Number(reminderHours), expectedVersion: contact?.version ?? 0, operationId: uuid() };
      setContactAttempt(frozen);
      const { contact: saved } = await request<{ contact: NonNullable<Contact> }>("/api/dp/payroll-contacts", { method: "PUT", json: frozen, fallbackError: "Não foi possível salvar o contato." });
      if (expectedRegion !== regionEpoch.current) return;
      setContactAttempt(null);
      setContact(saved); const { contact: reread } = await request<{ contact: Contact }>(query("/api/dp/payroll-contacts", { organizationKey: region.organizationKey }), { fallbackError: "Não foi possível reler o contato." });
      if (expectedRegion !== regionEpoch.current) return;
      setContact(reread);
      setContactOpen(false);
      setNotice("Contato da regional atualizado.");
    });
  };
  const openContact = () => { setContactOpen(true); loadContacts(); };
  const viewClosingPdf = () => { if (!closingPdf) return;
    const expectedRegion = regionEpoch.current;
    setPdfBusy(true); setError("");
    void closingPdf().catch((cause) => { if (expectedRegion === regionEpoch.current) setError(errorMessageOf(cause, "Não foi possível gerar o PDF do fechamento.")); })
      .finally(() => setPdfBusy(false));
  };
  const prepare = () => { if (!region?.personCount) return;
    const expectedRegion = regionEpoch.current;
    void run(async () => {
      const result = await request<{ cycle: Cycle }>("/api/dp/payroll-cycles", { method: "POST", json: { action: "prepare", competence, organizationKey: region.organizationKey, closureVersion: region.closureVersion, operationId: uuid() }, fallbackError: "Não foi possível preparar a folha." });
      if (expectedRegion !== regionEpoch.current) return;
      setCycle(result.cycle); setNotice("Folha preparada. O envio depende de confirmação."); if (!externalContext) await loadRegions();
    });
  };
  const refreshEmailReview = async (signal: AbortSignal, sent: boolean) => {
    if (!region || signal.aborted) return;
    const expectedRegion = regionEpoch.current;
    if (sent) {
      await loadCycle(region, expectedRegion, signal, () => setNotice("Envio solicitado. Confira o estado atualizado."));
      return;
    }
    const { contact: current } = await request<{ contact: Contact }>(query("/api/dp/payroll-contacts", { organizationKey: region.organizationKey }),
      { signal, fallbackError: "Não foi possível atualizar o contato." });
    if (signal.aborted || expectedRegion !== regionEpoch.current) return;
    await loadCycle(region, expectedRegion, signal);
    if (signal.aborted || expectedRegion !== regionEpoch.current) return;
    setContact(current);
    setContactChoice(current?.accountantEntityId ?? "");
    setReminderHours(current?.responseReminderHours == null ? "" : String(current.responseReminderHours));
  };
  const loadPage = (target: number = pageNumber) => { if (!cycle) return;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      const source = await Promise.allSettled([
        request<StatementPage>(query("/api/dp/payroll-cycles/statement", { cycleId: cycle.id, version: statementVersion, page: target }), { fallbackError: "Não foi possível ler a página do extrato." }),
        request<Analysis>(query("/api/dp/payroll-cycles/statement/analysis", { cycleId: cycle.id, version: statementVersion, page: target }), { fallbackError: "A página ainda não foi analisada." }),
      ]);
      if (expectedPage !== pageEpoch.current) return;
      setPage(source[0].status === "fulfilled" ? source[0].value : null);
      setAnalysis(source[1].status === "fulfilled" ? source[1].value : null);
      setSelectedEntries([]);
      if (source[0].status === "rejected" && source[1].status === "rejected") throw source[0].reason;
    });
  };
  const turnPage = (target: number) => {
    pageEpoch.current += 1; setPage(null); setAnalysis(null); setSelectedEntries([]); setCorrectionAttempt(null); setRubricTarget(null); setConfirmApprove(false); setApprovalAttempt(null);
    setPageNumber(target); loadPage(target);
  };
  const analyze = () => { if (!cycle || !page) return;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      await request("/api/dp/payroll-cycles/statement", { method: "POST", json: { action: "analyze", cycleId: cycle.id, version: statementVersion, page: pageNumber }, fallbackError: "Não foi possível analisar a página." });
      const result = await request<Analysis>(query("/api/dp/payroll-cycles/statement/analysis", { cycleId: cycle.id, version: statementVersion, page: pageNumber }), { fallbackError: "Não foi possível ler a análise." });
      if (expectedPage !== pageEpoch.current) return;
      setAnalysis(result);
      setNotice("Análise da página registrada para revisão humana.");
    });
  };
  const loadCandidates = (cursor?: string, append = false) => { if (!cycle) return;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      const result = await request<{ candidates: Candidate[]; nextCursor: string | null }>(query("/api/dp/payroll-cycles/statement/candidates", { cycleId: cycle.id, limit: 50, cursor }), { fallbackError: "Não foi possível carregar a equipe congelada." });
      if (expectedPage !== pageEpoch.current) return;
      setCandidates((old) => append ? [...old, ...result.candidates] : result.candidates); setCandidateCursor(result.nextCursor);
    });
  };
  const bind = (entry: Entry) => { if (!cycle || !analysis || !page || !entry.printed.employerCnpj || !entry.printed.registration) return;
    const selected = candidates.find((person) => person.id === candidateChoice[entry.id]); if (!selected) return;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      const result = await request<{ version: number }>("/api/dp/payroll-cycles/statement", { method: "POST", json: {
        action: "bind_identity", cycleId: cycle.id, statementVersion, statementHash: analysis.statementHash,
        employerCnpj: entry.printed.employerCnpj, accountantRegistration: entry.printed.registration,
        uid: selected.id, employeeId: selected.employeeId, sourcePage: pageNumber, sourcePageTextHash: page.page.textHash,
        expectedVersion: bindingVersions[entry.id] ?? entry.binding.expectedVersion, explanation: bindingReason[entry.id]?.trim(), operationId: uuid(),
      }, fallbackError: "O vínculo não foi confirmado. Confira a prova e o histórico da competência." });
      if (expectedPage !== pageEpoch.current) return;
      setBindingVersions((old) => ({ ...old, [entry.id]: result.version }));
      setNotice(`Vínculo confirmado para ${selected.username}.`);
      const refreshed = await request<Analysis>(query("/api/dp/payroll-cycles/statement/analysis", {
        cycleId: cycle.id, version: statementVersion, page: pageNumber,
      }), { fallbackError: "O vínculo foi confirmado. Reabra a página para atualizar a análise." });
      if (expectedPage === pageEpoch.current) setAnalysis(refreshed);
    });
  };
  const teamPerson = candidates.find((candidate) => candidate.id === teamConversationUid);
  const openTeamConversation = () => {
    setTeamConversationUid("");
    setTeamConversationOpen(true);
    loadCandidates();
  };
  const reloadChangedGoalSource = async (expectedPage: number) => {
    if (!cycle || expectedPage !== pageEpoch.current) return;
    setReviewAttempts({});
    setApprovalAttempt(null);
    setConfirmApprove(false);
    setGoalChoices({});
    // Keep the person's panel mounted while refreshing the rejected reference.
    // The busy state blocks submission and the old goal designation is cleared.
    const refreshed = await request<Analysis>(query("/api/dp/payroll-cycles/statement/analysis", {
      cycleId: cycle.id, version: statementVersion, page: pageNumber,
    }), { fallbackError: "A referência de Metas mudou. Reabra a página do extrato para atualizar a análise." });
    if (expectedPage === pageEpoch.current) setAnalysis(refreshed);
  };
  const review = (entry: Entry) => { if (!cycle || !analysis || !(bindingVersions[entry.id] || entry.binding.status === "current")) return;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      const source = availableSources.find((item) => item.sourceId === manualSource[entry.id]);
      const manual = manualEntries[entry.id] ? { findingIds: entry.findingsWithIds.map((item) => item.id),
        justification: manualJustification[entry.id]?.trim(), accountantConfirmed: true, channel: manualChannel[entry.id] || "email",
        confirmedAt: new Date(manualDate[entry.id]).toISOString(), confirmationReference: manualReference[entry.id]?.trim(),
        ...(source?.sha256 ? { sourceId: source.sourceId, sourceHash: source.sha256 } : {}) } : undefined;
      const choice = goalChoice(entry), reference = entry.goalBonus?.reference;
      const goalBonus = reference ? { referenceHash: reference.hash,
        lineIndices: reference.totalCents === null ? [] : choice.lineIndices,
        ...(reference.totalCents !== null && choice.justification.trim() ? { justification: choice.justification.trim() } : {}) } : undefined;
      const frozen = reviewAttempts[entry.id] ?? { action: "review_person", cycleId: cycle.id, version: statementVersion, entryId: entry.id,
        identityBindingVersion: bindingVersions[entry.id] ?? entry.binding.expectedVersion, statementHash: analysis.statementHash,
        acknowledged: true, explanation: reviewReason[entry.id]?.trim(), expectedReviewVersion: entry.review.version,
        ...(manual ? { manualEvidence: manual } : {}), ...(goalBonus ? { goalBonus } : {}), operationId: uuid() };
      setReviewAttempts((old) => ({ ...old, [entry.id]: frozen }));
      try {
        await request("/api/dp/payroll-cycles/statement", { method: "POST", json: frozen,
          fallbackError: "Não foi possível registrar a revisão desta pessoa." });
      } catch (cause) {
        if (goalSourceChanged(cause)) await reloadChangedGoalSource(expectedPage);
        throw cause;
      }
      if (expectedPage !== pageEpoch.current) return;
      setReviewAttempts((old) => { const next = { ...old }; delete next[entry.id]; return next; });
      const result = await request<Analysis>(query("/api/dp/payroll-cycles/statement/analysis", { cycleId: cycle.id, version: statementVersion, page: pageNumber }), { fallbackError: "Não foi possível atualizar a revisão." });
      if (expectedPage !== pageEpoch.current) return;
      setAnalysis(result);
      setNotice("Revisão humana registrada. Confira o estado derivado pelo servidor.");
    });
  };
  const approve = () => { if (!cycle || !analysis) return;
    const expectedRegion = regionEpoch.current;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      const frozen = approvalAttempt ?? { action: "approve", cycleId: cycle.id, version: statementVersion,
        statementHash: analysis.statementHash, expectedRevision: cycle.revision, operationId: uuid() };
      setApprovalAttempt(frozen);
      try {
        await request("/api/dp/payroll-cycles/statement", { method: "POST", json: frozen,
          fallbackError: "A aprovação não foi concluída. O servidor confere equipe, páginas, rubricas, revisão e fontes." });
      } catch (cause) {
        if (goalSourceChanged(cause)) await reloadChangedGoalSource(expectedPage);
        throw cause;
      }
      if (expectedRegion !== regionEpoch.current) return;
      setConfirmApprove(false); setApprovalAttempt(null); setNotice("Extrato regional aprovado após conferência do servidor.");
      await refreshSelectedCycle();
      if (expectedPage !== pageEpoch.current) return;
      setAnalysis(null);
      const historical = await request<Analysis>(query("/api/dp/payroll-cycles/statement/analysis", {
        cycleId: cycle.id, version: statementVersion, page: pageNumber,
      }), { fallbackError: "O extrato foi aprovado. Reabra a página para consultar a conferência gravada." });
      if (expectedPage === pageEpoch.current) setAnalysis(historical);
    });
  };
  const sendCorrections = () => { if (!cycle || !analysis || !canEmailCorrections) return;
    const expectedRegion = regionEpoch.current;
    void run(async () => {
      const frozen = correctionAttempt ?? { cycleId: cycle.id, version: statementVersion, statementHash: analysis.statementHash,
        expectedRevision: cycle.revision, entryIds: selectedEntries, message: correctionText.trim(), operationId: uuid() };
      setCorrectionAttempt(frozen);
      await request("/api/dp/payroll-cycles/corrections", { method: "POST", json: frozen,
        fallbackError: "Não foi possível confirmar o ajuste. Verifique o estado antes de nova ação." });
      if (expectedRegion !== regionEpoch.current) return;
      setConfirm(null); setCorrectionAttempt(null); setNotice("Pedido de ajustes enviado ao contador."); if (region) await loadCycle(region);
    });
  };
  const sortedRegions = useMemo(() => [...regions].sort((a, b) => (sortDescending ? -1 : 1) * a.name.localeCompare(b.name, "pt-BR")), [regions, sortDescending]);
  const canReadStatement = !!cycle && (portalEnabled || ["statement_review", "awaiting_statement", "awaiting_receipts", "receipt_review", "financial_handoff", "documents_available"].includes(cycle.status));
  const pageCounts = analysis ? statementPageCounts(analysis.entries) : null;
  const visibleEntries = (analysis?.entries ?? []).filter((entry) => !onlyPending || statementEntryState(entry).pending || entry.goalBonus?.needsReview)
    .sort((a, b) => (peopleDescending ? -1 : 1) * (a.printed.printedName || "").localeCompare(b.printed.printedName || "", "pt-BR"));
  // Aberto quando há composição pendente ou nenhuma versão ativa; a escolha de quem usa prevalece.
  const sourcesOpen = sourcesToggled ?? (sourcesPending !== null && (sourcesPending || activeStatementVersion === null));
  // Dentro do Ponto o mês e a regional já têm cabeçalho próprio: sem cartão externo nem segundo título.
  return <section aria-labelledby="payroll-heading" className={externalContext ? "space-y-3" : "rounded-ds-card-lg border border-ds-border bg-ds-surface p-4 space-y-5 sm:p-6"}>
    <div>{externalContext ? null : <p className="text-xs font-semibold uppercase tracking-wide text-ds-ink-muted">Competência · regional</p>}<h2 id="payroll-heading" className={externalContext ? "sr-only" : "text-xl font-bold text-ds-ink"}>Folha regional</h2>
      <p className="text-sm text-ds-ink-muted">{region ? `${region.name} · ${competenceLabel(competence)}` : "Escolha a competência e a regional para começar."}</p></div>
    {!externalContext && region ? <PayrollMacroStages active={activeStage} onChange={goToStage} canPoint={false} payrollBlocked={region.status !== "closed"} cycleStatus={stageStatus} /> : null}
    {!externalContext ? <>
    <div className="flex flex-wrap items-end gap-3"><label className="text-sm font-medium">Competência<input type="month" value={competence} onChange={(event) => {
      scopeEpoch.current += 1; regionEpoch.current += 1; resetPage(); setCompetence(event.target.value); setRegions([]); setRegionCursor(null); setLoading(true); setBusy(false); setError(""); setNotice("");
      setRegion(null); setCycle(null); setContact(null); setContactOptions([]); setContactCursor(null); setContactChoice(""); setReminderHours(""); setContactAttempt(null);
      setActiveVersion(null); setPortalOpen(false); setPortalMembership(null); setTeamConversationOpen(false); setTeamConversationUid(""); setStatementVersion(1); setPageNumber(1); setAvailableSources([]);
      setContactOpen(false); setSourcesPending(null); setSourcesToggled(null); setOnlyPending(false);
    }} className="mt-1 block rounded-ds-sm border border-ds-border p-2" /></label>
      <Button type="button" variant="ds-secondary" onClick={() => void loadRegions()} disabled={loading}>Atualizar regionais</Button>
      <Button type="button" variant="ds-secondary" onClick={() => setSortDescending((value) => !value)}>Ordenar {sortDescending ? "A–Z" : "Z–A"}</Button></div>
    {loading ? <p role="status">Carregando regionais…</p> : null}
    <div className="grid gap-5 lg:grid-cols-[minmax(220px,320px)_minmax(0,1fr)]">
      <div className="min-w-0"><h3 className="font-semibold">Regionais da competência</h3>
        {!loading && regions.length === 0 ? <p className="text-sm text-ds-ink-muted">Nenhuma regional acessível nesta página.</p> : null}
        <div className="mt-2 border-t border-ds-divider">{sortedRegions.map((item) => <LiftRow key={item.organizationKey} selected={region?.organizationKey === item.organizationKey} onClick={() => chooseRegion(item)}>
          <strong className="block text-sm">{item.name}</strong><span className="text-xs text-ds-ink-muted">{item.status === "closed" ? `Ponto fechado · versão ${item.closureVersion}` : "Ponto aberto"}{item.personCount !== null ? ` · ${item.personCount} para lançamento` : ""}</span>
        </LiftRow>)}</div>
        {regionCursor ? <Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void loadRegions(regionCursor, true)}>Carregar mais regionais</Button> : null}
      </div>
      <div className="min-w-0 space-y-6">{!region ? <p className="rounded-ds-md border border-ds-border p-4 text-sm">Selecione uma regional para iniciar.</p> : null}</div>
    </div></> : null}
    {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
    {notice ? <p role="status" className="text-sm text-ds-ok">{notice}</p> : null}
    {stale && activeStage !== "accountant" ? <p role="alert" className="text-sm text-ds-danger">O fechamento mudou. Confira a versão antes de prosseguir.</p> : null}
    {region ? <div className="min-w-0 space-y-6">
        {activeStage === "accountant" ? <PayrollAccountantCard key={JSON.stringify([firebaseUser?.uid, competence, region.organizationKey,
          cycle?.id, cycle?.revision, contact?.version, contact?.accountantEntityId, contact?.recipient, !!grants?.sendToAccountant, !!grants?.bindIdentity])}
          competence={competence} personCount={region.personCount} regionClosed={region.status === "closed"}
          cycleStatus={stageStatus} stale={stale} busy={busy} contactRegistered={!!contact} recipient={contact?.recipient ?? null}
          portalEnabled={portalEnabled && !stale} onEnablePortal={cycle && !stale && region.personCount && region.status === "closed" && grants?.sendToAccountant ? () => setPortalOpen(true) : undefined}
          canSend={!!grants?.sendToAccountant} canManageContact={!!grants?.manageContacts} pdfBusy={pdfBusy}
          sendReview={cycle && contact ? { cycleId: cycle.id, revision: cycle.revision, organizationKey: region.organizationKey,
            contactId: contact.accountantEntityId, contactVersion: contact.version, canIdentify: !!grants?.bindIdentity,
            request, onRefresh: refreshEmailReview } : undefined}
          onPrepare={prepare} onEditContact={openContact}
          onSeeStatement={() => goToStage("statement")} onViewPdf={closingPdf && region.status === "closed" && region.personCount ? viewClosingPdf : undefined} /> : null}
        {activeStage === "statement" && canReadStatement ? <div className="space-y-3">
          <PayrollCard title="Extrato da folha" status={stageStatus ? { label: CYCLE_STATUS_LABELS[stageStatus] ?? stageStatus, variant: "info" } : null}
            actions={portalEnabled && !stale && grants?.bindIdentity ? <Button type="button" variant="ds-secondary" disabled={busy}
              onClick={openTeamConversation}>Conversar com o contador</Button> : undefined}>
            <p className="text-[15px] font-extrabold">{region.name} · {competenceLabel(competence)}</p>
            <p className="text-ds-ink-muted">{activeStatementVersion === null ? "Aguardando seleção de um extrato recebido." : `Versão selecionada: ${statementVersion}${activeStatementVersion === statementVersion ? " (atual)" : " (histórica)"}`}</p>
            <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {([["Colaboradores", cycle?.personCount ?? null], ["Nesta página", pageCounts?.people ?? null], ["Exigem correção nesta página", pageCounts?.needCorrection ?? null], ["Falta sua conferência nesta página", pageCounts?.awaitingReview ?? null]] as const).map(([label, value]) =>
                <div key={label} className="rounded-ds-btn border border-ds-border bg-ds-muted px-3 py-2"><dt className="text-[11px] font-semibold leading-4 text-ds-ink-muted">{label}</dt><dd className="font-ds-mono text-2xl font-extrabold">{value ?? "—"}</dd></div>)}
            </dl>
          </PayrollCard>
          {cycle ? <details className="rounded-ds-card border border-ds-border bg-ds-surface px-4 py-3" open={sourcesOpen}>
            <summary className="cursor-pointer text-sm font-extrabold" onClick={(event) => { event.preventDefault(); setSourcesToggled(!sourcesOpen); }}>Arquivos e versões</summary>
            <div className="mt-3"><PayrollStatementSources key={cycle.id} cycleId={cycle.id} revision={cycle.revision} canCompose={!!grants?.approveStatement && !stale} request={request}
              onVersion={selectStatementVersion} onActiveVersion={setActiveVersion} onSources={collectSources} onPending={setSourcesPending} onChange={refreshSelectedCycle} /></div>
          </details> : null}
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">Página<input className="mt-1 block h-10 w-20 rounded-ds-sm border border-ds-border-input bg-ds-surface px-2" type="number" min="1" max={page?.pageCount} value={pageNumber} onChange={(event) => { setPageNumber(Math.max(1, Number(event.target.value) || 1)); resetPage(); }} /></label>
            <Button type="button" variant="ds-secondary" disabled={busy || portalEnabled && activeStatementVersion === null} onClick={() => loadPage()}>Abrir página</Button>
            {page ? <div className="ml-auto flex items-center gap-2 text-sm">
              <Button type="button" variant="ds-secondary" size="sm" aria-label="Página anterior" disabled={busy || pageNumber <= 1} onClick={() => turnPage(pageNumber - 1)}>‹</Button>
              <span>Página {page.page.pageNumber} de {page.pageCount}</span>
              <Button type="button" variant="ds-secondary" size="sm" aria-label="Próxima página" disabled={busy || pageNumber >= page.pageCount} onClick={() => turnPage(pageNumber + 1)}>›</Button>
            </div> : null}
          </div>
          {page ? <><details><summary className="cursor-pointer text-sm font-semibold">Texto de origem da página</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-ds-sm bg-ds-input p-3 text-xs">{page.page.text}</pre></details>
            {!analysis && !stale && cycle?.status === "statement_review" && statementVersion === activeStatementVersion ? <Button type="button" disabled={busy} onClick={analyze}>Analisar esta página</Button> : null}</> : null}
          {analysis ? <>
            {analysis.versionStatus !== "awaiting_review" || statementVersion !== activeStatementVersion ? <p role="status" className="rounded-ds-btn bg-ds-neutral-bg px-3 py-2 text-sm">Versão histórica: consulte a análise e os achados; ações de vínculo, revisão e ajuste ficam na versão vigente.</p> : null}
            {!analysis.entries.length ? <p role="alert" className="text-sm text-ds-danger">Nenhuma pessoa identificada nesta página; é necessária triagem.</p> : null}
            {analysis.entries.length ? <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={onlyPending} onChange={(event) => setOnlyPending(event.target.checked)} /> Só pendências</label>
              <Button type="button" variant="ds-secondary" size="sm" onClick={() => setPeopleDescending((value) => !value)}>Ordenar {peopleDescending ? "A–Z" : "Z–A"}</Button>
            </div> : null}
            {analysis.entries.length && !visibleEntries.length ? <p className="text-sm text-ds-ink-muted">Nenhuma pendência nesta página.</p> : null}
            {visibleEntries.map((entry) => { const state = statementEntryState(entry);
              const editable = !stale && cycle?.status === "statement_review" && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion;
              const bound = !!bindingVersions[entry.id] || entry.binding.status === "current";
              const uid = entry.binding.status === "current" ? entry.binding.uid : undefined;
              const choice = goalChoice(entry), goalTotal = entry.goalBonus?.reference.totalCents ?? null;
              const chooseGoalLines = editable && !!grants?.approveStatement && goalTotal !== null;
              const statementBonus = choice.noLines || choice.lineIndices.length
                ? goalBonusStatementCents(entry.printed.lines, choice.lineIndices) : null;
              const difference = goalTotal !== null && statementBonus !== null ? statementBonus - goalTotal : null;
              const goalReady = !chooseGoalLines || (difference !== null && (difference === 0 || choice.justification.trim().length >= 20));
              const activeProof = statementVersion === activeVersion?.version && activeVersion.statementHash === analysis.statementHash
                && entry.analysisHash && /^[a-f0-9]{64}$/.test(activeVersion.versionId) && /^[a-f0-9]{64}$/.test(entry.analysisHash)
                ? { versionId: activeVersion.versionId, entryId: entry.id, statementHash: analysis.statementHash, analysisHash: entry.analysisHash } : null;
              const showPortalConversation = !!cycle && !!uid && (portalEnabled || portalReadOnlyFallback);
              const findings = activeProof ? (entry.findingsWithIds ?? []).map((finding) => ({
                reference: { ...activeProof, findingId: finding.id },
                label: [finding.code, finding.description || issueLabel[finding.issue]].filter(Boolean).join(" · "),
              })) : [];
              return <PayrollStatementPersonPanel key={entry.id} name={entry.printed.printedName || "Nome ilegível"} printed={entry.printed}
                chips={<>{state.blocking.length ? <StatusPill variant="danger">{state.blocking.length} {state.blocking.length === 1 ? "ponto exige correção" : "pontos exigem correção"}</StatusPill> : null}
                  {entry.goalBonus?.needsReview ? <StatusPill variant="warn">Reconferir metas</StatusPill>
                    : state.reviewed ? <StatusPill variant="ok">Conferido</StatusPill> : !state.blocking.length ? <StatusPill variant="warn">Falta sua conferência</StatusPill> : null}</>}
                needsCorrection={state.blocking.length > 0}
                findingsAside={[state.blocking.length ? `${state.blocking.length} para correção` : null, state.withoutRule ? `${state.withoutRule} ${state.withoutRule === 1 ? "rubrica sem regra automática" : "rubricas sem regra automática"}` : null].filter(Boolean).join(" · ")}
                findings={entry.analysis.findings.length ? <ul className="list-disc pl-5">{state.blocking.map((item, index) => <li key={index}>{issueLabel[item.issue] ?? item.issue}{item.code ? ` · ${item.code}` : ""}{item.description ? ` · ${item.description}` : ""}</li>)}
                    {state.withoutRule ? <li>{state.withoutRule} {state.withoutRule === 1 ? "rubrica sem regra de conferência aprovada" : "rubricas sem regra de conferência aprovada"}: {entry.analysis.findings.filter((item) => item.issue === "line_requires_source_rule").map((item) => item.code || item.description).filter(Boolean).join(", ")}</li> : null}</ul> : null}
                lineAction={(line, index) => <div className="flex flex-wrap items-center justify-end gap-2">
                  {line.code && entry.printed.employerCnpj && line.side !== "unknown" ? <Button type="button" size="xs" variant="ds-secondary" onClick={() => setRubricTarget({ entryId: entry.id, lineIndex: index, code: line.code!, description: line.description, side: line.side, employerCnpj: entry.printed.employerCnpj! })}>Rubrica</Button> : "Pendente"}
                  {chooseGoalLines && goalBonusStatementCents(entry.printed.lines, [index]) !== null ? <label className="inline-flex items-center gap-1">
                    <input type="checkbox" disabled={busy} aria-label={`Designar linha ${index + 1} como premiação de metas`} checked={choice.lineIndices.includes(index)}
                      onChange={(event) => changeGoalChoice(entry, { noLines: false, lineIndices: event.target.checked
                        ? [...choice.lineIndices, index] : choice.lineIndices.filter((selected) => selected !== index) })} /> Meta
                  </label> : null}
                </div>}>
                {grants?.bindIdentity && editable && bound ? <p role="status">Vínculo vigente nesta versão. O histórico é revalidado ao revisar.</p> : grants?.bindIdentity && editable && entry.binding.status === "stale" ? <p role="alert" className="text-ds-danger">Vínculo de outra versão: reconfirme com prova da página atual.</p> : null}
                {grants?.bindIdentity && editable ? <PayrollDisclosure title="Confirmar titular da equipe fechada" aside={bound ? "Vinculado" : "Pendente"} defaultOpen={!bound}>
                  {!candidates.length ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadCandidates()}>Carregar equipe congelada</Button> : null}
                  {candidates.length ? <label className="block">Titular<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={candidateChoice[entry.id] ?? entry.binding.uid ?? ""} onChange={(event) => setCandidateChoice((old) => ({ ...old, [entry.id]: event.target.value }))}><option value="">Selecione após conferir a prova</option>{candidates.map((person) => <option key={person.id} value={person.id}>{person.username} · {person.jobRoleName || "função não informada"} · {person.cpfLastFour ? `CPF final ${person.cpfLastFour}` : "CPF não disponível"}</option>)}</select></label> : null}
                  {candidates.some((person) => person.username === candidates.find((candidate) => candidate.id === (candidateChoice[entry.id] ?? entry.binding.uid))?.username && person.id !== (candidateChoice[entry.id] ?? entry.binding.uid)) ? <p className="text-ds-danger">Há homônimos. Confira função e os quatro últimos dígitos do CPF na fonte autorizada antes de confirmar.</p> : null}
                  {candidateCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadCandidates(candidateCursor, true)}>Carregar mais pessoas</Button> : null}
                  <label className="block">Motivo e evidência do vínculo<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={bindingReason[entry.id] ?? ""} onChange={(event) => setBindingReason((old) => ({ ...old, [entry.id]: event.target.value }))} /></label>
                  <Button type="button" disabled={busy || !candidateChoice[entry.id] || !bindingReason[entry.id]?.trim() || !entry.printed.employerCnpj || !entry.printed.registration || entry.printed.ambiguous} onClick={() => bind(entry)}>Confirmar vínculo</Button>
                </PayrollDisclosure> : null}
                {entry.goalBonus ? <PayrollGoalBonus view={entry.goalBonus} historical={!editable} /> : null}
                {grants?.approveStatement && editable ? <PayrollDisclosure title="Revisão humana" aside={entry.goalBonus?.needsReview ? "Atualizar conferência" : state.reviewed ? "Confirmada" : "Pendente"} defaultOpen={!state.reviewed || entry.goalBonus?.needsReview}>
                  <p>Situação: {entry.review.status === "confirmed" ? "Confirmada" : entry.review.status === "needs_rule" ? "Aguardando evidência de regra/fonte" : "Ainda não revisada"}. A conferência automática cobre a integridade documental; cálculo tributário e regra monetária exigem confirmação humana.</p>
                  {chooseGoalLines ? <fieldset className="space-y-2 rounded-ds-sm border border-ds-border p-3">
                    <legend className="px-1 font-semibold">Conferir premiação de metas</legend>
                    <p>Marque as linhas correspondentes em Proventos.</p>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={busy} checked={choice.noLines}
                      onChange={(event) => changeGoalChoice(entry, { noLines: event.target.checked, lineIndices: [] })} /> Nenhum provento corresponde à premiação</label>
                    {difference !== null ? <p>Proventos designados {payrollMoney(statementBonus)} · Diferença {payrollMoney(difference)}</p> : null}
                    {difference !== null && difference !== 0 ? <label className="block">Justificativa da diferença (mínimo de 20 caracteres)
                      <textarea disabled={busy} maxLength={2000} className="mt-1 w-full rounded-ds-sm border border-ds-border p-2"
                        value={choice.justification} onChange={(event) => changeGoalChoice(entry, { justification: event.target.value })} />
                    </label> : null}
                  </fieldset> : null}
                  <label className="block">Conclusão e motivo<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={reviewReason[entry.id] ?? ""} onChange={(event) => { setReviewReason((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                  {entry.findingsWithIds?.length > 0 && entry.findingsWithIds.every((finding) => finding.issue === "line_requires_source_rule") ? <label className="flex items-center gap-2"><input type="checkbox" checked={!!manualEntries[entry.id]} onChange={(event) => { setManualEntries((old) => ({ ...old, [entry.id]: event.target.checked })); clearReviewAttempt(entry.id); }} /> Registrar conferência humana da falta de regra/fonte com o contador</label>
                    : entry.findingsWithIds?.length > 0 ? <p className="text-ds-danger">Achados de identidade, legibilidade ou aritmética exigem correção do extrato; não admitem aceite manual.</p> : null}
                  {manualEntries[entry.id] ? <div className="space-y-2 border-l-2 border-ds-accent pl-3">
                    <p>Esta declaração cobre todos os {entry.findingsWithIds.length} achados atuais desta pessoa. O servidor revalida cada um.</p>
                    {portalEnabled && !contact ? <p role="status" className="text-ds-ink-muted">Cadastre o contato contábil em Enviar ao contador para registrar esta evidência.</p> : null}
                    <label className="block">Justificativa da conferência<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualJustification[entry.id] ?? ""} onChange={(event) => { setManualJustification((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                    <label className="block">Canal<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualChannel[entry.id] ?? "email"} onChange={(event) => { setManualChannel((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }}><option value="email">E-mail</option><option value="phone">Telefone</option><option value="meeting">Reunião</option><option value="other">Outro</option></select></label>
                    <label className="block">Data e hora da confirmação<input type="datetime-local" className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualDate[entry.id] ?? ""} onChange={(event) => { setManualDate((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                    <label className="block">Referência da confirmação<input className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualReference[entry.id] ?? ""} onChange={(event) => { setManualReference((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                    <label className="block">Original consultado (opcional)<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualSource[entry.id] ?? ""} onChange={(event) => { setManualSource((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }}><option value="">Sem original específico</option>{availableSources.filter((source) => source.sha256).map((source) => <option key={source.sourceId} value={source.sourceId}>{source.filename || "Original recebido"}</option>)}</select></label>
                  </div> : null}
                  <Button type="button" disabled={busy || !bound || !goalReady || !reviewReason[entry.id]?.trim() || entry.printed.continuesOnNextPage || entry.review.status === "needs_rule" && !manualEntries[entry.id]
                    || !!manualEntries[entry.id] && (manualJustification[entry.id]?.trim().length ?? 0) < 20 || !!manualEntries[entry.id] && (manualReference[entry.id]?.trim().length ?? 0) < 8 || !!manualEntries[entry.id] && !manualDate[entry.id]} onClick={() => review(entry)}>{entry.review.status === "needs_rule" ? "Concluir revisão com evidência"
                    : entry.review.status === "confirmed" ? "Registrar nova revisão" : "Registrar revisão"}</Button></PayrollDisclosure> : null}
                {showPortalConversation ? <PayrollDisclosure title="Conversa no portal do contador">
                  {portalMember && grants?.sendCorrections && statementVersion === activeStatementVersion && !activeProof && entry.findingsWithIds?.length
                    ? <p className="mb-2 text-xs text-ds-ink-muted">A referência do achado está indisponível. Atualize Arquivos e versões para publicá-la.</p> : null}
                  <PayrollPortalConversation key={`${cycle.id}/${uid}/${portalMember ?? ""}`} cycleId={cycle.id} uid={uid}
                    name={entry.printed.printedName || "Colaborador"} mode={{ kind: "rh", request, memberId: grants?.sendCorrections && !stale ? portalMember ?? undefined : undefined }}
                    findings={findings} />
                </PayrollDisclosure> : null}
                {canEmailCorrections && grants?.sendCorrections && cycle?.status === "statement_review" && editable ? <label className="flex min-h-9 items-center gap-2"><input type="checkbox" checked={selectedEntries.includes(entry.id)} onChange={(event) => { setCorrectionAttempt(null); setSelectedEntries((old) => event.target.checked ? [...old, entry.id] : old.filter((id) => id !== entry.id)); }} /> Incluir no pedido de ajustes</label> : null}
              </PayrollStatementPersonPanel>; })}
            <PayrollStatementComparison entries={analysis.entries} version={statementVersion} labelOf={(issue) => issueLabel[issue] ?? issue} />
          </> : null}
          <PayrollCard title="Conversa com o contador">
            {availableSources.length ? <ol aria-label="Originais recebidos" className="space-y-2">{availableSources.map((source) => <li key={source.sourceId} className="max-w-[92%] rounded-ds-btn border border-ds-border bg-ds-muted px-3 py-2">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-muted">Recebido do contador</p>
              <p className="font-bold">{source.emailSubject || "Sem assunto"}</p>
              <p className="text-xs text-ds-ink-muted">{source.filename || "PDF sem nome"}{source.receivedAt ? ` · ${new Date(source.receivedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" })}` : ""}</p>
            </li>)}</ol> : <p className="text-ds-ink-muted">Nenhum original recebido nesta consulta.</p>}
            {canEmailCorrections && analysis && grants?.sendCorrections && cycle?.status === "statement_review" && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion ? <div className="space-y-2 rounded-ds-btn border border-dashed border-ds-ink-faint p-3">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-muted">Rascunho · ainda não enviado</p>
              <p>Selecione até 20 pessoas desta página e revise a mensagem antes do envio.</p>
              {selectedEntries.length ? <p className="font-semibold">{analysis.entries.filter((entry) => selectedEntries.includes(entry.id)).map((entry) => entry.printed.printedName || "Nome ilegível").join(", ")}</p> : <p className="text-ds-ink-muted">Nenhuma pessoa selecionada.</p>}
              <label className="block">Mensagem<textarea className="mt-1 min-h-28 w-full rounded-ds-sm border border-ds-border-input bg-ds-surface p-2" value={correctionText} onChange={(event) => { setCorrectionText(event.target.value); setCorrectionAttempt(null); }} /></label>
              <div className="flex justify-end"><Button type="button" variant={selectedEntries.length ? undefined : "ds-secondary"} disabled={busy || selectedEntries.length < 1 || selectedEntries.length > 20 || correctionText.trim().length < 20} onClick={() => setConfirm("correction")}>Revisar pedido de ajustes</Button></div>
            </div> : null}
          </PayrollCard>
          {analysis && grants?.approveStatement && cycle?.status === "statement_review" && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion ? <div className="flex flex-wrap items-center justify-end gap-3 rounded-ds-card border border-ds-border bg-ds-surface p-4 text-sm">
            <p className="min-w-0 flex-1 basis-60 text-ds-ink-muted">Antes de aprovar, revise todas as páginas e pessoas, confirme as rubricas com o contador e documente os achados elegíveis. O servidor impede aprovação incompleta.</p>
            {confirmApprove ? <InlineConfirm className="w-full flex-wrap" message="Aprovar o extrato regional após conferir todas as pessoas, páginas, rubricas e fontes?" confirmLabel="Aprovar extrato" onConfirm={approve} onCancel={() => setConfirmApprove(false)} loading={busy} />
              : <Button type="button" variant={selectedEntries.length ? "ds-secondary" : undefined} disabled={busy} onClick={() => setConfirmApprove(true)}>Revisar aprovação regional</Button>}
          </div> : null}
          {cycle?.status === "awaiting_receipts" && stageStatus ? <div className="flex flex-wrap items-center justify-end gap-3 rounded-ds-card border border-ds-border bg-ds-surface p-4 text-sm">
            <p className="min-w-0 flex-1 basis-60 text-ds-ink-muted">{portalEnabled ? "Extrato aprovado. O contador já pode anexar recibos pelo portal quando tiver cobertura integral." : AFTER_APPROVAL[stageStatus]}</p>
            <Button type="button" variant={stageStatus === "receipts_not_requested" && grants?.sendToAccountant ? undefined : "ds-secondary"} onClick={() => goToStage("receipts")}>Ir para Recibos</Button>
          </div> : null}
        </div> : null}
        {activeStage === "statement" && !canReadStatement ? <p className="rounded-ds-card border border-ds-border p-4 text-sm">O extrato fica disponível após o envio ao contador e o recebimento da resposta. Confira a etapa Enviar ao contador.</p> : null}
        {activeStage === "receipts" && cycle?.status === "awaiting_receipts" ? <PayrollReceiptRequest key={`${cycle.id}/${cycle.revision}`} cycleId={cycle.id} competence={competence}
          regionName={region.name} portalEnabled={portalEnabled} canSend={!!grants?.sendToAccountant && !stale} request={request} onChanged={refreshSelectedCycle} /> : null}
        {isReceiptsView(activeStage) ? cycle && (cycle.status !== "prepared" || portalEnabled && activeStage === "receipts")
          ? <PayrollReceiptsFinance key={`${firebaseUser?.uid}/${cycle.id}/${activeStage}`} view={activeStage} cycleId={cycle.id} cycleRevision={cycle.revision} competence={competence} regionName={region.name} grants={receiptGrants} portalMemberId={portalMember ?? undefined} portalReadOnlyFallback={portalReadOnlyFallback} request={request} getToken={() => firebaseUser?.getIdToken() ?? Promise.resolve(null)} />
          : <p className="rounded-ds-card border border-ds-border p-4 text-sm">Esta etapa aguarda o envio ao contador. Confira Fechamento da folha › Enviar ao contador.</p> : null}
        {activeStage === "tracking" ? cycle && region
          ? <PayrollTrackingPanel key={cycle.id} cycleId={cycle.id} competence={competence} regionName={region.name} request={request} onOpenConversations={() => goToStage("conversations")} />
          : <p className="rounded-ds-card border border-ds-border p-4 text-sm">O acompanhamento fica disponível depois que os recibos forem liberados para pagamento.</p> : null}
        {activeStage === "conversations" ? cycle
          ? <PayrollConversationQueue key={cycle.id} competence={competence} cycleId={cycle.id} />
          : <p className="rounded-ds-card border border-ds-border p-4 text-sm">As conversas desta regional ficam disponíveis após a preparação da folha e a liberação individual dos contracheques.</p> : null}
      </div> : null}
    {activeStage === "accountant" && cycle && region && portalMembership?.cycleId === cycle.id && portalMembership.error
      ? <p role="status" className="text-sm text-ds-ink-muted">{portalMembership.error}</p> : null}
    {activeStage === "accountant" && portalOpen && cycle && region && !stale && grants?.sendToAccountant ? <PayrollPortalEnable
      key={JSON.stringify([firebaseUser?.uid, cycle.id, cycle.revision, portalMember, !!grants?.bindIdentity])} cycleId={cycle.id} revision={cycle.revision}
      canIdentify={!!grants?.bindIdentity} portalEnabled={portalEnabled} regionName={region.name} request={request}
      onClose={() => setPortalOpen(false)} onRefresh={(signal) => loadCycle(region, regionEpoch.current, signal)}
      onEnabled={(result, signal) => loadCycle(region, regionEpoch.current, signal, () => {
        setPortalMembership({ cycleId: cycle.id, memberId: result.memberId });
        setNotice(result.replayed ? "A seleção já estava disponibilizada no portal do contador." : "Ciclo disponibilizado no portal do contador.");
        setPortalOpen(false);
      })} /> : null}
    {teamConversationOpen && cycle && portalMember && grants?.bindIdentity ? <SidePanel open onOpenChange={setTeamConversationOpen}
      title="Conversar com o contador" subtitle={region?.name}>
      <p className="text-sm">Escolha uma pessoa da equipe fechada. O envio exige uma liberação vigente para o contador.</p>
      {busy ? <p role="status" className="text-sm">Carregando colaboradores…</p> : null}
      {error ? <div className="space-y-2"><p role="alert" className="text-sm text-ds-danger">{error}</p>
        <Button type="button" variant="ds-secondary" onClick={() => loadCandidates()}>Atualizar colaboradores</Button></div> : null}
      {candidates.length ? <label className="block space-y-1 text-sm">Colaborador da equipe<span className="relative block">
        <select value={teamPerson?.id ?? ""} onChange={(event) => setTeamConversationUid(event.target.value)}
          className="min-h-11 w-full appearance-none truncate rounded-ds-sm border border-ds-border-input bg-ds-surface pl-3 pr-9">
          <option value="">Selecione</option>
          {sortByTitle(candidates, (person) => person.username).map((person) => <option key={person.id} value={person.id}>
            {person.username}{person.jobRoleName ? ` · ${person.jobRoleName}` : ""}{person.cpfLastFour ? ` · CPF final ${person.cpfLastFour}` : ""}
          </option>)}
        </select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3.5 h-4 w-4" />
      </span></label> : !busy && !error && !candidateCursor ? <p className="text-sm text-ds-ink-muted">Nenhum colaborador identificado nesta equipe.</p> : null}
      {candidateCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadCandidates(candidateCursor, true)}>Carregar mais colaboradores</Button> : null}
      {teamPerson ? <PayrollPortalConversation key={`${cycle.id}/${teamPerson.id}/${portalMember}`} cycleId={cycle.id} uid={teamPerson.id}
        name={teamPerson.username} mode={{ kind: "rh", request, memberId: grants?.sendCorrections && !stale ? portalMember : undefined }} /> : null}
    </SidePanel> : null}
    <SidePanel open={contactOpen && !!grants?.manageContacts} onOpenChange={setContactOpen} kicker="Folha regional" title="Contato do contador" subtitle={region ? region.name : undefined}>
      <div className="space-y-3 text-sm">
        <p>{contact?.recipient ? `${contact.recipient.companyName} · ${contact.recipient.department} · ${contact.recipient.email}` : contact ? "Contato indisponível; confira o cadastro." : "Nenhum contato selecionado"}</p>
        {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
        <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadContacts()}>Atualizar contatos cadastrados</Button>
        {contactOptions.length ? <label className="block">Contato<select className="mt-1 w-full rounded-ds-sm border border-ds-border-input bg-ds-surface p-2" value={contactChoice} onChange={(event) => { setContactChoice(event.target.value); setContactAttempt(null); }}><option value="">Selecione</option>{contactOptions.map((option) => <option key={option.id} value={option.id}>{option.companyName} · {option.department} · {option.email}</option>)}</select></label>
          : <p role="status" className="text-ds-ink-muted">{busy ? "Carregando contatos…" : "Nenhum contato cadastrado nesta consulta."}</p>}
        {contactCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadContacts(contactCursor, true)}>Carregar mais contatos</Button> : null}
        <label className="block">Prazo para aviso interno ao DP (horas)<input type="number" min="1" max="720" step="1" placeholder="Sem prazo configurado" className="mt-1 w-full rounded-ds-sm border border-ds-border-input bg-ds-surface p-2" value={reminderHours} onChange={(event) => { setReminderHours(event.target.value); setContactAttempt(null); }} /></label>
        <p className="text-xs text-ds-ink-muted">Em branco: sem aviso. A mudança não reprogride pedidos já abertos; um novo pedido humano é necessário. Nenhum e-mail automático será enviado ao contador.</p>
        {contactChoice ? <Button type="button" disabled={busy || reminderHours !== "" && (!Number.isInteger(Number(reminderHours)) || Number(reminderHours) < 1 || Number(reminderHours) > 720)} onClick={saveContact}>Salvar contato e prazo</Button> : null}
      </div>
    </SidePanel>
    <SidePanel open={canEmailCorrections && confirm === "correction"} onOpenChange={(open) => { if (!open) setConfirm(null); }} kicker="Folha regional" title="Revisar pedido de ajustes" subtitle="A mensagem será enviada na conversa do contador somente após confirmação.">
      <p className="text-sm">{region?.name} · versão {statementVersion} · {selectedEntries.length} pessoa(s)</p>
      <div className="whitespace-pre-wrap rounded-ds-sm bg-ds-surface p-3 text-sm">{correctionText}</div>
      <InlineConfirm message="Enviar este pedido de ajustes ao contador?" confirmLabel="Enviar pedido" onConfirm={sendCorrections} onCancel={() => setConfirm(null)} loading={busy} />
    </SidePanel>
    {cycle && analysis ? <PayrollRubricPanel open={!!rubricTarget} onClose={() => setRubricTarget(null)} target={rubricTarget} cycleId={cycle.id}
      version={statementVersion} statementHash={analysis.statementHash} canConfirm={!!grants?.confirmRubrics && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion}
      request={request} onConfirmed={() => setNotice("Rubrica confirmada; a aprovação regional ainda verifica todo o conjunto.")} /> : null}
  </section>;
}
