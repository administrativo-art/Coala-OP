"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { LiftRow } from "@/components/patterns/lift-row";
import { SidePanel } from "@/components/patterns/side-panel";
import { PayrollStatementSources } from "./payroll-statement-sources";
import { PayrollRubricPanel } from "./payroll-rubric-panel";
import { PayrollReceiptsFinance } from "./payroll-receipts-finance";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { errorMessageOf } from "@/components/patterns/panel-form";
import type { PermissionSet } from "@/types";
import { PayrollMacroStages, type PayrollMacroStage } from "./payroll-macro-stages";
import { PayrollConversationQueue } from "./payroll-conversation-queue";
import { competenceLabel } from "../time-adjustments/closure-year-overview";

type Grants = NonNullable<PermissionSet["dp"]["payroll"]>;
export type Region = { organizationKey: string; name: string; status: "open" | "closed"; closureVersion: number; personCount: number; cycleId: string | null };
type Cycle = { id: string; closureVersion: number; personCount: number; status: string; revision: number };
type Contact = { accountantEntityId: string; version: number; responseReminderHours: number | null; recipient?: { companyName: string; department: string; email: string } | null } | null;
type ContactOption = { id: string; companyName: string; department: string; email: string };
type Candidate = { id: string; username: string; employeeId: string; jobRoleName: string | null; cpfLastFour: string | null };
type Printed = { employerCnpj: string | null; registration: string | null; printedName: string | null; ambiguous: boolean; continuesOnNextPage: boolean;
  lines: Array<{ code: string | null; description: string; side: string; reference: string | null; amountCents: number | null; unreadable: boolean }>;
  totals: Array<{ label: string; amountCents: number | null }>; bases: Array<{ label: string; amountCents: number | null }>; warnings: string[] };
type Entry = { id: string; printed: Printed; analysis: { status: string; findings: Array<{ issue: string; description: string; code: string | null }> };
  comparison: { resolved: unknown[]; continued: unknown[]; fresh: unknown[] };
  findingsWithIds: Array<{ id: string; issue: string; description: string; code: string | null }>;
  review: { status: string; version: number; ruleCoverage?: string };
  binding: { status: "incomplete" | "unbound" | "current" | "stale"; expectedVersion: number; uid?: string; employeeId?: string } };
type Analysis = { statementHash: string; versionStatus: string; page: { number: number; pageCount: number; pageTextHash: string }; entries: Entry[] };
type StatementPage = { statementHash: string; pageCount: number; page: { pageNumber: number; text: string; textHash: string } };
const money = (cents: number | null) => cents === null ? "Valor ilegível" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const uuid = () => crypto.randomUUID();
const labelStatus: Record<string, string> = { prepared: "Pronto para enviar", preparing_send: "Envio em andamento", send_uncertain: "Envio sem confirmação", awaiting_statement: "Aguardando extrato", statement_review: "Extrato em revisão", preparing_correction: "Ajuste em envio", correction_uncertain: "Ajuste sem confirmação", awaiting_receipts: "Aguardando recibos", receipt_review: "Recibos em conferência", financial_handoff: "Encaminhamento financeiro", documents_available: "Documentos disponíveis" };
const issueLabel: Record<string, string> = { identity_or_page_incomplete: "Identidade ou página incompleta", no_lines: "Sem rubricas", line_incomplete: "Rubrica incompleta", line_requires_source_rule: "Rubrica sem regra de conferência aprovada", total_unclassified_or_duplicate: "Total sem classificação ou duplicado", totals_inconsistent_or_missing: "Totais ausentes ou inconsistentes", base_incomplete: "Base incompleta", source_warning: "Alerta da fonte" };
function previousCompetence() { const now = new Date(); return new Date(Date.UTC(now.getFullYear(), now.getMonth() - 1, 1)).toISOString().slice(0, 7); }
function query(path: string, values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams(); Object.entries(values).forEach(([key, value]) => { if (value !== undefined) params.set(key, String(value)); });
  return `${path}?${params}`;
}

export function RegionalPayrollSection({ firebaseUser, grants, externalContext, stage: controlledStage, onCycleStatus }: { firebaseUser: FirebaseUser | null; grants: Grants;
  externalContext?: { competence: string; region: Region }; stage?: PayrollMacroStage; onCycleStatus?: (status: string | null) => void }) {
  const [competence, setCompetence] = useState(externalContext?.competence ?? previousCompetence);
  const [regions, setRegions] = useState<Region[]>([]);
  const [regionCursor, setRegionCursor] = useState<string | null>(null);
  const [region, setRegion] = useState<Region | null>(externalContext?.region ?? null);
  const [internalStage, setInternalStage] = useState<PayrollMacroStage>("accountant");
  const stageChosen = useRef(false);
  const activeStage = controlledStage ?? internalStage;
  useEffect(() => { setConfirm(null); setRubricTarget(null); setConfirmApprove(false); }, [activeStage]);
  const [cycle, setCycle] = useState<Cycle | null>(null);
  useEffect(() => { onCycleStatus?.(cycle?.status ?? null); }, [cycle?.status, onCycleStatus]);
  useEffect(() => {
    if (externalContext || stageChosen.current || !cycle) return;
    if (["awaiting_receipts", "receipt_review", "financial_handoff", "documents_available"].includes(cycle.status)) setInternalStage("receipts");
    else if (cycle.status === "statement_review") setInternalStage("statement");
  }, [cycle?.status, externalContext]);
  const [stale, setStale] = useState(false);
  const [contact, setContact] = useState<Contact>(null);
  const [contactOptions, setContactOptions] = useState<ContactOption[]>([]);
  const [contactCursor, setContactCursor] = useState<string | null>(null);
  const [contactChoice, setContactChoice] = useState("");
  const [reminderHours, setReminderHours] = useState("");
  const [contactAttempt, setContactAttempt] = useState<Record<string, unknown> | null>(null);
  const [activeStatementVersion, setActiveStatementVersion] = useState<number | null>(null);
  const [availableSources, setAvailableSources] = useState<Array<{ sourceId: string; filename: string | null; sha256: string | null }>>([]);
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
  const [confirm, setConfirm] = useState<"send" | "correction" | null>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [approvalAttempt, setApprovalAttempt] = useState<Record<string, unknown> | null>(null);
  const scopeEpoch = useRef(0);
  const pageEpoch = useRef(0);
  const regionEpoch = useRef(0);
  const request = useCallback(<T,>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) =>
    authenticatedApiRequest<T>(path, { ...init, getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null) }), [firebaseUser]);
  const run = useCallback(async (action: () => Promise<void>) => {
    const expectedRegion = regionEpoch.current;
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (cause) { if (expectedRegion === regionEpoch.current) setError(errorMessageOf(cause, "A operação não pôde ser concluída.")); }
    finally { if (expectedRegion === regionEpoch.current) setBusy(false); }
  }, []);
  const clearReviewAttempt = (entryId: string) => setReviewAttempts((old) => { const next = { ...old }; delete next[entryId]; return next; });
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
  const loadCycle = useCallback(async (chosen: Region, expectedRegion = regionEpoch.current) => {
    const result = await request<{ cycle: Cycle | null; stale: boolean }>(query("/api/dp/payroll-cycles", { competence, organizationKey: chosen.organizationKey, closureVersion: chosen.closureVersion }), { fallbackError: "Não foi possível carregar o ciclo." });
    if (expectedRegion === regionEpoch.current) { setCycle(result.cycle); setStale(result.stale); }
  }, [competence, request]);
  const refreshSelectedCycle = useCallback(async () => { if (region) await loadCycle(region); }, [region, loadCycle]);
  const resetPage = () => { pageEpoch.current += 1; setPage(null); setAnalysis(null); setCandidates([]); setCandidateCursor(null); setCandidateChoice({}); setBindingVersions({}); setBindingReason({}); setReviewReason({}); setReviewAttempts({}); setManualEntries({}); setManualJustification({}); setManualReference({}); setManualDate({}); setManualSource({}); setSelectedEntries([]); setCorrectionText(""); setCorrectionAttempt(null); setRubricTarget(null); setConfirm(null); setConfirmApprove(false); setApprovalAttempt(null); };
  const selectStatementVersion = useCallback((version: number) => { pageEpoch.current += 1; setStatementVersion(version); setPage(null); setAnalysis(null); setCandidates([]); setCandidateCursor(null); setCandidateChoice({}); setBindingVersions({}); setReviewAttempts({}); setSelectedEntries([]); setCorrectionAttempt(null); setRubricTarget(null); setConfirmApprove(false); setApprovalAttempt(null); }, []);
  const collectSources = useCallback((newSources: Array<{ sourceId: string; filename: string | null; sha256: string | null }>) =>
    setAvailableSources((old) => [...new Map([...old, ...newSources].map((item) => [item.sourceId, item])).values()]), []);
  const chooseRegion = (chosen: Region) => {
    const expectedRegion = ++regionEpoch.current;
    stageChosen.current = false;
    setInternalStage("accountant");
    resetPage();
    setRegion(chosen); setCycle(null); setContact(null); setContactChoice(""); setReminderHours(""); setContactAttempt(null); setContactOptions([]); setContactCursor(null);
    setActiveStatementVersion(null); setStatementVersion(1); setPageNumber(1); setAvailableSources([]);
    void run(async () => {
      await Promise.all([loadCycle(chosen, expectedRegion), request<Contact>(query("/api/dp/payroll-contacts", { organizationKey: chosen.organizationKey }), { fallbackError: "Não foi possível carregar o contato." }).then((value) => {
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
      const saved = await request<NonNullable<Contact>>("/api/dp/payroll-contacts", { method: "PUT", json: frozen, fallbackError: "Não foi possível salvar o contato." });
      if (expectedRegion !== regionEpoch.current) return;
      setContactAttempt(null);
      setContact(saved); const reread = await request<Contact>(query("/api/dp/payroll-contacts", { organizationKey: region.organizationKey }), { fallbackError: "Não foi possível reler o contato." });
      if (expectedRegion !== regionEpoch.current) return;
      setContact(reread);
      setNotice("Contato da regional atualizado.");
    });
  };
  const prepare = () => { if (!region) return;
    const expectedRegion = regionEpoch.current;
    void run(async () => {
      const result = await request<{ cycle: Cycle }>("/api/dp/payroll-cycles", { method: "POST", json: { action: "prepare", competence, organizationKey: region.organizationKey, closureVersion: region.closureVersion, operationId: uuid() }, fallbackError: "Não foi possível preparar a folha." });
      if (expectedRegion !== regionEpoch.current) return;
      setCycle(result.cycle); setNotice("Folha preparada. O envio depende de confirmação."); if (!externalContext) await loadRegions();
    });
  };
  const send = () => { if (!cycle) return;
    const expectedRegion = regionEpoch.current;
    void run(async () => {
      await request("/api/dp/payroll-cycles/send", { method: "POST", json: { cycleId: cycle.id, expectedRevision: cycle.revision, operationId: uuid() }, fallbackError: "Não foi possível confirmar o envio. Verifique o estado antes de nova ação." });
      if (expectedRegion !== regionEpoch.current) return;
      setConfirm(null); setNotice("Envio solicitado. Confira o estado atualizado."); if (region) await loadCycle(region);
    });
  };
  const loadPage = () => { if (!cycle) return;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      const source = await Promise.allSettled([
        request<StatementPage>(query("/api/dp/payroll-cycles/statement", { cycleId: cycle.id, version: statementVersion, page: pageNumber }), { fallbackError: "Não foi possível ler a página do extrato." }),
        request<Analysis>(query("/api/dp/payroll-cycles/statement/analysis", { cycleId: cycle.id, version: statementVersion, page: pageNumber }), { fallbackError: "A página ainda não foi analisada." }),
      ]);
      if (expectedPage !== pageEpoch.current) return;
      setPage(source[0].status === "fulfilled" ? source[0].value : null);
      setAnalysis(source[1].status === "fulfilled" ? source[1].value : null);
      setSelectedEntries([]);
      if (source[0].status === "rejected" && source[1].status === "rejected") throw source[0].reason;
    });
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
      if (expectedPage === pageEpoch.current) { setBindingVersions((old) => ({ ...old, [entry.id]: result.version })); setNotice(`Vínculo confirmado para ${selected.username}.`); }
    });
  };
  const review = (entry: Entry) => { if (!cycle || !analysis || !(bindingVersions[entry.id] || entry.binding.status === "current")) return;
    const expectedPage = pageEpoch.current;
    void run(async () => {
      const source = availableSources.find((item) => item.sourceId === manualSource[entry.id]);
      const manual = manualEntries[entry.id] ? { findingIds: entry.findingsWithIds.map((item) => item.id),
        justification: manualJustification[entry.id]?.trim(), accountantConfirmed: true, channel: manualChannel[entry.id] || "email",
        confirmedAt: new Date(manualDate[entry.id]).toISOString(), confirmationReference: manualReference[entry.id]?.trim(),
        ...(source?.sha256 ? { sourceId: source.sourceId, sourceHash: source.sha256 } : {}) } : undefined;
      const frozen = reviewAttempts[entry.id] ?? { action: "review_person", cycleId: cycle.id, version: statementVersion, entryId: entry.id,
        identityBindingVersion: bindingVersions[entry.id] ?? entry.binding.expectedVersion, statementHash: analysis.statementHash,
        acknowledged: true, explanation: reviewReason[entry.id]?.trim(), expectedReviewVersion: entry.review.version,
        ...(manual ? { manualEvidence: manual } : {}), operationId: uuid() };
      setReviewAttempts((old) => ({ ...old, [entry.id]: frozen }));
      await request("/api/dp/payroll-cycles/statement", { method: "POST", json: {
        ...frozen,
      }, fallbackError: "Não foi possível registrar a revisão desta pessoa." });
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
    void run(async () => {
      const frozen = approvalAttempt ?? { action: "approve", cycleId: cycle.id, version: statementVersion,
        statementHash: analysis.statementHash, expectedRevision: cycle.revision, operationId: uuid() };
      setApprovalAttempt(frozen);
      await request("/api/dp/payroll-cycles/statement", { method: "POST", json: frozen,
        fallbackError: "A aprovação não foi concluída. O servidor confere equipe, páginas, rubricas, revisão e fontes." });
      if (expectedRegion !== regionEpoch.current) return;
      setConfirmApprove(false); setApprovalAttempt(null); setNotice("Extrato regional aprovado após conferência do servidor.");
      await refreshSelectedCycle();
    });
  };
  const sendCorrections = () => { if (!cycle || !analysis) return;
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
  const canReadStatement = !!cycle && ["statement_review", "awaiting_statement", "awaiting_receipts", "receipt_review", "financial_handoff", "documents_available"].includes(cycle.status);
  return <section aria-labelledby="payroll-heading" className="rounded-ds-xl border border-ds-border bg-ds-surface p-4 space-y-5 sm:p-6">
    <div><p className="text-xs font-semibold uppercase tracking-wide text-ds-ink-muted">Competência · regional</p><h2 id="payroll-heading" className="text-xl font-bold text-ds-ink">Folha regional</h2>
      <p className="text-sm text-ds-ink-muted">{region ? `${region.name} · ${competenceLabel(competence)}` : "Escolha a competência e a regional para começar."}</p></div>
    {!externalContext && region ? <PayrollMacroStages active={activeStage} onChange={(next) => { stageChosen.current = true; setInternalStage(next); }} canPoint={false} payrollBlocked={region.status !== "closed"} cycleStatus={cycle?.status} /> : null}
    {!externalContext ? <>
    <div className="flex flex-wrap items-end gap-3"><label className="text-sm font-medium">Competência<input type="month" value={competence} onChange={(event) => {
      scopeEpoch.current += 1; regionEpoch.current += 1; resetPage(); setCompetence(event.target.value); setRegions([]); setRegionCursor(null); setLoading(true); setBusy(false); setError(""); setNotice("");
      setRegion(null); setCycle(null); setContact(null); setContactOptions([]); setContactCursor(null); setContactChoice(""); setReminderHours(""); setContactAttempt(null);
      setActiveStatementVersion(null); setStatementVersion(1); setPageNumber(1); setAvailableSources([]);
    }} className="mt-1 block rounded-ds-sm border border-ds-border p-2" /></label>
      <Button type="button" variant="ds-secondary" onClick={() => void loadRegions()} disabled={loading}>Atualizar regionais</Button>
      <Button type="button" variant="ds-secondary" onClick={() => setSortDescending((value) => !value)}>Ordenar {sortDescending ? "A–Z" : "Z–A"}</Button></div>
    {loading ? <p role="status">Carregando regionais…</p> : null}
    <div className="grid gap-5 lg:grid-cols-[minmax(220px,320px)_minmax(0,1fr)]">
      <div className="min-w-0"><h3 className="font-semibold">Regionais da competência</h3>
        {!loading && regions.length === 0 ? <p className="text-sm text-ds-ink-muted">Nenhuma regional acessível nesta página.</p> : null}
        <div className="mt-2 border-t border-ds-divider">{sortedRegions.map((item) => <LiftRow key={item.organizationKey} selected={region?.organizationKey === item.organizationKey} onClick={() => chooseRegion(item)}>
          <strong className="block text-sm">{item.name}</strong><span className="text-xs text-ds-ink-muted">{item.status === "closed" ? `Ponto fechado · versão ${item.closureVersion}` : "Ponto aberto"} · {item.personCount} pessoas</span>
        </LiftRow>)}</div>
        {regionCursor ? <Button type="button" variant="ds-secondary" disabled={loading} onClick={() => void loadRegions(regionCursor, true)}>Carregar mais regionais</Button> : null}
      </div>
      <div className="min-w-0 space-y-6">{!region ? <p className="rounded-ds-md border border-ds-border p-4 text-sm">Selecione uma regional para iniciar.</p> : null}</div>
    </div></> : null}
    {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
    {notice ? <p role="status" className="text-sm text-ds-ok">{notice}</p> : null}
    {region ? <div className="min-w-0 space-y-6">
        {activeStage === "accountant" ? <>
        <div className="rounded-ds-md border border-ds-border p-4 space-y-2"><h3 className="font-semibold">Preparação e envio ao contador</h3>
          <p className="text-sm">{cycle ? labelStatus[cycle.status] ?? cycle.status : busy ? "Consultando ciclo…" : "Folha ainda não preparada"} · {region.personCount} {region.personCount === 1 ? "pessoa" : "pessoas"} no fechamento</p>
          {stale ? <p role="alert" className="text-sm text-ds-danger">O fechamento mudou. Este ciclo está desatualizado; confira a versão antes de prosseguir.</p> : null}
          {region.status !== "closed" ? <p className="text-sm text-ds-ink-muted">A folha só pode ser preparada após o fechamento do ponto.</p> : null}
          {!cycle && !busy && region.status === "closed" && grants?.sendToAccountant ? <Button type="button" disabled={busy} onClick={prepare}>Preparar folha da regional</Button> : null}
          {cycle?.status === "prepared" && grants?.sendToAccountant && !stale ? (confirm === "send" ? <InlineConfirm message={`Enviar o PDF geral da equipe para ${contact?.recipient?.companyName ?? "o contador"} (${contact?.recipient?.email ?? "sem e-mail confirmado"})?`} confirmLabel="Enviar ao contador" onConfirm={send} onCancel={() => setConfirm(null)} loading={busy} /> : <Button type="button" disabled={busy || !contact?.recipient} onClick={() => setConfirm("send")}>Revisar envio ao contador</Button>) : null}
          {cycle?.status === "prepared" && !contact ? <p className="text-sm text-ds-ink-muted">Selecione o contato do contador antes do envio.</p> : null}
          {["send_uncertain", "correction_uncertain", "preparing_send", "preparing_correction"].includes(cycle?.status ?? "") ? <p role="alert" className="text-sm text-ds-danger">Resultado do envio ainda não confirmado. Solicite reconciliação antes de tentar novamente.</p> : null}
        </div>
        <div className="rounded-ds-md border border-ds-border p-4 space-y-3"><h3 className="font-semibold">Contato do contador</h3>
          <p className="text-sm">{contact?.recipient ? `${contact.recipient.companyName} · ${contact.recipient.department} · ${contact.recipient.email}` : contact ? "Contato indisponível; confira o cadastro." : "Nenhum contato selecionado"}</p>
          {grants?.manageContacts ? <><Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadContacts()}>Escolher contato cadastrado</Button>
            {contactOptions.length ? <label className="block text-sm">Contato<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={contactChoice} onChange={(event) => { setContactChoice(event.target.value); setContactAttempt(null); }}><option value="">Selecione</option>{contactOptions.map((option) => <option key={option.id} value={option.id}>{option.companyName} · {option.department} · {option.email}</option>)}</select></label> : null}
            {contactCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadContacts(contactCursor, true)}>Carregar mais contatos</Button> : null}
            <label className="block text-sm">Prazo para aviso interno ao DP (horas)<input type="number" min="1" max="720" step="1" placeholder="Sem prazo configurado" className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={reminderHours} onChange={(event) => { setReminderHours(event.target.value); setContactAttempt(null); }} /></label>
            <p className="text-xs text-ds-ink-muted">Em branco: sem aviso. A mudança não reprogride pedidos já abertos; um novo pedido humano é necessário. Nenhum e-mail automático será enviado ao contador.</p>
            {contactChoice ? <Button type="button" disabled={busy || reminderHours !== "" && (!Number.isInteger(Number(reminderHours)) || Number(reminderHours) < 1 || Number(reminderHours) > 720)} onClick={saveContact}>Salvar contato e prazo</Button> : null}</> : null}</div>
        </> : null}
        {activeStage === "statement" && canReadStatement ? <div className="rounded-ds-md border border-ds-border p-4 space-y-4"><h3 className="font-semibold">Extrato e versões</h3>
          <p className="text-sm text-ds-ink-muted">Confira todas as páginas da versão recebida. A versão anterior permanece disponível para comparação.</p>
          {cycle ? <PayrollStatementSources key={cycle.id} cycleId={cycle.id} revision={cycle.revision} canCompose={!!grants?.approveStatement && !stale} request={request}
            onVersion={selectStatementVersion} onActiveVersion={setActiveStatementVersion} onSources={collectSources} onChange={refreshSelectedCycle} /> : null}
          <div className="flex flex-wrap items-end gap-3"><span className="text-sm">Versão selecionada: {statementVersion}{activeStatementVersion === statementVersion ? " (atual)" : " (histórica)"}</span>
            <label className="text-sm">Página<input className="mt-1 block w-20 rounded-ds-sm border border-ds-border p-2" type="number" min="1" max={page?.pageCount} value={pageNumber} onChange={(event) => { setPageNumber(Math.max(1, Number(event.target.value) || 1)); resetPage(); }} /></label>
            <Button type="button" variant="ds-secondary" disabled={busy} onClick={loadPage}>Abrir página</Button></div>
          {page ? <><p className="text-sm">Página {page.page.pageNumber} de {page.pageCount}</p>
            <details><summary className="cursor-pointer text-sm font-semibold">Texto de origem da página</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-ds-sm bg-ds-input p-3 text-xs">{page.page.text}</pre></details>
            {!analysis && cycle?.status === "statement_review" && statementVersion === activeStatementVersion ? <Button type="button" disabled={busy} onClick={analyze}>Analisar esta página</Button> : null}
            {pageNumber > 1 ? <Button type="button" variant="ds-secondary" onClick={() => { setPageNumber(pageNumber - 1); setPage(null); setAnalysis(null); }}>Página anterior</Button> : null}
            {pageNumber < page.pageCount ? <Button type="button" variant="ds-secondary" onClick={() => { setPageNumber(pageNumber + 1); setPage(null); setAnalysis(null); }}>Próxima página</Button> : null}</> : null}
          {analysis ? <><p className="text-sm">{analysis.entries.length} pessoa(s) nesta página · comparação com a versão anterior por rubrica impressa.</p>
            {analysis.versionStatus !== "awaiting_review" || statementVersion !== activeStatementVersion ? <p role="status" className="text-sm">Versão histórica: consulte a análise e os achados; ações de vínculo, revisão e ajuste ficam na versão vigente.</p> : null}
            {!analysis.entries.length ? <p role="alert" className="text-sm text-ds-danger">Nenhuma pessoa identificada nesta página; é necessária triagem.</p> : null}
            {analysis.entries.map((entry) => <details key={entry.id} className="rounded-ds-md border border-ds-border p-3"><summary className="cursor-pointer font-semibold">{entry.printed.printedName || "Nome ilegível"} · matrícula contábil {entry.printed.registration || "ilegível"}</summary>
              <div className="mt-3 space-y-3 text-sm"><p>CNPJ impresso: {entry.printed.employerCnpj || "ilegível"}. Confira com o histórico da competência antes do vínculo.</p>
                {entry.printed.continuesOnNextPage || entry.printed.ambiguous ? <p role="alert" className="text-ds-danger">Identidade ambígua ou continuação de página: revisão completa bloqueada.</p> : null}
                <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr><th className="p-2">Código</th><th className="p-2">Rubrica</th><th className="p-2">Tipo</th><th className="p-2">Referência</th><th className="p-2 text-right">Valor</th><th className="p-2">Conferência</th></tr></thead><tbody>{entry.printed.lines.map((line, index) => <tr key={index} className="border-t border-ds-divider"><td className="p-2">{line.code || "—"}</td><td className="p-2">{line.description}</td><td className="p-2">{line.side === "earning" ? "Provento" : line.side === "deduction" ? "Desconto" : "Indefinido"}</td><td className="p-2">{line.reference || "—"}</td><td className="p-2 text-right">{money(line.amountCents)}</td><td className="p-2">{line.code && entry.printed.employerCnpj && line.side !== "unknown" ? <Button type="button" size="xs" variant="ds-secondary" onClick={() => setRubricTarget({ entryId: entry.id, lineIndex: index, code: line.code!, description: line.description, side: line.side, employerCnpj: entry.printed.employerCnpj! })}>Rubrica</Button> : "Pendente"}</td></tr>)}</tbody></table></div>
                <p>Totais: {entry.printed.totals.map((item) => `${item.label} ${money(item.amountCents)}`).join(" · ") || "ausentes"}</p>
                <p>Bases: {entry.printed.bases.map((item) => `${item.label} ${money(item.amountCents)}`).join(" · ") || "ausentes"}</p>
                <div><strong>Achados</strong><ul className="list-disc pl-5">{entry.analysis.findings.map((item, index) => <li key={index}>{issueLabel[item.issue] ?? item.issue}{item.code ? ` · ${item.code}` : ""}{item.description ? ` · ${item.description}` : ""}</li>)}</ul></div>
                <p>Comparação: {entry.comparison.resolved.length} resolvido(s), {entry.comparison.continued.length} persistente(s), {entry.comparison.fresh.length} novo(s).</p>
                {grants?.bindIdentity && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion ? <div className="space-y-2 rounded-ds-sm bg-ds-input p-3"><strong>Confirmar titular da equipe fechada</strong>
                  {!candidates.length ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadCandidates()}>Carregar equipe congelada</Button> : null}
                  {candidates.length ? <label className="block">Titular<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={candidateChoice[entry.id] ?? entry.binding.uid ?? ""} onChange={(event) => setCandidateChoice((old) => ({ ...old, [entry.id]: event.target.value }))}><option value="">Selecione após conferir a prova</option>{candidates.map((person) => <option key={person.id} value={person.id}>{person.username} · {person.jobRoleName || "função não informada"} · {person.cpfLastFour ? `CPF final ${person.cpfLastFour}` : "CPF não disponível"}</option>)}</select></label> : null}
                  {candidates.some((person) => person.username === candidates.find((candidate) => candidate.id === (candidateChoice[entry.id] ?? entry.binding.uid))?.username && person.id !== (candidateChoice[entry.id] ?? entry.binding.uid)) ? <p className="text-ds-danger">Há homônimos. Confira função e os quatro últimos dígitos do CPF na fonte autorizada antes de confirmar.</p> : null}
                  {candidateCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadCandidates(candidateCursor, true)}>Carregar mais pessoas</Button> : null}
                  <label className="block">Motivo e evidência do vínculo<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={bindingReason[entry.id] ?? ""} onChange={(event) => setBindingReason((old) => ({ ...old, [entry.id]: event.target.value }))} /></label>
                  <Button type="button" disabled={busy || !candidateChoice[entry.id] || !bindingReason[entry.id]?.trim() || !entry.printed.employerCnpj || !entry.printed.registration || entry.printed.ambiguous} onClick={() => bind(entry)}>Confirmar vínculo</Button>
                  {bindingVersions[entry.id] || entry.binding.status === "current" ? <p role="status">Vínculo vigente nesta versão. O histórico é revalidado ao revisar.</p> : entry.binding.status === "stale" ? <p role="alert" className="text-ds-danger">Vínculo de outra versão: reconfirme com prova da página atual.</p> : null}</div> : null}
                {grants?.approveStatement && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion ? <div className="space-y-2 rounded-ds-sm bg-ds-input p-3"><strong>Revisão humana</strong>
                  <p>Situação: {entry.review.status === "confirmed" ? "Confirmada" : entry.review.status === "needs_rule" ? "Aguardando evidência de regra/fonte" : "Ainda não revisada"}. A conferência automática cobre a integridade documental; cálculo tributário e regra monetária exigem confirmação humana.</p>
                  {entry.review.status !== "confirmed" ? <><label className="block">Conclusão e motivo<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={reviewReason[entry.id] ?? ""} onChange={(event) => { setReviewReason((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                  {entry.findingsWithIds?.length > 0 && entry.findingsWithIds.every((finding) => finding.issue === "line_requires_source_rule") ? <label className="flex items-center gap-2"><input type="checkbox" checked={!!manualEntries[entry.id]} onChange={(event) => { setManualEntries((old) => ({ ...old, [entry.id]: event.target.checked })); clearReviewAttempt(entry.id); }} /> Registrar conferência humana da falta de regra/fonte com o contador</label>
                    : entry.findingsWithIds?.length > 0 ? <p className="text-ds-danger">Achados de identidade, legibilidade ou aritmética exigem correção do extrato; não admitem aceite manual.</p> : null}
                  {manualEntries[entry.id] ? <div className="space-y-2 border-l-2 border-ds-accent pl-3">
                    <p>Esta declaração cobre todos os {entry.findingsWithIds.length} achados atuais desta pessoa. O servidor revalida cada um.</p>
                    <label className="block">Justificativa da conferência<textarea className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualJustification[entry.id] ?? ""} onChange={(event) => { setManualJustification((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                    <label className="block">Canal<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualChannel[entry.id] ?? "email"} onChange={(event) => { setManualChannel((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }}><option value="email">E-mail</option><option value="phone">Telefone</option><option value="meeting">Reunião</option><option value="other">Outro</option></select></label>
                    <label className="block">Data e hora da confirmação<input type="datetime-local" className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualDate[entry.id] ?? ""} onChange={(event) => { setManualDate((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                    <label className="block">Referência da confirmação<input className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualReference[entry.id] ?? ""} onChange={(event) => { setManualReference((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }} /></label>
                    <label className="block">Original consultado (opcional)<select className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={manualSource[entry.id] ?? ""} onChange={(event) => { setManualSource((old) => ({ ...old, [entry.id]: event.target.value })); clearReviewAttempt(entry.id); }}><option value="">Sem original específico</option>{availableSources.filter((source) => source.sha256).map((source) => <option key={source.sourceId} value={source.sourceId}>{source.filename || "Original recebido"}</option>)}</select></label>
                  </div> : null}
                  <Button type="button" disabled={busy || !(bindingVersions[entry.id] || entry.binding.status === "current") || !reviewReason[entry.id]?.trim() || entry.printed.continuesOnNextPage || entry.review.status === "needs_rule" && !manualEntries[entry.id]
                    || !!manualEntries[entry.id] && (manualJustification[entry.id]?.trim().length ?? 0) < 20 || !!manualEntries[entry.id] && (manualReference[entry.id]?.trim().length ?? 0) < 8 || !!manualEntries[entry.id] && !manualDate[entry.id]} onClick={() => review(entry)}>{entry.review.status === "needs_rule" ? "Concluir revisão com evidência" : "Registrar revisão"}</Button></> : null}</div> : null}
                {grants?.sendCorrections && cycle?.status === "statement_review" && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion ? <label className="flex items-center gap-2"><input type="checkbox" checked={selectedEntries.includes(entry.id)} onChange={(event) => { setCorrectionAttempt(null); setSelectedEntries((old) => event.target.checked ? [...old, entry.id] : old.filter((id) => id !== entry.id)); }} /> Incluir no pedido de ajustes</label> : null}
              </div></details>)}
            {grants?.approveStatement && cycle?.status === "statement_review" && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion ? <div className="space-y-2 rounded-ds-sm border border-ds-border p-3 text-sm"><p>Antes de aprovar, revise todas as páginas e pessoas, confirme as rubricas com o contador e documente os achados elegíveis. O servidor impede aprovação incompleta.</p>
              {confirmApprove ? <InlineConfirm message="Aprovar o extrato regional após conferir todas as pessoas, páginas, rubricas e fontes?" confirmLabel="Aprovar extrato" onConfirm={approve} onCancel={() => setConfirmApprove(false)} loading={busy} />
                : <Button type="button" disabled={busy} onClick={() => setConfirmApprove(true)}>Revisar aprovação regional</Button>}</div> : null}
            {grants?.sendCorrections && cycle?.status === "statement_review" && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion ? <div className="space-y-2"><h4 className="font-semibold">Pedir ajustes ao contador</h4><p className="text-sm">Selecione até 20 pessoas desta página e revise a mensagem antes do envio.</p>
              <label className="block text-sm">Mensagem<textarea className="mt-1 min-h-28 w-full rounded-ds-sm border border-ds-border p-2" value={correctionText} onChange={(event) => { setCorrectionText(event.target.value); setCorrectionAttempt(null); }} /></label>
              <Button type="button" disabled={busy || selectedEntries.length < 1 || selectedEntries.length > 20 || correctionText.trim().length < 20} onClick={() => setConfirm("correction")}>Revisar pedido de ajustes</Button></div> : null}
          </> : null}</div> : null}
        {activeStage === "statement" && !canReadStatement ? <p className="rounded-ds-card border border-ds-border p-4 text-sm">O extrato fica disponível após o envio ao contador e o recebimento da resposta. Confira a etapa Contador.</p> : null}
        {(["receipts", "payment", "documents"] as const).includes(activeStage as "receipts" | "payment" | "documents") ? cycle && cycle.status !== "prepared"
          ? <PayrollReceiptsFinance key={`${cycle.id}/${activeStage}`} view={activeStage as "receipts" | "payment" | "documents"} cycleId={cycle.id} cycleRevision={cycle.revision} competence={competence} regionName={region.name} grants={grants} request={request} getToken={() => firebaseUser?.getIdToken() ?? Promise.resolve(null)} />
          : <p className="rounded-ds-card border border-ds-border p-4 text-sm">Esta etapa aguarda o envio ao contador. Confira a etapa Contador.</p> : null}
        {activeStage === "conversations" ? cycle
          ? <PayrollConversationQueue key={cycle.id} competence={competence} cycleId={cycle.id} />
          : <p className="rounded-ds-card border border-ds-border p-4 text-sm">As conversas desta regional ficam disponíveis após a preparação da folha e a liberação individual dos contracheques.</p> : null}
      </div> : null}
    <SidePanel open={confirm === "correction"} onOpenChange={(open) => { if (!open) setConfirm(null); }} kicker="Folha regional" title="Revisar pedido de ajustes" subtitle="A mensagem será enviada na conversa do contador somente após confirmação.">
      <p className="text-sm">{region?.name} · versão {statementVersion} · {selectedEntries.length} pessoa(s)</p>
      <div className="whitespace-pre-wrap rounded-ds-sm bg-ds-surface p-3 text-sm">{correctionText}</div>
      <InlineConfirm message="Enviar este pedido de ajustes ao contador?" confirmLabel="Enviar pedido" onConfirm={sendCorrections} onCancel={() => setConfirm(null)} loading={busy} />
    </SidePanel>
    {cycle && analysis ? <PayrollRubricPanel open={!!rubricTarget} onClose={() => setRubricTarget(null)} target={rubricTarget} cycleId={cycle.id}
      version={statementVersion} statementHash={analysis.statementHash} canConfirm={!!grants?.confirmRubrics && analysis.versionStatus === "awaiting_review" && statementVersion === activeStatementVersion}
      request={request} onConfirmed={() => setNotice("Rubrica confirmada; a aprovação regional ainda verifica todo o conjunto.")} /> : null}
  </section>;
}
