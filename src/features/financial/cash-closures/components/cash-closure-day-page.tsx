"use client";

import { DepositCountAuditSource } from "./deposit-count-audit-source";
import { currentDepositAuditReference, depositAuditFinalizeInput, editableAuditDraftLines, isIndependentAuditOperator } from "../../cash-counting-sessions/deposit-count-presentation";
import { CashWithdrawalsPanel } from "./cash-withdrawals-panel";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  CircleDollarSign,
  CreditCard,
  Info,
  Loader2,
  LockKeyhole,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
} from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHero } from "@/components/patterns/page-hero";
import { StatusPill } from "@/components/ui/status-pill";
import { PageContainer } from "@/components/layout/page-container";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { formatBRL } from "../money";
import {
  formatClosureMonthLabel,
  formatClosureTime,
  shiftClosureDate,
  todayInClosureTimezone,
} from "../date";
import type { CashClosure, CashClosureLine, CashClosureWithLines } from "../types";
import { financeExpectedCentsForLine, financeReportedCentsForLine } from "../supply-classification";
import { isPdvAutoCountedChannel } from "../channel-normalization";
import { cashDepositBatchReferenceFromId } from "../../cash-deposits/references";
import { isCurrentDraftRevision, persistLatestDraft } from "../latest-draft-save";
import { cashClosureLineDisplay, summarizeCashClosureLines } from "../line-summary";
import { cashCountOrigin } from "../stone-count-origin";
import { acknowledgeStoneManualDraft, captureStoneManualDraft, cashCountDraftInput, stoneCountEditState, stoneManualDraftKey } from "../stone-count-draft";
import { StoneCountSource } from "./stone-count-source";
import { isElectronicAuditChannel, legacyMissingCounts } from "../import-repair-presentation";
import { CashImportRepair } from "./cash-import-repair";
import { ElectronicAuditRow } from "./electronic-audit-row";
import { CashConferenceSheet, CashConferenceToolbar } from "./cash-conference-sheet";
import { useCashConference } from "../use-cash-conference";
import { conferenceViewSourceKey } from "../conference-presentation";
import conferenceLayout from "./cash-conference-layout.module.css";
import { CentsInput } from "./cents-input";
import { CashControlNavigation } from "./cash-control-navigation";
import { CashFlowStepper } from "./cash-flow-stepper";

type Props = { kioskId: string; date: string; sessionId?: string; sourceId?: string };
type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";
type CashClosureApiPayload = CashClosureWithLines & {
  created?: boolean;
  operatorAvatars?: Record<string, string>;
  activeCountingSessionId?: string | null;
  settings?: { seniorDivergenceCents?: number };
  allocationError?: string;
};

const STATUS_LABEL: Record<CashClosure["status"], string> = {
  not_synced: "Não sincronizado",
  draft: "Rascunho",
  pending_review: "Finalização parcial",
  approved: "Finalizado",
  reopened: "Reaberto",
  sync_error: "Erro de sincronização",
};

const DEPOSIT_STATUS_LABEL: Record<CashClosure["cashDeposit"]["status"], string> = {
  not_eligible: "Sem dinheiro elegível",
  not_allocated: "Aguardando alocação",
  allocated: "Alocado",
  issued: "Boleto emitido",
  paid: "Depositado",
  adjusted: "Ajustado",
};

function resultText(differenceCents: number | null) {
  if (differenceCents === null) return { label: "Não informado", className: "text-ds-ink-muted" };
  if (differenceCents === 0) return { label: "OK", className: "text-ds-ok" };
  if (differenceCents < 0) return { label: `Falta ${formatBRL(Math.abs(differenceCents))}`, className: "text-ds-danger" };
  return { label: `Sobra ${formatBRL(differenceCents)}`, className: "text-ds-info" };
}

function channelName(line: CashClosureLine) {
  const labels: Record<CashClosureLine["channel"], string> = {
    cash: "Dinheiro líquido",
    pix: "Pix",
    debit_card: "Cartão débito",
    credit_card: "Cartão crédito",
    voucher: "Voucher",
    signed_account: "Conta assinada",
    other: line.channelLabel || "Outros",
  };
  return labels[line.channel];
}

function operatorInterval(lines: CashClosureLine[]) {
  const firstCouponAt = lines.find((line) => line.metadata.firstCouponAt)?.metadata.firstCouponAt;
  const lastCouponAt = lines.find((line) => line.metadata.lastCouponAt)?.metadata.lastCouponAt;
  if (!firstCouponAt || !lastCouponAt) return null;
  const first = formatClosureTime(firstCouponAt);
  const last = formatClosureTime(lastCouponAt);
  return first && last ? `Apurado das ${first} às ${last}` : null;
}

function differenceLabel(value: number | null) {
  if (value === null) return "—";
  if (value === 0) return "Sem diferença";
  return value < 0 ? `Falta ${formatBRL(Math.abs(value))}` : `Sobra ${formatBRL(value)}`;
}

function ChannelIcon({ line }: { line: CashClosureLine }) {
  if (line.channel === "cash") return <Banknote className="h-[19px] w-[19px] text-ds-ok" />;
  if (line.channel === "pix") return <span className="grid h-[18px] w-[18px] rotate-45 place-items-center rounded-[3px] border-2 border-ds-ok"><span className="h-1.5 w-1.5 rounded-[2px] border border-ds-ok" /></span>;
  return <CreditCard className="h-[19px] w-[19px] text-ds-info" />;
}

export function CashClosureDayPage({ kioskId, date, sessionId, sourceId }: Props) {
  const router = useRouter();
  const { firebaseUser, permissions } = useAuth();
  const api = useAuthenticatedApi();
  const { toast } = useToast();
  const [data, setData] = useState<CashClosureWithLines | null>(null);
  const [operatorAvatars, setOperatorAvatars] = useState<Record<string, string>>({});
  const [activeCountingSessionId, setActiveCountingSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [seniorDivergenceCents, setSeniorDivergenceCents] = useState(1_000);
  const [reasonAction, setReasonAction] = useState<{ operatorId?: string; operatorName: string } | null>(null);
  const [reason, setReason] = useState("");
  const [expectedLineId, setExpectedLineId] = useState<string | null>(null);
  const [expectedCorrectionCents, setExpectedCorrectionCents] = useState<number | null>(null);
  const [expectedReason, setExpectedReason] = useState("");
  const latestData = useRef<CashClosureWithLines | null>(null);
  const draftRevision = useRef(0);
  const readSequence = useRef(0);
  const repairLock = useRef<symbol | null>(null);
  const saveInFlight = useRef<Promise<void> | null>(null);
  const nativeHydrationAttempted = useRef(new Set<string>());
  const manualCountIntents = useRef(new Map<string, number>());
  const manualIntentSequence = useRef(0);
  const [manualCountKeys, setManualCountKeys] = useState<Set<string>>(() => new Set());
  const closureId = `${kioskId}_${date}`;
  const conference = useCashConference(data?.closure.id ?? null, conferenceViewSourceKey(data));
  const [dateYear, dateMonth] = date.split("-").map(Number);
  const monthLabel = formatClosureMonthLabel(dateYear, dateMonth);
  const countingSessionId = sessionId ?? activeCountingSessionId;
  const sessionQuery = countingSessionId ? `?sessionId=${encodeURIComponent(countingSessionId)}` : "";
  const monthHref = `/dashboard/financial/cash-closures/${encodeURIComponent(kioskId)}/${dateYear}/${String(dateMonth).padStart(2, "0")}${sessionQuery}`;
  const nextDate = shiftClosureDate(date, 1);
  const [nextYear, nextMonth, nextDay] = nextDate.split("-");
  const nextDayHref = `/dashboard/financial/cash-closures/${encodeURIComponent(kioskId)}/${nextYear}/${nextMonth}/${nextDay}${sessionQuery}`;
  const nextDayIsFuture = nextDate > todayInClosureTimezone();

  useEffect(() => {
    latestData.current = data;
  }, [data]);

  const load = useCallback(async (background = false) => {
    if (!firebaseUser) return;
    const requestView = ++readSequence.current;
    const requestRevision = draftRevision.current;
    if (!background) setLoading(true);
    try {
      const payload = await api<CashClosureApiPayload>(`/api/financial/cash-closures/${encodeURIComponent(closureId)}`);
      if (requestView !== readSequence.current) return;
      if (!isCurrentDraftRevision(requestRevision, draftRevision.current)) {
        setSaveState("dirty");
        return;
      }
      const nextData = { closure: payload.closure, lines: payload.lines, operators: payload.operators, depositCountEvidence: payload.depositCountEvidence, electronicChannels: payload.electronicChannels };
      manualCountIntents.current.clear();
      setManualCountKeys(new Set());
      latestData.current = nextData;
      setData(nextData);
      setOperatorAvatars(payload.operatorAvatars ?? {});
      setActiveCountingSessionId(payload.activeCountingSessionId ?? null);
      setSeniorDivergenceCents(payload.settings?.seniorDivergenceCents ?? 1_000);
      setSaveState("idle");
      return true;
    } catch (error) {
      if (requestView !== readSequence.current) return;
      if (error instanceof Error && error.message.includes("não encontrado")) setData(null);
      else toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao carregar." });
    } finally {
      if (requestView === readSequence.current && !background) setLoading(false);
    }
  }, [api, closureId, firebaseUser, toast]);

  useEffect(() => { void load(); return () => { readSequence.current++; }; }, [load]);

  const cashierEditable = !!data
    && ["draft", "reopened", "pending_review"].includes(data.closure.status)
    && permissions.financial?.cashClosures?.edit;
  const financeEditable = !!data
    && !!countingSessionId
    && ["draft", "reopened", "pending_review"].includes(data.closure.status)
    && permissions.financial?.cashClosures?.approve;
  const expectedEditable = !!data
    && ["draft", "reopened", "pending_review"].includes(data.closure.status)
    && permissions.financial?.cashClosures?.adjustExpected;
  const editable = (cashierEditable || financeEditable) && !!data && editableAuditDraftLines(data).some(line => !isElectronicAuditChannel(line.channel));
  const requiresSeniorApproval = !!data && data.lines.filter(line => line.channel === "cash").some(
    (line) => Math.max(
      Math.abs(line.reportedDifferenceCents ?? 0),
      Math.abs(line.differenceCents ?? 0),
      Math.abs(line.conferenceDifferenceCents ?? 0),
    ) > seniorDivergenceCents,
  );

  const save = useCallback(async () => {
    if (saveInFlight.current) return saveInFlight.current;

    const current = latestData.current;
    if (!current || !["draft", "reopened", "pending_review"].includes(current.closure.status)) return;

    const request = (async () => {
      setSaveState("saving");
      try {
        const didCommit = await persistLatestDraft({
          read: () => {
            const draft = latestData.current;
            if (!draft || !editableAuditDraftLines(draft).filter(line => !isElectronicAuditChannel(line.channel)).length || !["draft", "reopened", "pending_review"].includes(draft.closure.status)) return null;
            return { revision: draftRevision.current, value: { draft, manual: captureStoneManualDraft(manualCountIntents.current, draft.closure.id, draft.lines) } };
          },
          persist: async ({ draft, manual }) => {
            const payload = await api<CashClosureApiPayload>(`/api/financial/cash-closures/${encodeURIComponent(closureId)}`, {
            method: "PATCH",
            json: {
              ...(countingSessionId ? { countingSessionId } : {}),
              lines: editableAuditDraftLines(draft).filter(line => !isElectronicAuditChannel(line.channel)).map((line) => cashCountDraftInput(line, manual.has(stoneManualDraftKey(draft.closure.id, line.id)))),
            },
            });
            acknowledgeStoneManualDraft(manualCountIntents.current, manual, draft.closure.id, payload.lines);
            return payload;
          },
          commit: (payload) => {
            const nextData = { closure: payload.closure, lines: payload.lines, operators: payload.operators, depositCountEvidence: payload.depositCountEvidence, electronicChannels: payload.electronicChannels };
            manualCountIntents.current.clear();
            setManualCountKeys(new Set());
            latestData.current = nextData;
            setData(nextData);
            setSaveState("saved");
          },
        });
        if (!didCommit) setSaveState("idle");
      } catch (error) {
        setSaveState("error");
        toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha no autosave." });
        throw error;
      }
    })();

    saveInFlight.current = request;
    try {
      await request;
    } finally {
      if (saveInFlight.current === request) saveInFlight.current = null;
    }
  }, [api, closureId, countingSessionId, toast]);

  useEffect(() => {
    if (saveState !== "dirty" || !editable) return;
    const timer = window.setTimeout(() => { void save().catch(() => undefined); }, 1000);
    return () => window.clearTimeout(timer);
  }, [editable, save, saveState, data?.lines]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (saveState !== "dirty" && saveState !== "saving" && saveState !== "error") return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [saveState]);

  function updateLine(id: string, patch: Partial<Pick<CashClosureLine, "reportedCents" | "countedCents">>) {
    const current = latestData.current;
    if (!current || repairLock.current) return;
    const lines = current.lines.map((line) => {
      if (line.id !== id || isIndependentAuditOperator(current, line.operatorId)) return line;
      const next = { ...line, ...patch };
      next.reportedDifferenceCents = next.reportedCents === null ? null : next.reportedCents - next.expectedCents;
      const financeReported = financeReportedCentsForLine(next);
      next.conferenceDifferenceCents = next.countedCents === null || financeReported === null ? null : next.countedCents - financeReported;
      next.differenceCents = next.nativeConferenceMissing || next.countedCents === null ? null : next.countedCents - financeExpectedCentsForLine(next);
      next.status = next.differenceCents === null ? "pending" : next.differenceCents === 0 ? "matched" : "divergent";
      return next;
    });
    const nextData = { ...current, lines };
    draftRevision.current += 1;
    latestData.current = nextData;
    setData(nextData);
    setSaveState("dirty");
  }

  function beginManualCount(id: string) {
    const current = latestData.current;
    const line = current?.lines.find(item => item.id === id);
    if (!current || !line || !financeEditable || working || !["draft", "reopened", "pending_review"].includes(current.closure.status) || current.operators.some(operator => operator.operatorId === line.operatorId && operator.status === "approved")) return;
    if (!["stone", "stone_stale"].includes(cashCountOrigin(line).kind)) return;
    const key = stoneManualDraftKey(current.closure.id, id);
    manualCountIntents.current.set(key, ++manualIntentSequence.current);
    setManualCountKeys(keys => new Set(keys).add(key));
    updateLine(id, { countedCents: line.countedCents });
  }

  async function goToNextDay() {
    if (nextDayIsFuture || working || repairLock.current) return;
    setWorking("next-day");
    try {
      if (["dirty", "saving", "error"].includes(saveState)) await save();
      router.push(nextDayHref);
    } catch {
      // O save já apresenta a falha e mantém o usuário no fechamento atual.
      setWorking(null);
    }
  }

  const hydrateNativeOperator = useCallback(async (operatorId: string) => api<CashClosureApiPayload>(
    `/api/financial/cash-closures/${encodeURIComponent(closureId)}/native-conference`,
    { method: "POST", json: { operatorId } },
  ), [api, closureId]);

  useEffect(() => {
    if (!data || loading || working || saveState !== "idle" || !permissions.financial?.cashClosures?.resync || data.closure.status === "approved") return;
    const candidate = data.operators.find(operator => operator.status !== "approved"
      && !nativeHydrationAttempted.current.has(`${closureId}:${operator.operatorId}`)
      && data.lines.some(line => line.operatorId === operator.operatorId && !line.nativeConference));
    if (!candidate) return;
    nativeHydrationAttempted.current.add(`${closureId}:${candidate.operatorId}`);
    const revision = draftRevision.current;
    const requestView = readSequence.current;
    setWorking("native");
    void hydrateNativeOperator(candidate.operatorId).then(payload => {
      if (requestView !== readSequence.current || !isCurrentDraftRevision(revision, draftRevision.current)) return;
      const next = { closure: payload.closure, lines: payload.lines, operators: payload.operators, depositCountEvidence: payload.depositCountEvidence, electronicChannels: payload.electronicChannels };
      latestData.current = next;
      setData(next);
    }).catch(error => toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao consultar o encerramento do PDV." }))
      .finally(() => { if (requestView === readSequence.current) setWorking(null); });
  }, [data, loading, working, saveState, permissions.financial?.cashClosures?.resync, closureId, hydrateNativeOperator, toast]);

  const sync = useCallback(async () => {
    setWorking("sync");
    try {
      if (["dirty", "saving", "error"].includes(saveState)) await save();
      const requestRevision = draftRevision.current;
      const requestView = readSequence.current;
      const accept = (payload: CashClosureApiPayload) => {
        if (requestView !== readSequence.current) return false;
        if (!isCurrentDraftRevision(requestRevision, draftRevision.current)) {
          setSaveState("dirty");
          toast({ title: "PDV ressincronizado; alterações locais mantidas para salvar." });
          return false;
        }
        const nextData = { closure: payload.closure, lines: payload.lines, operators: payload.operators, depositCountEvidence: payload.depositCountEvidence, electronicChannels: payload.electronicChannels };
        latestData.current = nextData;
        setData(nextData);
        setSaveState("idle");
        return true;
      };
      let created = false;
      const current = latestData.current;
      const recoverPdvReview = current?.operators.some(operator => operator.status !== "approved"
        && current.closure.pdvOperatorSourceReviews?.some(review => review.operatorId === operator.operatorId));
      if (recoverPdvReview) {
        const payload = await api<CashClosureApiPayload>("/api/financial/cash-closures/sync", {
          method: "POST", json: { kioskId, date, recoverPdvReview: true },
        });
        if (!accept(payload)) return;
      } else if (current && current.operators.some(operator => operator.status !== "approved")) {
        for (const operator of current.operators.filter(item => item.status !== "approved")) {
          nativeHydrationAttempted.current.add(`${closureId}:${operator.operatorId}`);
          const payload = await hydrateNativeOperator(operator.operatorId);
          if (!accept(payload)) return;
        }
      } else if (current) {
        return;
      } else {
        const payload = await api<CashClosureApiPayload>("/api/financial/cash-closures/sync", { method: "POST", json: { kioskId, date } });
        if (!accept(payload)) return;
        created = !!payload.created;
      }
      toast({ title: created ? "Fechamento criado a partir do PDV." : "Fechamento ressincronizado." });
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha na sincronização." });
    } finally {
      setWorking(null);
    }
  }, [api, date, kioskId, closureId, save, saveState, toast, hydrateNativeOperator]);


  async function finalizeCount(operatorId: string, operatorName: string) {
    if (!data) return;
    const finalizeInput = depositAuditFinalizeInput(data, operatorId, countingSessionId);
    setWorking(`finalize:${operatorId}`);
    try {
      if (["dirty", "saving", "error"].includes(saveState)) await save();
      if (!finalizeInput.depositCountReference && legacyMissingCounts(latestData.current?.lines.filter(line => line.operatorId === operatorId) ?? []).length) throw new Error("A auditoria legada ainda possui registros pendentes; a contagem para depósito permanece independente.");
      const payload = await api<CashClosureApiPayload>(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/finalize`, {
        method: "POST",
        json: finalizeInput,
      });
      toast({ title: finalizeInput.depositCountReference ? `Auditoria de ${operatorName} conferida.` : `Contagem de ${operatorName} finalizada na sessão.` });
      if (payload.allocationError) {
        toast({ variant: "destructive", title: "Contagem finalizada, mas a alocação ficou pendente.", description: payload.allocationError });
      }
      await load();
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao finalizar." });
    } finally {
      setWorking(null);
    }
  }

  function handleFinalizeOperator(event: ReactMouseEvent<HTMLButtonElement>) {
    const operatorId = event.currentTarget.dataset.operatorId;
    const operatorName = event.currentTarget.dataset.operatorName;
    if (!operatorId || !operatorName) return;
    void finalizeCount(operatorId, operatorName);
  }

  function openExpectedAdjustment(line: CashClosureLine) {
    setExpectedLineId(line.id);
    setExpectedCorrectionCents(line.expectedCents);
    setExpectedReason("");
  }

  async function saveExpectedAdjustment() {
    if (!expectedLineId || expectedCorrectionCents === null) return;
    setWorking("expected-adjustment");
    try {
      if (["dirty", "saving", "error"].includes(saveState)) await save();
      await api(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/expected-adjustment`, {
        method: "POST",
        json: {
          lineId: expectedLineId,
          correctedExpectedCents: expectedCorrectionCents,
          reason: expectedReason,
        },
      });
      setExpectedLineId(null);
      setExpectedReason("");
      toast({ title: "Esperado corrigido com auditoria preservada." });
      await load();
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao corrigir o esperado." });
    } finally {
      setWorking(null);
    }
  }

  async function restoreExpectedCalculation() {
    if (!expectedLineId) return;
    setWorking("expected-restore");
    try {
      if (["dirty", "saving", "error"].includes(saveState)) await save();
      await api(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/expected-adjustment`, {
        method: "DELETE",
        json: { lineId: expectedLineId, reason: expectedReason },
      });
      setExpectedLineId(null);
      setExpectedReason("");
      toast({ title: "Cálculo importado do PDV restaurado." });
      await load();
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao restaurar o cálculo." });
    } finally {
      setWorking(null);
    }
  }

  async function runReasonAction() {
    if (!reasonAction) return;
    setWorking("reopen");
    try {
      await api<CashClosureApiPayload>(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/reopen`, {
        method: "POST",
        json: { reason, operatorId: reasonAction.operatorId },
      });
      toast({ title: `Contagem de ${reasonAction.operatorName} reaberta.` });
      setReasonAction(null);
      setReason("");
      await load();
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha na ação." });
    } finally {
      setWorking(null);
    }
  }

  async function splitOversizedDeposit(operatorId: string, eligibleCents: number) {
    const partsCents: number[] = [];
    let remaining = eligibleCents;
    while (remaining > 0) {
      const part = Math.min(500_000, remaining);
      partsCents.push(part);
      remaining -= part;
    }
    setWorking("split-deposit");
    try {
      await api(`/api/financial/cash-closures/${encodeURIComponent(closureId)}/split-deposit`, {
        method: "POST",
        json: { operatorId, partsCents },
      });
      toast({ title: `Dinheiro dividido em ${partsCents.length} partes e alocado.` });
      await load();
    } catch (error) {
      toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha na divisão." });
    } finally { setWorking(null); }
  }

  const groups = useMemo(() => {
    const grouped = new Map<string, CashClosureLine[]>();
    for (const line of data?.lines ?? []) {
      const key = `${line.operatorId}::${line.operatorName}`;
      grouped.set(key, [...(grouped.get(key) ?? []), line]);
    }
    const operatorById = new Map((data?.operators ?? []).map((operator) => [operator.operatorId, operator]));
    return [...grouped.entries()].map(([key, lines]) => ({
      key,
      name: lines[0].operatorName,
      lines,
      operator: operatorById.get(lines[0].operatorId) ?? null,
    }));
  }, [data?.lines, data?.operators]);

  const legacySharedBatchItemIds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const operator of data?.operators ?? []) {
      const itemId = operator.cashDeposit.batchItemId;
      if (itemId) counts.set(itemId, (counts.get(itemId) ?? 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([itemId]) => itemId));
  }, [data?.operators]);

  const expectedLine = useMemo(
    () => data?.lines.find((line) => line.id === expectedLineId) ?? null,
    [data?.lines, expectedLineId],
  );

  const liveSummary = useMemo(() => summarizeCashClosureLines((data?.lines ?? []).filter(line => line.channel === "cash")), [data?.lines]);

  const depositBatchIds = useMemo(() => {
    const deposit = data?.closure.cashDeposit;
    if (!deposit) return [];
    return Array.from(new Set(
      deposit.manualSplitBatchIds?.length
        ? deposit.manualSplitBatchIds
        : deposit.batchId
          ? [deposit.batchId]
          : [],
    ));
  }, [data?.closure.cashDeposit]);
  const countingSessionIds = useMemo(() => Array.from(new Set(
    (data?.operators ?? []).map((operator) => operator.countingSessionId).filter((id): id is string => !!id),
  )), [data?.operators]);
  const flowStepper = !data
    ? { current: 0, completedThrough: 0 }
    : data.closure.status === "not_synced" || data.closure.status === "sync_error"
      ? { current: 0, completedThrough: 0 }
      : data.closure.status === "approved" && data.closure.cashDeposit.status === "paid"
        ? { current: 5, completedThrough: 6 }
        : data.closure.status === "approved"
          ? { current: 4, completedThrough: 5 }
          : data.closure.status === "pending_review"
            ? { current: countingSessionId ? 2 : 1, completedThrough: countingSessionId ? 2 : 1 }
            : { current: 1, completedThrough: 1 };
  if (!permissions.financial?.cashClosures?.view) {
    return <div className="rounded-xl border p-8 text-sm text-muted-foreground">Seu perfil não possui acesso a fechamentos de caixa.</div>;
  }
  if (loading) return <div className="flex h-56 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (!data) {
    return <PageContainer variant="wide" surface className="space-y-4 pb-10">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" className="h-10 rounded-xl border-ds-border font-bold"><Link href={monthHref}><ArrowLeft className="mr-2 h-4 w-4" />Voltar ao mês</Link></Button>
        <Button variant="outline" className="h-10 rounded-xl border-ds-border font-bold" onClick={() => void goToNextDay()} disabled={nextDayIsFuture || !!working} title={nextDayIsFuture ? "O próximo dia ainda não está disponível." : undefined}>{working === "next-day" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Próximo dia{working !== "next-day" && <ArrowRight className="ml-2 h-4 w-4" />}</Button>
      </div>
      <Card><CardContent className="flex min-h-64 flex-col items-center justify-center gap-4 p-10 text-center">
        <CircleDollarSign className="h-10 w-10 text-muted-foreground" />
        <div><h1 className="text-xl font-bold">Fechamento ainda não sincronizado</h1><p className="text-sm text-muted-foreground">{kioskId} · {date}</p></div>
        {permissions.financial.cashClosures.resync && <Button onClick={() => void sync()} disabled={working === "sync"}>{working === "sync" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Sincronizar PDV</Button>}
      </CardContent></Card>
    </PageContainer>;
  }

  return <PageContainer variant="wide" surface className="space-y-4 pb-10">
    <CashControlNavigation crumbs={[{ label: "Fechamento do caixa", href: "/dashboard/financial/cash-closures" }, { label: data.closure.kioskName, href: `/dashboard/financial/cash-closures/${encodeURIComponent(kioskId)}` }, { label: monthLabel, href: monthHref }, { label: date.split("-").reverse().join("/") }]} />
    <PageHero
      kicker="Financeiro · Fechamento do caixa"
      title={data.closure.kioskName}
      subtitle={`Fechamento de ${date.split("-").reverse().join("/")} · ${groups.length} ${groups.length === 1 ? "operador" : "operadores"} · ${data.lines.length} ${data.lines.length === 1 ? "lançamento" : "lançamentos"}`}
      chips={<StatusPill variant={data.closure.status === "approved" ? "ok" : ["pending_review", "reopened"].includes(data.closure.status) ? "warn" : "neutral"}>{STATUS_LABEL[data.closure.status]}</StatusPill>}
      actions={<>
        <Button asChild variant="on-dark-secondary" size="md"><Link href={monthHref}><ArrowLeft className="mr-2 h-4 w-4" />Voltar ao mês</Link></Button>
        <Button variant="on-dark-secondary" size="md" onClick={() => void goToNextDay()} disabled={nextDayIsFuture || !!working} title={nextDayIsFuture ? "O próximo dia ainda não está disponível." : undefined}>{working === "next-day" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Próximo dia{working !== "next-day" && <ArrowRight className="ml-2 h-4 w-4" />}</Button>
        {permissions.financial.cashClosures.resync && <Button variant="on-dark-secondary" size="md" onClick={() => void sync()} disabled={!!working}><RefreshCw className="mr-2 h-4 w-4" />Ressincronizar</Button>}
        {editable && <Button variant="on-dark-secondary" size="md" onClick={() => void save().catch(() => undefined)} disabled={saveState === "saving" || !!working}><Save className="mr-2 h-4 w-4" />Salvar</Button>}
        {data.closure.status === "approved" && legacySharedBatchItemIds.size > 0 && permissions.financial.cashClosures.reopen && <Button variant="on-dark-secondary" size="md" onClick={() => setReasonAction({ operatorName: "todo o dia" })}><RotateCcw className="mr-2 h-4 w-4" />Reabrir dia legado</Button>}
      </>}
    />

    <CashFlowStepper current={flowStepper.current} completedThrough={flowStepper.completedThrough} />

    <div className="flex min-h-6 items-center gap-2 text-xs text-muted-foreground">
      {saveState === "dirty" && <><AlertTriangle className="h-3.5 w-3.5 text-ds-warn" />Alterações pendentes</>}
      {saveState === "saving" && <><Loader2 className="h-3.5 w-3.5 animate-spin" />Salvando automaticamente</>}
      {saveState === "saved" && <><Check className="h-3.5 w-3.5 text-ds-ok" />Salvo automaticamente</>}
      {saveState === "error" && <><AlertTriangle className="h-3.5 w-3.5 text-ds-danger" />Falha ao salvar; não feche a página</>}
      {data.closure.pdvChangedAfterApproval && <span className="rounded bg-ds-danger-bg px-2 py-1 font-semibold text-ds-danger">O PDV mudou após a aprovação</span>}
    </div>

    <div className="flex items-center gap-2.5 rounded-xl border border-ds-border bg-white px-4 py-2.5 text-[12.5px] text-ds-ink-muted">
      <LockKeyhole className="h-4 w-4 shrink-0 text-ds-ink-faint" />
      <span><strong className="text-ds-ink-2">PDV e Caixa vêm do encerramento oficial do PDV</strong> e ficam travados após a importação. O <strong className="text-ds-ink-2">Financeiro</strong> registra a conferência física separadamente.</span>
    </div>
    {data.lines.some(line => line.nativeConferenceMissing) && <p className="text-xs text-ds-ink-muted">Há canais ausentes do encerramento do PDV. Totais de origem e diferenças são parciais; a contagem humana permanece disponível para finalizar.</p>}
    {!countingSessionId && data.closure.status !== "approved" && <div className="flex items-center justify-between gap-3 rounded-xl border border-ds-alert-border bg-ds-warn-bg px-4 py-3 text-[12.5px] text-ds-alert-ink"><span>O acesso direto permite informar os valores do Caixa, mas a conferência do Financeiro e a finalização só ficam disponíveis dentro de uma sessão de contagem.</span><Button asChild size="sm" variant="outline" className="shrink-0 border-ds-alert-border bg-white"><Link href="/dashboard/financial/cash-closures/sessions/new">Abrir sessão</Link></Button></div>}

    {data.closure.source.unknownPaymentNames.length > 0 && <div className="rounded-[14px] border border-ds-alert-border bg-ds-warn-bg px-4 py-3 text-[13px] text-ds-alert-ink"><strong>Formas não mapeadas:</strong> {data.closure.source.unknownPaymentNames.join(", ")}</div>}
    <CashWithdrawalsPanel key={data.closure.id} data={data} editable={!working} initialSourceId={sourceId} />
    {data.closure.finalizedOperatorCount > 0 && <Card className="rounded-2xl border-ds-border shadow-[0_2px_10px_rgba(15,23,42,.04)]">
      <CardHeader className="pb-3"><CardTitle className="text-base">{countingSessionIds.length > 0 ? "Sessão da contagem" : "Referência do depósito"}</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">{DEPOSIT_STATUS_LABEL[data.closure.cashDeposit.status]}</p>
          <p className="text-xs text-muted-foreground">{data.depositCountEvidence?.length ? "Referência da auditoria anterior (não altera a contagem registrada): " : "Dinheiro elegível: "}{formatBRL(data.closure.cashDeposit.eligibleCents)}</p>
        </div>
        {countingSessionIds.length > 0
          ? <div className="flex flex-wrap gap-2">{countingSessionIds.map((id) => <Button key={id} asChild size="sm" variant="outline"><Link href={`/dashboard/financial/cash-closures/sessions/${id}`}>Sessão {id.slice(0, 8)}</Link></Button>)}</div>
          : depositBatchIds.length > 0
          ? <div className="flex flex-wrap gap-2">{depositBatchIds.map((batchId) => <Button key={batchId} asChild size="sm" variant="outline"><Link href={`/dashboard/financial/cash-deposits#deposit-${batchId}`}>{cashDepositBatchReferenceFromId(kioskId, batchId)}</Link></Button>)}</div>
          : <span className="text-xs text-muted-foreground">A referência aparecerá após a alocação do dinheiro.</span>}
      </CardContent>
    </Card>}

    <CashConferenceToolbar resource={conference} canObserve={!!permissions.financial?.cashClosures?.resync}>
      {permissions.financial?.cashClosures?.resync && <CashImportRepair key={closureId} closureId={closureId} operatorNames={Object.fromEntries(groups.map(group => [group.lines[0].operatorId, group.name]))} draftPending={["dirty", "saving", "error"].includes(saveState)} disabled={!!working || loading || data.closure.id !== closureId} getScope={() => JSON.stringify([latestData.current?.closure.id, draftRevision.current, conferenceViewSourceKey(latestData.current)])} beginApply={() => {
        if (repairLock.current || working || saveInFlight.current || ["dirty", "saving", "error"].includes(saveState) || latestData.current?.closure.id !== closureId) return null;
        const token = Symbol("repair"); repairLock.current = token; setWorking("repair");
        return () => { if (repairLock.current === token) { repairLock.current = null; setWorking(current => current === "repair" ? null : current); } };
      }} onRepaired={async () => { const view = readSequence.current + 1; const refreshed = await load(true); const accepted = !!refreshed && view === readSequence.current; if (accepted) conference.reload(); return accepted; }} />}
    </CashConferenceToolbar>

    {groups.length === 0 ? <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">Dia sem movimento. O fechamento zerado pode ser finalizado diretamente.</CardContent></Card> : groups.map((group) => {
      const operatorId = group.lines[0].operatorId;
      const independentRecord = data.depositCountEvidence?.find(record => record.operatorId === operatorId);
      const independentReference = currentDepositAuditReference(data, operatorId);
      const independent = !!independentRecord || group.lines.some(line => !!line.independentCountReference) || !!group.operator?.approvedDepositCountReference;
      const legacyPending = independent ? [] : legacyMissingCounts(group.lines);
      const manualLines = group.lines.filter(line => line.channel === "cash");
      const summary = summarizeCashClosureLines(manualLines);
      const missingNativeSource = summary.partial;
      const expected = summary.financeExpected;
      const financePending = summary.pending > 0;
      const difference = summary.difference;
      const initials = group.name.split(" ").slice(0, 2).map((part) => part[0]).join("");
      const interval = operatorInterval(group.lines);
      const groupResult = financePending ? null : resultText(missingNativeSource ? null : difference);
      const operatorFinalized = group.operator?.status === "approved" && (!independent || group.operator.depositCountAuditState === "current");
      const groupCashierEditable = !independent && cashierEditable && !operatorFinalized && working !== "native" && working !== "sync";
      const groupFinanceEditable = !independent && financeEditable && !operatorFinalized && working !== "native" && working !== "sync";
      return <Card key={group.key} className="overflow-hidden rounded-[18px] border-ds-border shadow-[0_2px_10px_rgba(15,23,42,.05)]">
        <CardHeader className="border-b border-ds-border px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3"><Avatar className="h-[38px] w-[38px]"><AvatarImage src={operatorAvatars[group.lines[0].operatorId]} alt={group.name} className="object-cover" /><AvatarFallback className="bg-ds-accent-soft text-xs font-black text-ds-accent-ink">{initials}</AvatarFallback></Avatar><div><CardTitle className="text-[15px] font-bold">{group.name}</CardTitle>{interval && <p className="mt-0.5 text-[11.5px] font-semibold text-ds-ink-faint">{interval}</p>}</div></div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="inline-flex h-7 items-center rounded-full bg-ds-muted px-3 font-mono text-[11.5px] font-bold text-ds-ink-muted"><span className="mr-1.5 font-sans font-semibold text-ds-ink-faint">Dinheiro · PDV{missingNativeSource ? " parcial" : ""}</span>{summary.knownSourceCount ? formatBRL(expected) : "—"}</span>
              <span className={cn("inline-flex h-7 items-center rounded-full px-3 text-[11.5px] font-extrabold", operatorFinalized ? "bg-ds-ok-bg text-ds-ok" : groupResult?.className ?? "text-ds-ink-muted", !operatorFinalized && (!groupResult || missingNativeSource ? "bg-ds-muted" : difference === 0 ? "bg-ds-ok-bg" : (difference ?? 0) > 0 ? "bg-ds-info-bg" : "bg-ds-danger-bg"))}>{group.operator?.depositCountAuditState === "stale" ? "Auditoria desatualizada" : independent && !operatorFinalized ? "Auditoria pendente" : operatorFinalized ? <><CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />Contagem finalizada</> : manualLines.length === 0 ? "Conciliação eletrônica em consulta" : !groupResult ? "Aguardando Financeiro" : missingNativeSource ? "Origem incompleta" : difference === 0 ? <><CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />Tudo confere</> : groupResult.label}</span>
              {independent && independentReference && (group.operator?.status !== "approved" || group.operator?.depositCountAuditState === "stale") && !operatorFinalized && permissions.financial?.cashClosures?.approve && <Button size="sm" data-operator-id={operatorId} data-operator-name={group.name} onClick={handleFinalizeOperator} disabled={!!working}>{group.operator?.depositCountAuditState === "stale" ? "Reconferir auditoria" : "Conferir auditoria"}</Button>}
              {!independent && groupFinanceEditable && countingSessionId && <Button size="sm" className="h-8 rounded-lg bg-ds-ok font-bold hover:bg-ds-ok" data-operator-id={operatorId} data-operator-name={group.name} onClick={handleFinalizeOperator} disabled={!!working || legacyPending.length > 0}>{working === `finalize:${operatorId}` ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />}Finalizar operador</Button>}
              {!independent && groupFinanceEditable && countingSessionId && legacyPending.length > 0 && <p role="status" className="max-w-sm text-xs text-ds-alert-ink">Auditoria legada pendente em {legacyPending.map(line => channelName(line)).join(", ")}. Os registros exigidos devem estar completos no fluxo próprio. A contagem para depósito continua independente.</p>}
              {operatorFinalized && !legacySharedBatchItemIds.has(group.operator?.cashDeposit.batchItemId ?? "") && permissions.financial.cashClosures.reopen && <Button size="sm" variant="outline" className="h-8 rounded-lg font-bold" onClick={() => setReasonAction({ operatorId, operatorName: group.name })} disabled={!!working}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />Reabrir operador</Button>}
              {group.operator?.cashDeposit.manualSplitRequired && permissions.financial?.cashDeposits?.adjust && <Button size="sm" variant="outline" className="h-8 rounded-lg border-ds-alert-border bg-ds-warn-bg font-bold text-ds-alert-ink" onClick={() => void splitOversizedDeposit(group.operator!.operatorId, group.operator!.cashDeposit.eligibleCents)} disabled={!!working}>{working === "split-deposit" && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Dividir depósito</Button>}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0!">
          <div className={cn(conferenceLayout.split, "p-4 sm:p-5")} data-testid="cash-conference-split">
            <div className={conferenceLayout.paper}><CashConferenceSheet resource={conference} operatorId={operatorId} operatorName={group.name} lines={group.lines} draftPending={["dirty", "saving", "error"].includes(saveState)} /></div>
            <div className={cn(conferenceLayout.finance, "overflow-hidden rounded-xl border border-ds-border bg-white")} data-testid="cash-financial-panel">
          {independent && <DepositCountAuditSource record={independentRecord} operator={group.operator} currentUid={firebaseUser?.uid} />}
          <div className={cn(conferenceLayout.header, "gap-3 border-b border-ds-border bg-ds-muted px-5 py-2.5 text-[9.5px] font-extrabold uppercase tracking-[.06em] text-ds-ink-faint")}><span /><span className="pl-[29px]">Canal</span><span className="text-right">PDV · esperado</span><span className="text-center">Caixa · informado</span><span className="text-center">Financeiro · conferido</span><span>Resultado</span></div>
          {group.lines.filter(line => !independent || line.channel === "cash" || isElectronicAuditChannel(line.channel)).map((line) => {
            if (isElectronicAuditChannel(line.channel)) return <ElectronicAuditRow key={line.id} channel={line.channel} audit={data.electronicChannels?.find(row => row.lineId === line.id && row.operatorId === line.operatorId && row.channel === line.channel)} />;
            const result = resultText(line.differenceCents);
            const hasReportedDifference = (line.reportedDifferenceCents ?? 0) < 0;
            const hasFinanceDifference = line.countedCents !== null && (line.differenceCents ?? 0) < 0;
            const native = !!line.nativeConference || !!line.nativeConferenceMissing;
            const automatic = isPdvAutoCountedChannel(line.channel) && !native;
            const display = cashClosureLineDisplay(line, { rawEditable: groupCashierEditable && !automatic && !native });
            const origin = cashCountOrigin(line);
            const manualPending = manualCountKeys.has(stoneManualDraftKey(data.closure.id, line.id));
            const stoneLocked = (origin.kind === "stone" || origin.kind === "stone_stale") && !manualPending;
            const countedState = stoneCountEditState(line, !!groupFinanceEditable && !automatic && !line.independentCountReference, manualPending);
            const countedLocked = countedState.locked;
            const complete = line.reportedCents !== null && line.countedCents !== null;
            return <div key={line.id} className={cn(conferenceLayout.row, "gap-3 border-b border-ds-border px-4 py-3.5 last:border-b-0", (hasReportedDifference || hasFinanceDifference || line.expectedAdjustmentNeedsReview) && "bg-ds-danger-bg")}>
              <span className={cn(conferenceLayout.marker, "h-[34px] w-[5px] rounded-full", complete && line.differenceCents === 0 ? "bg-ds-ok" : complete ? "bg-ds-danger" : "bg-ds-warn")} />
              <div className={cn(conferenceLayout.channel, "flex items-center gap-2.5 font-semibold")}><ChannelIcon line={line} /><span>{channelName(line)}{native && <span className="mt-0.5 block text-[10.5px] font-medium text-ds-ink-faint">Conferência de encerramento do PDV</span>}{line.channel === "cash" && !native && <span className="mt-0.5 block text-[10.5px] font-medium text-ds-ink-faint">{formatBRL(line.metadata.grossCashCents ?? line.calculatedExpectedCents)} recebido − {formatBRL(line.metadata.changeCents ?? 0)} troco + {formatBRL(line.metadata.supplyCents ?? 0)} suprimentos − {formatBRL(line.metadata.withdrawalCents ?? 0)} sangrias</span>}</span>{line.channel === "cash" && display.fundCents > 0 && !line.nativeConferenceMissing && <span className="text-[10.5px] font-medium text-ds-ink-muted">Fundo {formatBRL(display.fundCents)} permanece no caixa. Origem PDV {formatBRL(line.expectedCents)}; declarado {line.reportedCents === null ? "—" : formatBRL(line.reportedCents)}.</span>}{line.channel === "cash" && !native && <Popover><PopoverTrigger asChild><Button size="icon" variant="ghost" className="h-7 w-7"><Info className="h-4 w-4" /><span className="sr-only">Ver composição do dinheiro</span></Button></PopoverTrigger><PopoverContent align="start" className="w-80 space-y-2 text-sm"><p className="font-semibold">Composição do dinheiro</p><div className="flex justify-between"><span>Recebido</span><strong>{formatBRL(line.metadata.grossCashCents ?? line.calculatedExpectedCents)}</strong></div><div className="flex justify-between"><span>Troco</span><strong>- {formatBRL(line.metadata.changeCents ?? 0)}</strong></div><div className="flex justify-between"><span>Suprimentos</span><strong>+ {formatBRL(line.metadata.supplyCents ?? 0)}</strong></div><div className="flex justify-between"><span>Sangrias</span><strong>- {formatBRL(line.metadata.withdrawalCents ?? 0)}</strong></div><div className="flex justify-between border-t pt-2"><span>Calculado pelo sistema</span><strong>{formatBRL(line.calculatedExpectedCents)}</strong></div>{line.expectedAdjustedAt && <><div className="flex justify-between"><span>Ajuste manual</span><strong>{formatBRL(line.expectedAdjustmentCents)}</strong></div><p className="rounded-md bg-ds-warn-bg p-2 text-xs text-ds-alert-ink">{line.expectedAdjustmentReason}</p></>}<div className="flex justify-between border-t pt-2"><span>Esperado efetivo</span><strong>{formatBRL(line.expectedCents)}</strong></div></PopoverContent></Popover>}</div>
              <div><span className={conferenceLayout.fieldLabel}>PDV · esperado</span><div className="flex items-center justify-end gap-1.5"><div className="text-right font-mono text-sm">{display.expected === null ? "—" : formatBRL(display.expected)}</div>{line.expectedAdjustedAt && <Badge variant="outline" className={cn("h-5 rounded-full px-1.5 text-[9px]", line.expectedAdjustmentNeedsReview ? "border-ds-confirm-border bg-ds-danger-bg text-ds-danger" : "border-ds-alert-border bg-ds-warn-bg text-ds-alert-ink")}>{line.expectedAdjustmentNeedsReview ? "Revisar" : "Ajustado"}</Badge>}{expectedEditable && !operatorFinalized && !native && <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openExpectedAdjustment(line)}><Pencil className="h-3.5 w-3.5" /><span className="sr-only">Corrigir esperado de {channelName(line)}</span></Button>}</div></div>
              <div><span className={conferenceLayout.fieldLabel}>Caixa · informado</span><div className="relative"><CentsInput value={display.reported} onChange={(value) => updateLine(line.id, { reportedCents: value })} disabled={!display.reportedEditable} ariaLabel={`Valor informado pelo Caixa em ${channelName(line)} para ${group.name}`} className={cn("h-9 rounded-[10px] border-ds-border bg-ds-muted font-mono text-[13px]", (automatic || native) && "border-dashed bg-ds-muted pr-8 text-ds-ink-muted", groupCashierEditable && !automatic && !native && "border-ds-accent-soft bg-white ring-2 ring-ds-accent")} />{(automatic || native) && <LockKeyhole className="pointer-events-none absolute right-2.5 top-2.5 h-3.5 w-3.5 text-ds-ink-faint" />}{display.fundCents > 0 && !line.nativeConferenceMissing && <p className="mt-1 text-[10px] text-ds-ink-muted">{!display.reportedEditable ? "Declarado sem fundo · cálculo Coala" : `Valor editável inclui fundo; sem fundo: ${display.financeReported === null ? "—" : formatBRL(display.financeReported)} (cálculo Coala)`}</p>}</div></div>
              <div><span className={conferenceLayout.fieldLabel}>{line.independentCountReference ? "Contagem física · registrada" : "Financeiro · conferido"}</span><div className="relative"><CentsInput value={line.countedCents} onChange={(value) => updateLine(line.id, { countedCents: value })} disabled={countedLocked} ariaLabel={`Valor conferido pelo Financeiro em ${channelName(line)} para ${group.name}`} className={cn("h-9 rounded-[10px] border-ds-border bg-ds-muted font-mono text-[13px]", (automatic || stoneLocked) && "border-dashed bg-ds-muted pr-8 text-ds-ink-muted", !countedLocked && "border-ds-accent-soft bg-white ring-2 ring-ds-accent")} />{(automatic || stoneLocked) && <LockKeyhole className="pointer-events-none absolute right-2.5 top-2.5 h-3.5 w-3.5 text-ds-ink-faint" />}</div><StoneCountSource line={line} manualPending={manualPending} canOverride={!line.independentCountReference && countedState.canAssume && !working} onManualOverride={() => beginManualCount(line.id)} /></div>
              <div className={conferenceLayout.result}><strong className={cn("inline-flex min-h-7 items-center rounded-full px-3 text-[11.5px] font-extrabold", line.reportedCents === null || line.countedCents === null ? "bg-ds-muted text-ds-ink-muted" : line.differenceCents === 0 ? "bg-ds-ok-bg text-ds-ok" : (line.differenceCents ?? 0) > 0 ? "bg-ds-info-bg text-ds-info" : "bg-ds-danger-bg text-ds-danger")}>{line.nativeConferenceMissing ? "Origem ausente no PDV" : line.reportedCents === null ? "Caixa não informou" : line.countedCents === null ? "Aguardando Financeiro" : automatic ? <><CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />Conferido</> : result.label}</strong>{hasReportedDifference && <p className="mt-1 text-[10.5px] text-ds-ink-muted">Caixa × PDV: {differenceLabel(line.reportedDifferenceCents)}</p>}{line.conferenceDifferenceCents !== null && line.conferenceDifferenceCents !== 0 && <p className="text-[10.5px] text-ds-ink-muted">Financeiro × Caixa: {differenceLabel(line.conferenceDifferenceCents)}</p>}</div>
              {line.note && <p className={cn(conferenceLayout.note, "text-xs text-ds-ink-muted")}>Justificativa registrada: {line.note}</p>}
            </div>;
          })}
            </div>
          </div>
        </CardContent>
      </Card>;
    })}

    {requiresSeniorApproval && <div className="flex items-start gap-3 rounded-[14px] border border-ds-confirm-border bg-ds-danger-bg px-4 py-3 text-[13px] leading-5 text-ds-confirm-ink"><AlertTriangle className="mt-0.5 h-[18px] w-[18px] shrink-0" /><span><strong>Finalização sênior necessária.</strong> Uma diferença entre PDV, Caixa e Financeiro ultrapassa {formatBRL(seniorDivergenceCents)}; a finalização exige também permissão de reabertura.</span></div>}

    <Card className="overflow-hidden border-0 bg-ds-neutral text-white shadow-[0_14px_34px_-12px_rgba(0,0,0,.5)]"><CardContent className="grid items-stretch p-0! sm:grid-cols-3 lg:grid-cols-[1.3fr_1fr_1fr_1fr_.9fr_.9fr]">
      <SummaryMetric label={liveSummary.partial ? "Dinheiro · PDV parcial" : "Dinheiro · PDV"} value={liveSummary.partial && !liveSummary.knownSourceCount ? "—" : formatBRL(liveSummary.financeExpected)} note={liveSummary.fundCents ? `Origem bruta: ${formatBRL(liveSummary.expected)}` : undefined} prominent />
      <SummaryMetric label={liveSummary.partial ? "Informado Caixa parcial" : "Informado Caixa"} value={liveSummary.unreported > 0 || (liveSummary.partial && !liveSummary.knownSourceCount) ? "—" : formatBRL(liveSummary.financeReported)} note={liveSummary.fundCents ? `Declarado sem fundo · cálculo Coala. Origem: ${liveSummary.unreported ? "—" : formatBRL(liveSummary.reported)}` : undefined} />
      <SummaryMetric label="Dinheiro · Financeiro" value={liveSummary.pending > 0 ? "—" : formatBRL(liveSummary.counted)} />
      <SummaryMetric label="Diferença final" value={liveSummary.partial ? "Comparação parcial" : liveSummary.pending ? "—" : differenceLabel(liveSummary.difference)} valueClass={liveSummary.difference === null ? "text-ds-ink-muted" : resultText(liveSummary.difference).className} />
      <SummaryMetric label="A informar Caixa" value={String(liveSummary.unreported)} note={liveSummary.sourceMissing ? `${liveSummary.sourceMissing} sem declaração na origem` : undefined} valueClass={liveSummary.unreported ? "text-ds-warn" : "text-ds-ok"} />
      <SummaryMetric label="A conferir Financeiro" value={String(liveSummary.pending)} valueClass={liveSummary.pending ? "text-ds-warn" : "text-ds-ok"} />
    </CardContent></Card>

    <Dialog open={expectedLine !== null} onOpenChange={(open) => { if (!open) { setExpectedLineId(null); setExpectedReason(""); } }}>
      <DialogContent className="rounded-[20px] sm:max-w-[500px]">
        <DialogHeader><DialogTitle>Corrigir esperado do PDV</DialogTitle><DialogDescription>O valor corrigido passa a ser usado nas comparações. A composição importada permanece preservada para auditoria.</DialogDescription></DialogHeader>
        {expectedLine && <div className="space-y-4">
          <div className="rounded-xl border border-ds-border bg-ds-muted p-3 text-sm">
            <div className="flex justify-between"><span>Calculado pelo sistema</span><strong>{formatBRL(expectedLine.calculatedExpectedCents)}</strong></div>
            {expectedLine.expectedAdjustedAt && <div className="mt-1 flex justify-between"><span>Ajuste atual</span><strong>{formatBRL(expectedLine.expectedAdjustmentCents)}</strong></div>}
          </div>
          <div><p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-ds-ink-muted">Novo esperado</p><CentsInput value={expectedCorrectionCents} onChange={setExpectedCorrectionCents} ariaLabel={`Novo esperado para ${channelName(expectedLine)}`} /></div>
          <div><p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-ds-ink-muted">Justificativa</p><Textarea value={expectedReason} onChange={(event) => setExpectedReason(event.target.value)} placeholder="Explique a divergência identificada na base do PDV" /></div>
          {expectedLine.expectedAdjustmentNeedsReview && <div className="rounded-lg border border-ds-confirm-border bg-ds-danger-bg p-3 text-xs text-ds-confirm-ink">A composição do PDV mudou após o ajuste. Confirme novamente o valor corrigido ou restaure o cálculo atualizado.</div>}
        </div>}
        <DialogFooter className="gap-2 sm:justify-between">
          <div>{expectedLine?.expectedAdjustedAt && <Button variant="outline" onClick={() => void restoreExpectedCalculation()} disabled={expectedReason.trim().length < 3 || !!working}>Restaurar cálculo do PDV</Button>}</div>
          <div className="flex gap-2"><Button variant="outline" onClick={() => setExpectedLineId(null)}>Cancelar</Button><Button onClick={() => void saveExpectedAdjustment()} disabled={expectedReason.trim().length < 3 || expectedCorrectionCents === null || expectedCorrectionCents === expectedLine?.expectedCents || !!working}>{working === "expected-adjustment" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar correção</Button></div>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog open={reasonAction !== null} onOpenChange={(open) => { if (!open) { setReasonAction(null); setReason(""); } }}>
      <DialogContent className="rounded-[20px] sm:max-w-[460px]">
        <DialogHeader><DialogTitle>Reabrir contagem de {reasonAction?.operatorName}</DialogTitle><DialogDescription>{countingSessionId
          ? "Os malotes ativos sairão de Depósitos e a sessão inteira voltará para a contagem. As quantidades físicas ficarão preservadas para recomposição; se já houver boleto emitido, não será possível reabrir."
          : "A reabertura libera apenas este operador para alterações e exige justificativa. Valores bancários existentes seguem o tratamento auditado do fluxo legado."}</DialogDescription></DialogHeader>
        <Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Motivo obrigatório" />
        <DialogFooter><Button variant="outline" onClick={() => setReasonAction(null)}>Cancelar</Button><Button onClick={() => void runReasonAction()} disabled={reason.trim().length < 3 || !!working}>{working && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </PageContainer>;
}

function SummaryMetric({ label, value, note, valueClass, prominent = false }: { label: string; value: string; note?: string; valueClass?: string; prominent?: boolean }) {
  return <div className="flex min-w-0 flex-col justify-center border-ds-border px-5 py-4 text-left sm:border-l sm:first:border-l-0"><p className="text-[9.5px] font-extrabold uppercase tracking-[.06em] text-ds-ink-muted">{label}</p><p className={cn("mt-1 whitespace-nowrap font-mono text-[16px] font-extrabold", prominent && "text-xl", valueClass)}>{value}</p>{note && <p className="mt-1 text-[10px] text-ds-ink-muted">{note}</p>}</div>;
}
