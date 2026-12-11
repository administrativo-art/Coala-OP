"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { LiftRow } from "@/components/patterns/lift-row";
import { SidePanel } from "@/components/patterns/side-panel";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { PayrollReleasePanel } from "./payroll-release-panel";
import { StatusPill } from "@/components/ui/status-pill";
import { PayrollAmount, PayrollCard, PayrollDisclosure, PayrollPersonRow } from "./payroll-cards";
import { PayrollPrintedValues } from "./payroll-printed-values";
import type { PermissionSet } from "@/types";

import { PayrollPortalConversation } from "@/features/service-portal/payroll-portal-conversation";
import type { RhPayrollRequest as Request } from "@/features/service-portal/payroll-portal-client";
type Grants = NonNullable<PermissionSet["dp"]["payroll"]>;
type ReceiptVersion = { channel?: "portal" | "email"; versionId: string; version: number; current: boolean; status: string; pageCount: number | null; receiptHash: string | null; receivedAt: string | null };
type ReceiptPerson = { uid: string; employeeId: string; displayName: string; status: string; current: boolean; version: number; netCents: number | null; receiptHash: string; financialStatus: string | null; previousPaymentExists: boolean };
type ReceiptPageItem = { pageId: string; page: number; version: number; current: boolean; receiptHash: string; pageTextHash: string; analysisHash: string | null;
  status: string; ownerStatus: string | null; displayName: string | null; uid: string | null; employeeId: string | null; differences: string[] };
type List<T> = { items: T[]; nextCursor: string | null; latestVersionId: string | null };
type Printed = { printedName: string | null; registration: string | null; employerCnpj: string | null;
  printedCompetence: string | null;
  lines: Array<{ code: string | null; description: string; reference: string | null; side: string; amountCents: number | null }>;
  totals: Array<{ label: string; amountCents: number | null }>; bases: Array<{ label: string; amountCents: number | null }>; warnings: string[] };
type Analysis = { page: number; version: number; receiptHash: string; pageTextHash: string; analysisHash: string;
  visualHash: string; suggestion: { people: Printed[]; warnings: string[] }; status: string; uid: string | null; employeeId: string | null };
type SourcePage = { receiptHash: string; pageCount: number; page: { pageNumber: number; text: string; textHash: string } };
type CorrectionPreview = { version: number; receiptHash: string; accountant: string; expectedRevision: number;
  items: Array<{ pageId: string; page: number; status: string; differences: string[] }> };
type FinancePreview = { status: string; uid: string; employeeId: string; receiptVersionId: string; receiptHash: string; approvedStatementHash: string; netCents: number;
  provision: { id: string; description: string; dueDate: string | null; resultCenter: string; accountPlanName: string | null; employerCnpj: string };
  suggestedScheduledFor: string | null; dateSource: string | null; expectedCycleRevision: number;
  pendingHandoff: { status: string; operationId: string; expectedCycleRevision: number; scheduledFor: string; initiatedBy: string } | null };
type PaymentStatus = { uid: string; displayName: string; receiptStatus: string; paymentStatus: string; amount?: number; scheduledFor?: string | null };
const moneyCents = (cents: number | null) => cents === null ? "Valor indisponível" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const moneyValue = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const dateBR = (value: string | null | undefined) => value ? value.slice(0, 10).split("-").reverse().join("/") : "—";
const cnpjBR = (value: string) => /^\d{14}$/.test(value) ? value.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : value;
const differences: Record<string, string> = { identity_or_page_incomplete: "Identificação ou página incompleta", accountant_identity: "Identidade contábil divergente",
  lines: "Rubricas, referências ou valores divergentes", bases: "Bases divergentes", totals: "Totais divergentes", schema: "Conteúdo ilegível" };
const receiptStatus: Record<string, string> = { matched: "Comparação sem divergências", approved: "Recibo conferido", divergent: "Divergente", unbound: "Sem vínculo",
  segregation_required: "Página mista ou incompleta", needs_financial_treatment: "Exige tratamento financeiro", isolating: "Isolamento em andamento" };
const paymentStatus: Record<string, string> = { not_ordered: "Ainda sem ordem", awaiting_financial_authorization: "Aguardando autorização financeira",
  scheduled: "Agendado no banco", paid: "Pago", source_inconsistent: "Fonte inconsistente", submitted: "Enviado ao banco", authorized: "Autorizado" };
function todayBelem() {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Belem", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (kind: string) => parts.find((part) => part.type === kind)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function civilFutureDate(value: string) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value) || value < todayBelem()) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
const listUrl = (cycleId: string, view: "versions" | "people" | "pages", version?: number, cursor?: string) => {
  const params = new URLSearchParams({ cycleId, view, limit: "25" });
  if (version) params.set("version", String(version)); if (cursor) params.set("cursor", cursor);
  return `/api/dp/payroll-cycles/receipts?${params}`;
};

type View = "receipts" | "finance" | "payment" | "documents";
const VIEW_COPY: Record<View, { region: string; heading: string; peopleTitle: string; description: string }> = {
  receipts: { region: "Recibos da folha", heading: "Recibos", peopleTitle: "Pessoas", description: "Cada página é comparada ao extrato aprovado. Uma pessoa correta pode avançar enquanto outras aguardam ajuste." },
  finance: { region: "Encaminhamento financeiro", heading: "Financeiro", peopleTitle: "Ordens para o Financeiro", description: "Encaminhe uma pessoa por vez, com recibo conferido. Esta tela não autoriza nem faz pagamento no banco." },
  payment: { region: "Pagamento da folha", heading: "Pagamento", peopleTitle: "", description: "Consulte as ordens sob demanda. Esta tela não autoriza pagamento no banco." },
  documents: { region: "Documentos e assinatura", heading: "Documentos e assinatura", peopleTitle: "Entrega e assinatura", description: "Disponibilize a prévia individual depois da conferência; assinatura e recusa são escolhas da pessoa." },
};
/** Marcos derivados apenas da situação devolvida, sem horários. */
const MILESTONES: Array<{ label: string; reached: string[] }> = [
  { label: "Ordem enviada", reached: ["awaiting_financial_authorization", "submitted", "authorized", "scheduled", "paid"] },
  { label: "Agendado", reached: ["scheduled", "paid"] },
  { label: "Pago", reached: ["paid"] },
];

export function PayrollPaymentMilestones({ status }: { status: string }) {
  if (status === "source_inconsistent") return <p role="alert" className="rounded-ds-btn bg-ds-danger-bg px-3 py-2 text-ds-danger">A fonte da ordem está inconsistente. Peça a conferência do Financeiro antes de qualquer nova ação.</p>;
  return <ol aria-label="Marcos do pagamento" className="grid grid-cols-3 gap-2">{MILESTONES.map((step) => { const done = step.reached.includes(status);
    return <li key={step.label} className={`border-t-4 pt-1 text-xs font-bold ${done ? "border-ds-ok text-ds-ink" : "border-ds-border text-ds-ink-muted"}`}>
      {step.label}<span className="block font-semibold">{done ? "Confirmado" : "Ainda não"}</span></li>; })}</ol>;
}

export function PayrollReceiptsFinance({ cycleId, cycleRevision, competence, regionName, grants, request, getToken, view = "receipts", portalMemberId, portalReadOnlyFallback }: { cycleId: string; cycleRevision: number; competence: string; regionName: string; grants: Grants; request: Request; getToken: () => Promise<string | null>; view?: View; portalMemberId?: string; portalReadOnlyFallback?: boolean }) {
  const [versions, setVersions] = useState<ReceiptVersion[]>([]);
  const [peopleLoaded, setPeopleLoaded] = useState(false);
  const [peopleDescending, setPeopleDescending] = useState(false);
  const [releases, setReleases] = useState<Record<string, string>>({});
  const [people, setPeople] = useState<ReceiptPerson[]>([]);
  const [pages, setPages] = useState<ReceiptPageItem[]>([]);
  const [versionCursor, setVersionCursor] = useState<string | null>(null);
  const [peopleCursor, setPeopleCursor] = useState<string | null>(null);
  const [pageCursor, setPageCursor] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [pageToOpen, setPageToOpen] = useState(1);
  const [selectedPage, setSelectedPage] = useState<ReceiptPageItem | null>(null);
  const [sourcePage, setSourcePage] = useState<SourcePage | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [visual, setVisual] = useState<{ url: string; hash: string; sourceHash: string } | null>(null);
  const [zoom, setZoom] = useState(false);
  const [attested, setAttested] = useState(false);
  const [attestedValues, setAttestedValues] = useState(false);
  const [reviewConfirm, setReviewConfirm] = useState(false);
  const [reviewAttempt, setReviewAttempt] = useState<Record<string, unknown> | null>(null);
  const [selectedCorrectionPages, setSelectedCorrectionPages] = useState<string[]>([]);
  const [correctionPreview, setCorrectionPreview] = useState<CorrectionPreview | null>(null);
  const [correctionText, setCorrectionText] = useState("");
  const [correctionAttempt, setCorrectionAttempt] = useState<Record<string, unknown> | null>(null);
  const [correctionUncertain, setCorrectionUncertain] = useState(false);
  const [financeStatuses, setFinanceStatuses] = useState<PaymentStatus[]>([]);
  const [financeCursor, setFinanceCursor] = useState<string | null>(null);
  const [financePreview, setFinancePreview] = useState<FinancePreview | null>(null);
  const [scheduledFor, setScheduledFor] = useState("");
  const [dateConfirmed, setDateConfirmed] = useState(false);
  const [handoffConfirm, setHandoffConfirm] = useState(false);
  const [handoffAttempt, setHandoffAttempt] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedVersionRef = useRef<number | null>(null);
  const pageEpoch = useRef(0);
  const previewEpoch = useRef(0);
  const visualUrl = useRef<string | null>(null);
  const clearVisual = () => { if (visualUrl.current) URL.revokeObjectURL(visualUrl.current); visualUrl.current = null; setVisual(null); setZoom(false); };
  useEffect(() => () => { if (visualUrl.current) URL.revokeObjectURL(visualUrl.current); }, []);
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); setNotice("");
    try { await fn(); } catch (cause) { setError(errorMessageOf(cause, "Não foi possível concluir a operação.")); } finally { setBusy(false); } };
  const loadList = useCallback(async <T,>(view: "versions" | "people" | "pages", version?: number, cursor?: string, append = false) => {
    const result = await request<List<T>>(listUrl(cycleId, view, version, cursor), { fallbackError: "Não foi possível carregar os recibos." });
    if (view === "pages" && version !== selectedVersionRef.current) return result;
    if (view === "versions") { setVersions((old) => append ? [...old, ...result.items as ReceiptVersion[]] : result.items as ReceiptVersion[]); setVersionCursor(result.nextCursor); }
    if (view === "people") { setPeople((old) => append ? [...old, ...result.items as ReceiptPerson[]] : result.items as ReceiptPerson[]); setPeopleCursor(result.nextCursor); setPeopleLoaded(true); }
    if (view === "pages") { setPages((old) => append ? [...old, ...result.items as ReceiptPageItem[]] : result.items as ReceiptPageItem[]); setPageCursor(result.nextCursor); }
    return result;
  }, [cycleId, request]);
  useEffect(() => { if (view === "payment") return; let active = true; selectedVersionRef.current = null; setSelectedVersion(null); setVersions([]); setPeople([]); setPages([]); setPeopleLoaded(false);
    Promise.all([...(view === "receipts" ? [loadList<ReceiptVersion>("versions")] : []), loadList<ReceiptPerson>("people")])
      .then(([result]) => { if (active && view === "receipts") { const next = (result.items as ReceiptVersion[]).find((item) => item.current)?.version ?? null; selectedVersionRef.current = next; setSelectedVersion(next); } })
      .catch((cause) => { if (active) setError(errorMessageOf(cause, "Não foi possível carregar os recibos.")); });
    return () => { active = false; }; }, [loadList, cycleRevision, view]);
  useEffect(() => { if (view !== "receipts" || !selectedVersion) return; let active = true; pageEpoch.current += 1; previewEpoch.current += 1;
    setPages([]); setSelectedPage(null); setSourcePage(null); setAnalysis(null); clearVisual(); setAttested(false); setAttestedValues(false); setSelectedCorrectionPages([]);
    loadList<ReceiptPageItem>("pages", selectedVersion).catch((cause) => { if (active) setError(errorMessageOf(cause, "Não foi possível carregar as páginas.")); });
    return () => { active = false; }; }, [selectedVersion, loadList, view]);
  const currentVersion = versions.find((item) => item.version === selectedVersion);
  const current = !!currentVersion?.current;
  const canEmailCorrection = !!grants?.sendCorrections && current && currentVersion?.channel !== "portal";
  const portalConversation = !!grants?.view && (currentVersion?.channel === "portal" || portalMemberId || portalReadOnlyFallback);
  const displayName = (uid: string | null) => uid ? people.find((person) => person.uid === uid)?.displayName ?? "Pessoa da equipe" : "Titular não identificado";
  const openPage = (item: ReceiptPageItem) => { const expectedPage = ++pageEpoch.current;
    setSelectedPage(item); setSourcePage(null); setAnalysis(null); clearVisual(); setAttested(false); setAttestedValues(false); setReviewConfirm(false); setReviewAttempt(null);
    void run(async () => {
      const params = new URLSearchParams({ cycleId, version: String(item.version), page: String(item.page) });
      const [source, review, image] = await Promise.allSettled([
        request<SourcePage>(`/api/dp/payroll-cycles/receipts?${new URLSearchParams({ ...Object.fromEntries(params), view: "page" })}`, { fallbackError: "Não foi possível ler a página original." }),
        request<Analysis | null>(`/api/dp/payroll-cycles/receipts?${new URLSearchParams({ ...Object.fromEntries(params), view: "analysis" })}`, { fallbackError: "Não foi possível ler a análise." }),
        (async () => { const token = await getToken(); if (!token) throw new Error("Sessão indisponível.");
          const response = await fetch(`/api/dp/payroll-cycles/receipts?${new URLSearchParams({ ...Object.fromEntries(params), view: "visual" })}`,
            { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
          if (!response.ok) throw new Error("Não foi possível abrir a imagem completa do recibo.");
          const hash = response.headers.get("X-Receipt-Visual-Hash"), sourceHash = response.headers.get("X-Receipt-Source-Hash");
          if (!hash || !sourceHash || sourceHash !== item.receiptHash) throw new Error("Imagem e recibo não correspondem. Atualize a página.");
          return { blob: await response.blob(), hash, sourceHash }; })(),
      ]);
      if (source.status === "rejected") throw source.reason;
      if (expectedPage !== pageEpoch.current) return;
      setSourcePage(source.value); setAnalysis(review.status === "fulfilled" ? review.value : null);
      if (image.status === "fulfilled") { const url = URL.createObjectURL(image.value.blob); visualUrl.current = url; setVisual({ url, hash: image.value.hash, sourceHash: image.value.sourceHash }); }
      else throw image.reason;
    }); };
  const analyze = () => { if (!selectedPage) return; const expectedPage = pageEpoch.current; void run(async () => {
    await request("/api/dp/payroll-cycles/receipts", { method: "POST", json: { action: "analyze", cycleId, version: selectedPage.version, page: selectedPage.page }, fallbackError: "Não foi possível analisar o recibo." });
    const params = new URLSearchParams({ cycleId, view: "analysis", version: String(selectedPage.version), page: String(selectedPage.page) });
    const result = await request<Analysis>(`/api/dp/payroll-cycles/receipts?${params}`, { fallbackError: "Não foi possível reler a análise." });
    if (expectedPage !== pageEpoch.current) return;
    setAnalysis(result);
    await loadList<ReceiptPageItem>("pages", selectedPage.version); await loadList<ReceiptPerson>("people");
    setSelectedPage(null); setNotice("Página analisada. Abra a linha para revisar o resultado canônico.");
  }); };
  const review = () => { if (!canReview || !selectedPage || !analysis || !sourcePage || !analysis.uid || !analysis.employeeId) return; const expectedPage = pageEpoch.current; void run(async () => {
    const frozen = reviewAttempt ?? { action: "review", cycleId, version: selectedPage.version, page: selectedPage.page,
      receiptHash: analysis.receiptHash, pageTextHash: sourcePage.page.textHash, visualHash: visual!.hash, analysisHash: analysis.analysisHash,
      uid: analysis.uid, employeeId: analysis.employeeId, attestedSinglePersonPage: true, attestedPrintedValues: true,
      attestedPrintedCompetence: analysis.suggestion.people[0].printedCompetence, operationId: crypto.randomUUID() };
    setReviewAttempt(frozen);
    await request("/api/dp/payroll-cycles/receipts", { method: "POST", json: frozen, fallbackError: "Não foi possível conferir o recibo." });
    if (expectedPage !== pageEpoch.current) return;
    setReviewAttempt(null); setReviewConfirm(false); setNotice("Recibo individual conferido. Outros recibos seguem independentes.");
    await loadList<ReceiptPageItem>("pages", selectedPage.version); await loadList<ReceiptPerson>("people");
  }); };
  const previewCorrection = () => { if (!canEmailCorrection) return; const hash = currentVersion?.receiptHash; if (!selectedVersion || !hash || !selectedCorrectionPages.length) return; const expectedPreview = ++previewEpoch.current; void run(async () => {
    const params = new URLSearchParams({ cycleId, version: String(selectedVersion), receiptHash: hash,
      pageIds: selectedCorrectionPages.join(",") });
    const result = await request<CorrectionPreview>(`/api/dp/payroll-cycles/receipts/corrections?${params}`, { fallbackError: "Não foi possível preparar o pedido de correção." });
    if (expectedPreview === previewEpoch.current) setCorrectionPreview(result);
  }); };
  const sendCorrection = () => { if (!canEmailCorrection || !correctionPreview) return; void run(async () => {
    const frozen = correctionAttempt ?? { cycleId, version: correctionPreview.version, receiptHash: correctionPreview.receiptHash,
      pageIds: correctionPreview.items.map((item) => item.pageId), expectedRevision: correctionPreview.expectedRevision,
      message: correctionText.trim(), confirmed: true, operationId: crypto.randomUUID() };
    setCorrectionAttempt(frozen);
    try { await request("/api/dp/payroll-cycles/receipts/corrections", { method: "POST", json: frozen,
      fallbackError: "Envio sem confirmação. Reconcilie antes de repetir." });
      setCorrectionAttempt(null); setCorrectionPreview(null); setNotice("Pedido de correção de recibos enviado na mesma conversa."); }
    catch (cause) { setCorrectionUncertain(true); throw cause; }
  }); };
  const loadFinanceStatus = (cursor?: string, append = false) => { void run(async () => {
    const params = new URLSearchParams({ cycleId, view: "status", limit: "25" }); if (cursor) params.set("cursor", cursor);
    const result = await request<{ people: PaymentStatus[]; nextCursor: string | null }>(`/api/dp/payroll-cycles/finance?${params}`, { fallbackError: "Não foi possível consultar as ordens." });
    setFinanceStatuses((old) => append ? [...old, ...result.people] : result.people); setFinanceCursor(result.nextCursor);
  }); };
  const openFinance = (uid: string) => { setFinancePreview(null); setHandoffAttempt(null); setDateConfirmed(false); setHandoffConfirm(false);
    void run(async () => { const params = new URLSearchParams({ cycleId, view: "preview", uid });
      const result = await request<FinancePreview>(`/api/dp/payroll-cycles/finance?${params}`, { fallbackError: "Não foi possível preparar o encaminhamento." });
      setFinancePreview(result); setScheduledFor(result.pendingHandoff?.scheduledFor ?? result.suggestedScheduledFor ?? "");
    }); };
  const handoff = () => { if (!financePreview) return; void run(async () => {
    const frozen = handoffAttempt ?? { cycleId, uid: financePreview.uid, employeeId: financePreview.employeeId,
      receiptVersionId: financePreview.receiptVersionId, receiptHash: financePreview.receiptHash,
      approvedStatementHash: financePreview.approvedStatementHash, provisionId: financePreview.provision.id,
      scheduledFor: financePreview.pendingHandoff?.scheduledFor ?? scheduledFor, scheduledForConfirmed: true,
      expectedCycleRevision: financePreview.pendingHandoff?.expectedCycleRevision ?? financePreview.expectedCycleRevision,
      operationId: financePreview.pendingHandoff?.operationId ?? crypto.randomUUID() };
    setHandoffAttempt(frozen);
    await request("/api/dp/payroll-cycles/finance", { method: "POST", json: frozen,
      fallbackError: "Encaminhamento não confirmado. Atualize a prévia; a operação pendente mantém os parâmetros originais." });
    setHandoffAttempt(null); setHandoffConfirm(false); setFinancePreview(null);
    setNotice("Ordem criada para autorização financeira. Nenhum pagamento foi autorizado ou feito.");
    await loadList<ReceiptPerson>("people");
  }); };
  const chosenPage = selectedPage ? pages.find((item) => item.pageId === selectedPage.pageId) ?? selectedPage : null;
  const canReview = current && chosenPage?.status === "matched" && chosenPage.ownerStatus === "matched" && analysis?.status === "matched"
    && !!sourcePage && !!analysis?.uid && !!analysis?.employeeId && !!visual && visual.hash === analysis.visualHash
    && visual.sourceHash === analysis.receiptHash && analysis.suggestion.people.length === 1
    && analysis.suggestion.people[0]?.printedCompetence === competence && attested && attestedValues && !!grants?.reviewReceipts;
  const copy = VIEW_COPY[view];
  const sortedPeople = [...people].sort((a, b) => (peopleDescending ? -1 : 1) * a.displayName.localeCompare(b.displayName, "pt-BR"));
  const approvedLoaded = people.filter((person) => person.current && person.status === "approved").length;
  const orderToggle = <Button type="button" variant="ds-secondary" size="sm" onClick={() => setPeopleDescending((value) => !value)}>Ordenar {peopleDescending ? "A–Z" : "Z–A"}</Button>;
  const morePeople = peopleCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void run(() => loadList<ReceiptPerson>("people", undefined, peopleCursor, true).then(() => undefined))}>Mais pessoas</Button> : null;
  const personRows = sortedPeople.map((person) => {
    const approved = person.current && person.status === "approved";
    const canHandoff = view === "finance" && !!grants?.handoffFinance && approved && !person.previousPaymentExists;
    const canRelease = view === "documents" && !!grants?.releaseReceipts && approved;
    const releaseSource = JSON.stringify([cycleRevision, person.uid, person.version, person.receiptHash]);
    return <PayrollPersonRow key={person.uid} name={person.displayName} subtitle={person.current ? "versão atual" : "histórico"} defaultOpen={canHandoff || canRelease}
      chips={<><StatusPill variant={approved ? "ok" : person.status === "divergent" ? "danger" : "warn"}>{receiptStatus[person.status] ?? person.status}</StatusPill>
        {view === "documents" && releases[releaseSource] === "available" ? <StatusPill variant="info">Disponibilizada</StatusPill> : null}</>}
      summary={<PayrollAmount label="Líquido" value={person.netCents} emphasis />}>
      {view === "finance" ? <>
        <p>{person.previousPaymentExists ? "Já existe pagamento anterior para esta pessoa; não crie outra ordem por aqui."
          : approved ? "Recibo conferido. A ordem criada ainda depende de autorização do Financeiro." : "O encaminhamento depende do recibo atual conferido."}</p>
        {canHandoff ? <div className="flex justify-end"><Button type="button" variant="ds-secondary" size="sm" disabled={busy} onClick={() => openFinance(person.uid)}>Preparar encaminhamento</Button></div> : null}
      </> : view === "documents" ? <>
        <p>Contracheque e ponto aparecem na tela da própria pessoa. O PDF único é gerado quando ela toca em assinar.</p>
        {canRelease ? <div className="flex justify-end"><PayrollReleasePanel key={releaseSource} cycleId={cycleId} uid={person.uid} displayName={person.displayName}
          competence={competence} regionName={regionName} request={request} onStatus={(status) => setReleases((old) => ({ ...old, [releaseSource]: status }))}
          onReleased={async () => { await loadList<ReceiptPerson>("people"); }} /></div>
          : <p className="text-ds-ink-muted">{grants?.releaseReceipts ? "A disponibilização exige o recibo atual conferido." : "Seu perfil pode consultar os recibos. Disponibilizar a prévia exige permissão do RH."}</p>}
      </> : <p>A conferência é feita pela página do recibo original, na lista de páginas acima.</p>}
    </PayrollPersonRow>;
  });
  const peopleEmpty = !people.length ? <p role="status" className="text-sm text-ds-ink-muted">{peopleLoaded ? "Nenhum recibo vinculado." : error ? "Lista de pessoas não carregada." : "Carregando pessoas…"}</p> : null;
  return <section aria-label={copy.region} className="space-y-3">
    <h2 className="sr-only">{copy.heading}</h2>
    <p className="text-sm text-ds-ink-muted">{copy.description}</p>
    {busy ? <p role="status" className="text-sm">Atualizando dados…</p> : null}{error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}{notice ? <p role="status" className="text-sm text-ds-ok">{notice}</p> : null}
    {view === "receipts" ? <>
      <PayrollCard title="Versões recebidas" actions={<>
        {versionCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void run(() => loadList<ReceiptVersion>("versions", undefined, versionCursor, true).then(() => undefined))}>Mais versões</Button> : null}
        <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void run(async () => { const result = await loadList<ReceiptVersion>("versions"); await loadList<ReceiptPerson>("people"); setSelectedVersion(result.items.find((item) => item.current)?.version ?? null); })}>Atualizar</Button></>}>
        {!versions.length ? <p className="text-ds-ink-muted">Nenhum recibo recebido.</p> : <div>{versions.map((item) => <LiftRow key={item.versionId} selected={selectedVersion === item.version} onClick={() => { selectedVersionRef.current = item.version; pageEpoch.current += 1; previewEpoch.current += 1; setSelectedVersion(item.version); }}>
          <strong className="text-sm">Versão {item.version} · {item.current ? "atual" : "histórica"}</strong><span className="block text-xs text-ds-ink-muted">{item.pageCount ?? "?"} página(s) · recebida em {dateBR(item.receivedAt)}</span></LiftRow>)}</div>}
      </PayrollCard>
      <PayrollCard title={`Páginas da versão ${selectedVersion ?? "—"}`} actions={canEmailCorrection && selectedCorrectionPages.length ? <Button type="button" disabled={busy || selectedCorrectionPages.length > 20 || correctionUncertain} onClick={previewCorrection}>Revisar pedido de correção</Button> : undefined}>
        {selectedVersion && !pages.length ? <p className="text-ds-ink-muted">Nenhuma página analisada. Abra uma página da versão para iniciar a conferência.</p> : null}
        {pages.map((item) => <div key={item.pageId} className="flex flex-wrap items-center justify-between gap-2 border-b border-ds-divider py-2">
          <label className="flex min-w-0 items-center gap-2">{canEmailCorrection && ["divergent", "unbound", "segregation_required"].includes(item.status) ? <input type="checkbox" checked={selectedCorrectionPages.includes(item.pageId)} onChange={(event) => {
            previewEpoch.current += 1; setCorrectionPreview(null); setCorrectionAttempt(null); setSelectedCorrectionPages((old) => event.target.checked ? [...old, item.pageId] : old.filter((id) => id !== item.pageId)); }} /> : null}
            <span><strong>Página {item.page}</strong> · {item.displayName || displayName(item.uid)} · {receiptStatus[item.ownerStatus || item.status] ?? item.status}</span></label>
          <Button type="button" variant="ds-secondary" size="sm" disabled={busy} onClick={() => openPage(item)}>Abrir origem</Button></div>)}
        {pageCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => void run(() => loadList<ReceiptPageItem>("pages", selectedVersion!, pageCursor, true).then(() => undefined))}>Mais páginas</Button> : null}
        {selectedVersion && current && currentVersion?.pageCount ? <div className="flex flex-wrap items-end gap-2"><label className="block">Página para conferir<input type="number" min="1" max={currentVersion.pageCount} className="mt-1 block h-10 w-24 rounded-ds-sm border border-ds-border-input bg-ds-surface px-2" value={pageToOpen} onChange={(event) => setPageToOpen(Number(event.target.value))} /></label>
          <Button type="button" variant="ds-secondary" disabled={busy || pageToOpen < 1 || pageToOpen > currentVersion.pageCount} onClick={() => openPage(pages.find((item) => item.page === pageToOpen) ?? { pageId: "", page: pageToOpen, version: selectedVersion,
            current: true, receiptHash: currentVersion.receiptHash!, pageTextHash: "", analysisHash: null, status: "not_analyzed", ownerStatus: null,
            displayName: null, uid: null, employeeId: null, differences: [] })}>Abrir página</Button></div> : null}
        {correctionUncertain ? <p role="alert" className="text-ds-danger">Envio sem confirmação. Solicite reconciliação antes de outra tentativa; a operação desta sessão foi preservada.</p> : null}
      </PayrollCard>
    </> : null}
    {view !== "payment" ? <>
      <PayrollCard title={copy.peopleTitle} status={view === "documents" && peopleLoaded ? { label: `${approvedLoaded} de ${people.length} com recibo conferido`, variant: "neutral" } : null} actions={morePeople ?? undefined}>
        {view === "documents" ? <dl className="grid grid-cols-2 gap-2">
          <div className="rounded-ds-btn border border-ds-border bg-ds-muted px-3 py-2"><dt className="text-[11px] font-semibold text-ds-ink-muted">Colaboradores carregados</dt><dd className="font-ds-mono text-2xl font-extrabold">{peopleLoaded ? people.length : "—"}</dd></div>
          <div className="rounded-ds-btn border border-ds-border bg-ds-muted px-3 py-2"><dt className="text-[11px] font-semibold text-ds-ink-muted">Recibos conferidos nos carregados</dt><dd className="font-ds-mono text-2xl font-extrabold">{peopleLoaded ? approvedLoaded : "—"}</dd></div>
        </dl> : null}
        {people.length > 1 ? <div className="flex justify-end">{orderToggle}</div> : null}
        {peopleEmpty}
        <div className="space-y-2">{personRows}</div>
      </PayrollCard>
    </> : null}
    {view === "payment" ? <PayrollCard title="Acompanhamento do pagamento" actions={<>
      {financeCursor ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadFinanceStatus(financeCursor, true)}>Mais situações</Button> : null}
      <Button type="button" variant="ds-secondary" disabled={busy} onClick={() => loadFinanceStatus()}>Consultar situação</Button></>}>
      {!financeStatuses.length ? <p className="text-ds-ink-muted">Consulte sob demanda para ver ordens da regional.</p> : null}
      <div className="space-y-2">{financeStatuses.map((item, index) => <PayrollPersonRow key={`${item.uid}-${index}`} name={item.displayName || displayName(item.uid)}
        subtitle={receiptStatus[item.receiptStatus] ?? item.receiptStatus}
        chips={<StatusPill variant={item.paymentStatus === "paid" ? "ok" : item.paymentStatus === "source_inconsistent" ? "danger" : item.paymentStatus === "not_ordered" ? "neutral" : "info"}>{paymentStatus[item.paymentStatus] ?? item.paymentStatus}</StatusPill>}>
        <dl className="grid grid-cols-2 gap-2">
          <div><dt className="text-xs text-ds-ink-muted">Valor da ordem</dt><dd className="font-ds-mono font-bold">{item.amount !== undefined ? moneyValue(item.amount) : "—"}</dd></div>
          <div><dt className="text-xs text-ds-ink-muted">Previsão</dt><dd className="font-ds-mono font-bold">{dateBR(item.scheduledFor)}</dd></div>
        </dl>
        <PayrollPaymentMilestones status={item.paymentStatus} />
      </PayrollPersonRow>)}</div>
      <p className="text-xs text-ds-ink-muted">A consulta é paginada: esta página não prova que todas as pessoas foram pagas. Uma data prevista não é agendamento bancário; somente situação “Agendado no banco” ou “Pago” confirma avanço posterior. A assinatura não interfere no pagamento.</p>
    </PayrollCard> : null}
    <SidePanel open={!!selectedPage} onOpenChange={(open) => { if (!open) setSelectedPage(null); }} kicker="Recibo individual" title={selectedPage ? `Página ${selectedPage.page}` : "Página"} subtitle={current ? "Conferência da versão atual" : "Versão histórica somente leitura"}>
      {selectedPage ? <div className="space-y-3 text-sm"><p>{displayName(analysis?.uid ?? selectedPage.uid)} · {receiptStatus[analysis?.status ?? selectedPage.status] ?? analysis?.status ?? selectedPage.status}</p>
        {!visual ? <p role="status">Carregando imagem completa do recibo…</p> : <div className="space-y-2"><p>Imagem original · página {selectedPage.page} · versão {selectedPage.version} · competência {competence.slice(5, 7)}/{competence.slice(0, 4)}</p>
          <Button type="button" variant="ds-secondary" size="sm" onClick={() => setZoom((value) => !value)}>{zoom ? "Reduzir imagem" : "Ampliar imagem"}</Button>
          <div className="max-h-[65vh] overflow-auto rounded-ds-sm border border-ds-border bg-ds-surface"><img src={visual.url} alt={`Recibo original completo, página ${selectedPage.page} da versão ${selectedPage.version}`} className={zoom ? "max-w-none w-[160%] h-auto" : "block w-full h-auto"} /></div></div>}
        {!sourcePage ? <p role="status">Carregando texto original…</p> : <details><summary className="cursor-pointer font-semibold">Texto extraído da página</summary><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-ds-sm bg-ds-surface p-3 text-xs">{sourcePage.page.text}</pre></details>}
        {analysis ? <><p>{analysis.suggestion.people.length} pessoa(s) transcrita(s) · {analysis.suggestion.warnings.length} alerta(s) da página</p>
          {analysis.suggestion.people.map((printed, index) => <div key={index} className="space-y-2 rounded-ds-btn border border-ds-border bg-ds-surface p-3"><strong>{printed.printedName || "Nome ilegível"} · matrícula {printed.registration || "ilegível"}</strong>
            <PayrollPrintedValues stacked lines={printed.lines} totals={printed.totals} bases={printed.bases} /></div>)}
          {chosenPage?.differences.length ? <p role="alert" className="text-ds-danger">Diferenças: {chosenPage.differences.map((item) => differences[item] ?? item).join(" · ")}</p> : null}</> : null}
        {!analysis && current && grants?.reviewReceipts && sourcePage ? <Button type="button" disabled={busy} onClick={analyze}>Analisar página</Button> : null}
        {analysis && current && grants?.reviewReceipts && chosenPage?.status === "matched" && chosenPage.ownerStatus === "matched" ? <>
          {analysis.suggestion.people[0]?.printedCompetence === competence && visual?.hash === analysis.visualHash ? <label className="flex items-start gap-2"><input type="checkbox" checked={attested} onChange={(event) => setAttested(event.target.checked)} /> Conferi a imagem inteira, a competência impressa {competence.slice(5, 7)}/{competence.slice(0, 4)} e o titular; esta página contém somente esta pessoa e nenhuma continuação ou outra matrícula.</label>
            : <p role="alert" className="text-ds-danger">A imagem, a competência impressa ou a análise divergem. Atualize a página antes de conferir.</p>}
          {visual?.hash === analysis.visualHash ? <label className="flex items-start gap-2"><input type="checkbox" checked={attestedValues} onChange={(event) => setAttestedValues(event.target.checked)} /> Comparei na imagem cada lançamento, código, referência, valor, base e total com a transcrição exibida. Qualquer diferença exige correção antes da liberação.</label> : null}
          {reviewConfirm ? <InlineConfirm message="Isolar e conferir este recibo individual?" confirmLabel="Conferir recibo" loading={busy} onConfirm={review} onCancel={() => setReviewConfirm(false)} />
            : <Button type="button" disabled={busy || !canReview} onClick={() => setReviewConfirm(true)}>Revisar recibo</Button>}</> : null}
        {portalConversation && analysis?.uid && analysis.employeeId ? <PayrollDisclosure title="Conversa no portal do contador">
          <PayrollPortalConversation key={`${cycleId}/${analysis.uid}/${portalMemberId ?? ""}`} cycleId={cycleId} uid={analysis.uid}
            name={displayName(analysis.uid)} mode={{ kind: "rh", request, memberId: grants?.sendCorrections ? portalMemberId : undefined }} />
        </PayrollDisclosure> : null}
        {analysis && analysis.status !== "matched" ? <p role="alert" className="text-ds-danger">Esta página exige ajuste, vínculo ou segregação antes de liberar recibo.</p> : null}</div> : null}</SidePanel>
    <SidePanel open={canEmailCorrection && !!correctionPreview} onOpenChange={(open) => { if (!open) setCorrectionPreview(null); }} kicker="Correção de recibos" title="Revisar pedido ao contador" subtitle="Resposta humana na mesma conversa da regional.">
      {correctionPreview ? <div className="space-y-3 text-sm"><p>Destinatário: {correctionPreview.accountant}</p>
        {correctionPreview.items.map((item) => <p key={item.pageId}>Página {item.page} · {receiptStatus[item.status] ?? item.status} · {item.differences.map((part) => differences[part] ?? part).join(", ")}</p>)}
        <label className="block">Mensagem<textarea className="mt-1 min-h-28 w-full rounded-ds-sm border border-ds-border p-2" value={correctionText} onChange={(event) => { setCorrectionText(event.target.value); setCorrectionAttempt(null); }} /></label>
        <div className="whitespace-pre-wrap rounded-ds-sm bg-ds-surface p-3">{correctionText || "Escreva a mensagem para prévia."}</div>
        {correctionText.trim().length >= 20 ? <InlineConfirm message="Enviar este pedido explícito de correção?" confirmLabel="Enviar correção" loading={busy}
          onConfirm={sendCorrection} onCancel={() => setCorrectionPreview(null)} /> : <p className="text-ds-ink-muted">Escreva pelo menos 20 caracteres antes de enviar.</p>}</div> : null}</SidePanel>
    <SidePanel open={!!financePreview} onOpenChange={(open) => { if (!open) setFinancePreview(null); }} kicker="Encaminhamento salarial" title={financePreview ? displayName(financePreview.uid) : "Encaminhamento"}
      subtitle="A ordem criada aguardará autorização do Financeiro; esta ação não agenda nem paga no banco.">
      {financePreview ? <div className="space-y-3 text-sm"><p>Regional {regionName} · competência {competence.slice(5, 7)}/{competence.slice(0, 4)} · {displayName(financePreview.uid)}.</p>
        <p>Recibo conferido · líquido {moneyCents(financePreview.netCents)}. Valor recebido da fonte, sem edição nesta tela.</p>
        <div className="rounded-ds-sm bg-ds-surface p-3"><strong>Provisão salarial</strong><p>{financePreview.provision.description}</p>
          <p>Vencimento {dateBR(financePreview.provision.dueDate)} · centro {financePreview.provision.resultCenter} · plano {financePreview.provision.accountPlanName || "Não informado"}</p>
          <p>Empregador fiscal: CNPJ {cnpjBR(financePreview.provision.employerCnpj)}</p></div>
        {financePreview.pendingHandoff ? <p role="status">Operação anterior: {financePreview.pendingHandoff.status}. Data e revisão originais serão preservadas ao retomar.</p> : null}
        <label className="block">Data pretendida<input type="date" min={todayBelem()} className="mt-1 w-full rounded-ds-sm border border-ds-border p-2" value={scheduledFor}
          disabled={!!financePreview.pendingHandoff} onChange={(event) => { setScheduledFor(event.target.value); setDateConfirmed(false); setHandoffAttempt(null); }} /></label>
        <p>{financePreview.suggestedScheduledFor ? `Sugestão da provisão: ${dateBR(financePreview.suggestedScheduledFor)}. Confirme ou escolha outra data válida.` : "Sem data sugerida válida; escolha hoje ou uma data futura."}</p>
        <label className="flex items-start gap-2"><input type="checkbox" checked={dateConfirmed} onChange={(event) => setDateConfirmed(event.target.checked)} /> Confirmo pessoalmente a data {dateBR(scheduledFor)} para esta ordem.</label>
        {financePreview.pendingHandoff?.status === "order_created" || financePreview.pendingHandoff?.status === "order_created_source_changed" || financePreview.pendingHandoff?.status === "stale_after_expense"
          ? <p role="alert">Esta operação já criou ordem ou exige tratamento financeiro. Consulte a situação; não crie outra ordem.</p>
          : handoffConfirm ? <InlineConfirm message={`Criar ordem de ${moneyCents(financePreview.netCents)} para ${displayName(financePreview.uid)} em ${dateBR(scheduledFor)}?`} confirmLabel="Enviar ao Financeiro" loading={busy}
            onConfirm={handoff} onCancel={() => setHandoffConfirm(false)} />
            : <Button type="button" disabled={busy || !dateConfirmed || !civilFutureDate(scheduledFor)} onClick={() => setHandoffConfirm(true)}>{financePreview.pendingHandoff ? "Retomar encaminhamento" : "Revisar encaminhamento"}</Button>}</div> : null}</SidePanel>
  </section>;
}
