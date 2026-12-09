"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { cn } from "@/lib/utils";
import { ArrowLeft } from "lucide-react";
import { PersonAvatar } from "@/components/patterns/person-avatar";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { LiftRow } from "@/components/patterns/lift-row";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { useDP } from "@/components/dp-context";

import type { PayrollReadiness } from "../time-bank/payroll-readiness";
import { PayrollFinancePanel } from "./payroll-finance-panel";
import { CLOSING_PHASES, type ClosingPhase } from "./closing-progress";
import { closingStageStep, groupByClosingStage } from "./closing-stages";
import type { ClosurePerson } from "./closure-core";
import { rosterReasons } from "./closure-roster";
import { ClosureAlertsPanel } from "./closure-alerts-panel";
import { ClosureOrganizationCheck } from "./closure-organization-check";
import { ClosingPackageCard } from "./closing-package-card";
import { ClosingPackageFiles } from "./closing-package-files";
import { saveFile } from "@/features/dp/rep-p/marking-ui";
import { MirrorCard } from "./mirror-card";
import { ADJUSTMENT_KIND_LABELS, ADJUSTMENT_STATUS_LABELS } from "./types";
import { belongsToTimeClosureRoster } from "@/lib/hr/employment-relationship";
import { ClosurePersonTrail } from "./closure-person-trail";
import { alertsByPerson, closureMonthEnded, firstPersonToOpen, hasSomethingToTreat, type ClosurePersonFlags, type ServerAlertsResponse } from "./closure-person-record-model";
import { ClosureSidebar, type ClosureSidebarGroup } from "./closure-sidebar";
import { closureReadScopeKey, currentClosureRead, type ScopedClosureRead } from "./closure-read-scope";
import { ClosureYearOverview, competenceLabel, pendingOfPerson, useOrganizationOf, NO_ORGANIZATION } from "./closure-year-overview";
import type { OrganizationOverview } from "./organization-overview";
import { daysLabel, organizationBlocked, organizationLabel, organizationOptions } from "./organization-screen-model";
import { PayrollMacroStages, type PayrollMacroStage } from "../payroll-cycle/payroll-macro-stages";
import { RegionalPayrollSection } from "../payroll-cycle/regional-payroll-section";
import type { PermissionSet } from "@/types";

type ClosureView = {
  status: "open" | "closed"; version: number; closedAt: string | null; closedBy: string | null; manifestHash: string | null;
  changes: { added: string[]; changed: string[]; removed: string[] } | null;
  reopenings: Array<{ at: string; by: string; reason: string; fromVersion: number }>;
};
type ClosingSummary = {
  canReadFinance?: boolean; canWriteFinance?: boolean;
  /** Versão do fechamento a que o acompanhamento se refere. */
  closure?: { status: string; version: number } | null;
  counts: { total: number; closed: number; pending: number; overdue: number };
  people: Array<{ uid: string; name: string | null; phase?: ClosingPhase; released?: boolean; closureVersion?: number; awaitingOrganization?: boolean; status: "closed" | "pending"; packageStatus: string; sentAt: string | null; closedAt: string | null; overdue: boolean }>;
  overdue: Array<{ uid: string; name: string | null; status: string; sentAt: string | null }>;
  finalization: { at: string; by: string; people?: number; signed?: number } | null;
};
type ClosurePayload = {
  competence: string; closure: ClosureView | null; people: ClosurePerson[]; pending: { adjustments: number; absences: number; shiftSwaps: number };
  counts: { adjustments: number; absences: number; shiftSwaps: number }; truncated: boolean; can: { close: boolean; reopen: boolean };
  /** Chave do fechamento por organização no servidor. */
  organizationEnabled?: boolean;
};

const ABSENCE_STATUS: Record<string, string> = { submitted: "Enviada", in_review: "Em análise", adjustments_requested: "Ajustes pedidos", approved: "Aprovada", rejected: "Recusada", cancelled: "Cancelada" };
const SHIFT_SWAP_STATUS: Record<string, string> = { pending: "Pendente", awaiting_dp: "Aguardando DP", accepted: "Aprovada", rejected: "Recusada", cancelled: "Cancelada", stale: "Não aplicada" };
const dateBR = (value: string) => value.slice(0, 10).split("-").reverse().join("/");
const timeOf = (value: string) => value.slice(11, 16);
const whenBR = (value: string | null) => value ? `${dateBR(value)} ${timeOf(value)}` : "—";
function previousCompetence() {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return date.toISOString().slice(0, 7);
}

/** Fechamento do ponto por competência: declaração por pessoa, bloqueio com pedido pendente, versão e reabertura. */

export function CompetenceClosureSection({ firebaseUser, people, payrollGrants }: { firebaseUser: FirebaseUser | null; people: Array<{ id: string; email?: string | null; username?: string; avatarUrl?: string; color?: string; jobRoleName?: string; employmentRelationshipType?: string | null; unitId?: string | null; employerUnitId?: string | null }>; payrollGrants?: NonNullable<PermissionSet["dp"]["payroll"]>; }) {
  const [competence, setCompetence] = useState(previousCompetence);
  const [activeStage, setActiveStage] = useState<PayrollMacroStage>("point");
  const [payrollVisited, setPayrollVisited] = useState(false);
  const [cycleStatus, setCycleStatus] = useState<string | null>(null);
  // Visão geral do ano (cards por mês) até o usuário abrir uma competência.
  const [detailOpen, setDetailOpen] = useState(false);
  const organizationOf = useOrganizationOf(people);
  const [sidebarQuery, setSidebarQuery] = useState("");
  const [progressFilter, setProgressFilter] = useState<ClosingPhase | "">("");
  const [orgName, setOrgName] = useState<string | null>(null);
  const [data, setData] = useState<ClosurePayload | null>(null);
  const loadEpoch = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"close" | "reopen" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<ClosurePerson | null>(null);
  const [packagesKey, setPackagesKey] = useState(0);
  const [summaryRead, setSummaryRead] = useState<ScopedClosureRead<ClosingSummary> | null>(null);
  const summaryRequest = useRef(0);
  const releasedInPanel = useRef(false);
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  // Conferência antes de fechar: vale só para o mês e a organização em que foi aberta.
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  // Fechamento por organização: a equipe, a situação e os dias de cada pessoa vêm do servidor, resolvidos pela data.
  const { units, unitOrganizations } = useDP();
  const [overviewState, setOverviewState] = useState<{ competence: string; value: OrganizationOverview | null; error: string } | null>(null);
  const [overviewRevision, setOverviewRevision] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const loadedOverview = overviewState?.competence === competence ? overviewState : null;
  const wantsOverview = Boolean(detailOpen && data?.competence === competence && data.organizationEnabled);
  const orgMode = wantsOverview && loadedOverview?.value?.mode === "organization";
  const overview = orgMode ? loadedOverview!.value : null;
  const organizationList = organizationOptions(overview, (key) => organizationLabel(key, units, unitOrganizations));
  const activeOption = orgMode ? organizationList.find((item) => item.label === orgName) ?? organizationList[0] ?? null : null;
  const current = activeOption?.organization ?? null;
  const memberOf = (uid: string) => current?.people.find((item) => item.uid === uid);
  const directoryTeam = people.filter((person) => belongsToTimeClosureRoster(person.employmentRelationshipType));
  const team = detailOpen ? (data?.people ?? []).map((person) => ({ id: person.uid, username: person.name ?? undefined })) : directoryTeam;
  const names = new Map([...people.map((person) => [person.id, person.username ?? "Responsável"] as const),
    ...(data?.people ?? []).map((person) => [person.uid, person.name ?? "Responsável"] as const)]);
  const orgOptions = (() => {
    const counts = new Map<string, number>();
    for (const member of team) counts.set(organizationOf(member.id), (counts.get(organizationOf(member.id)) ?? 0) + 1);
    if (detailOpen && orgName && !counts.has(orgName)) counts.set(orgName, 0);
    return [...counts.entries()].sort(([left], [right]) => (left === NO_ORGANIZATION ? 1 : right === NO_ORGANIZATION ? -1 : left.localeCompare(right, "pt-BR")));
  })();
  const activeOrg = orgMode ? activeOption?.label ?? null : orgOptions.some(([name]) => name === orgName) ? orgName : (orgOptions[0]?.[0] ?? null);
  const contextOption = organizationOptions(loadedOverview?.value ?? null, (key) => organizationLabel(key, units, unitOrganizations))
    .find((item) => item.label === activeOrg);
  const contextOrganization = current ?? contextOption?.organization ?? null;
  const regionContext = data?.competence === competence && contextOrganization ? {
    organizationKey: contextOrganization.key, name: activeOrg ?? organizationLabel(contextOrganization.key, units, unitOrganizations),
    status: (orgMode ? contextOrganization.status : data.closure?.status === "closed" ? "closed" : "open") as "open" | "closed",
    closureVersion: (orgMode ? contextOrganization.version : data.closure?.version) ?? 0,
    personCount: contextOrganization.people.length, cycleId: null,
  } : null;
  const orgTeam: Array<{ id: string; username?: string }> = orgMode ? (current?.people ?? []).map((person) => ({ id: person.uid, username: person.name ?? undefined }))
    : team.filter((member) => organizationOf(member.id) === activeOrg);
  const organizationQuery = current ? `&organizationKey=${encodeURIComponent(current.key)}` : "";
  const switchOptions = orgMode ? organizationList.map((item) => item.label) : orgOptions.map(([name]) => name);
  const nameOf = (uid: string | null) => uid ? names.get(uid) ?? "Responsável" : "—";
  const request = useCallback(<T,>(input: string, init: { method?: string; json?: unknown; fallbackError: string }) =>
    authenticatedApiRequest<T>(input, { ...init, getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null) }), [firebaseUser]);

  const load = useCallback(async () => {
    const expected = ++loadEpoch.current;
    if (!detailOpen) return;
    setError(null);
    setData(null);
    // A separação por organização é relida junto: situação e versão antigas não ficam na tela depois de uma ação.
    setOverviewState(null);
    try {
      const result = await request<ClosurePayload>(`/api/dp/time-recording/closures?competence=${competence}`, { fallbackError: "Não foi possível carregar o fechamento." });
      if (expected === loadEpoch.current) setData(result);
    } catch (cause) {
      if (expected === loadEpoch.current) setError(errorMessageOf(cause, "Não foi possível carregar o fechamento."));
    }
  }, [competence, detailOpen, request]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!wantsOverview) return;
    let active = true;
    request<OrganizationOverview>(`/api/dp/time-recording/closures?competence=${competence}&organizations=1`, { fallbackError: "Não foi possível separar o mês por organização." })
      .then((value) => { if (active) setOverviewState({ competence, value, error: "" }); })
      .catch((cause) => { if (active) setOverviewState({ competence, value: null, error: errorMessageOf(cause, "Não foi possível separar o mês por organização.") }); });
    return () => { active = false; };
  }, [wantsOverview, competence, overviewRevision, data, request]);
  const reloadOverview = useCallback(() => setOverviewRevision((value) => value + 1), []);

  // Alertas que travam, calculados pelo servidor. Só existem com o mês terminado e aberto; uma leitura por abertura
  // do mês e outra depois de cada decisão num dia. Sem resposta, a tela não afirma o que trava.
  const [alertsState, setAlertsState] = useState<{ competence: string; revision: number; response: ServerAlertsResponse | null } | null>(null);
  const [alertsRevision, setAlertsRevision] = useState(0);
  const openCompetence = detailOpen && data?.competence === competence && data.closure?.status !== "closed" && !(orgMode && current?.status === "closed");
  const monthEnded = closureMonthEnded(competence, new Date());
  useEffect(() => {
    if (!openCompetence || !monthEnded) return;
    let active = true;
    request<ServerAlertsResponse>(`/api/dp/time-recording/closures?competence=${competence}&alerts=1`, { fallbackError: "Não foi possível conferir os alertas." })
      .then((response) => { if (active) setAlertsState({ competence, revision: alertsRevision, response }); })
      .catch(() => { if (active) setAlertsState({ competence, revision: alertsRevision, response: null }); });
    return () => { active = false; };
  }, [openCompetence, monthEnded, competence, alertsRevision, request]);
  const alertsSettled = !monthEnded || alertsState?.competence === competence;
  const monthAlertsOf = useMemo(() => alertsByPerson(openCompetence && alertsState?.competence === competence && alertsState.revision === alertsRevision
    // Por organização, alerta fora do alcance de quem consulta é de outra organização e não apaga os desta.
    ? orgMode && alertsState.response ? { ...alertsState.response, pendingOutsideScope: 0 } : alertsState.response : null),
    [openCompetence, alertsState, alertsRevision, competence, orgMode]);
  const alertsOf = (uid: string) => {
    const list = monthAlertsOf(uid);
    if (!orgMode || !list) return list;
    const days = new Set(memberOf(uid)?.days ?? []);
    return list.filter((alert) => days.has(alert.date));
  };
  const refreshAfterDecision = useCallback(() => {
    request<ClosurePayload>(`/api/dp/time-recording/closures?competence=${competence}`, { fallbackError: "Não foi possível atualizar o fechamento." })
      .then((value) => { setData((previous) => previous?.competence === value.competence ? value : previous); setAlertsRevision((revision) => revision + 1); })
      .catch((cause) => setError(errorMessageOf(cause, "Não foi possível atualizar o fechamento.")));
  }, [competence, request]);
  const closedVersion = orgMode ? (current?.status === "closed" ? current.version : null)
    : data?.competence === competence && data.closure?.status === "closed" ? data.closure.version : null;
  const readScopeKey = closureReadScopeKey(competence, orgMode ? current?.key ?? null : null, closedVersion);
  const visibleSummaryRead = currentClosureRead(summaryRead, readScopeKey);
  const summary = visibleSummaryRead?.value ?? null;
  const summaryError = visibleSummaryRead?.error ?? null;
  const summaryLoading = visibleSummaryRead?.loading ?? false;
  const individualByUid = new Map((summary?.people ?? []).map((person) => [person.uid, person]));
  const [payrollRead, setPayrollRead] = useState<ScopedClosureRead<PayrollReadiness> | null>(null);
  const [retryError, setRetryError] = useState("");
  const [bankReload, setBankReload] = useState(0);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [payrollRevision, setPayrollRevision] = useState(0);
  const refreshPayroll = useCallback(() => setPayrollRevision((revision) => revision + 1), []);
  const visiblePayrollRead = currentClosureRead(payrollRead, readScopeKey);
  const payroll = visiblePayrollRead?.value ?? null;
  const payrollError = visiblePayrollRead?.error ?? "";
  const currentPayroll = payroll?.competence === competence && payroll.version === closedVersion ? payroll : null;
  useEffect(() => {
    let active = true;
    setPayrollRead(readScopeKey ? { scopeKey: readScopeKey, value: null, error: null, loading: true } : null);
    if (closedVersion && readScopeKey) {
      request<PayrollReadiness>(`/api/dp/time-recording/closures?competence=${competence}&payroll=1${organizationQuery}`, { fallbackError: "Não foi possível conferir as apurações." })
        .then((value) => {
          if (!active) return;
          if (value.competence !== competence || value.version !== closedVersion || !value.version) throw new Error("O fechamento mudou. Abra a competência novamente.");
          setPayrollRead({ scopeKey: readScopeKey, value, error: null, loading: false });
        }).catch((cause) => { if (active) setPayrollRead({ scopeKey: readScopeKey, value: null, error: errorMessageOf(cause, "Falha ao conferir a folha."), loading: false }); });
    }
    return () => { active = false; };
  }, [closedVersion, competence, organizationQuery, payrollRevision, readScopeKey, request]);

  async function downloadAccountantList() {
    setListing(true); setRetryError("");
    try {
      const blob = await authenticatedApiRequest<Blob>(`/api/dp/time-recording/closing-packages/accountant?competence=${competence}${organizationQuery}`,
        { getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null), responseType: "blob", fallbackError: "Não foi possível gerar a lista do contador." });
      saveFile(new File([blob], `lancamentos-folha-${competence}.pdf`, { type: blob.type }));
    } catch (cause) {
      setRetryError(errorMessageOf(cause, "Não foi possível gerar a lista do contador."));
    } finally { setListing(false); }
  }
  async function retryCalculation(uid: string) {
    if (!closedVersion) return;
    setRetrying(uid); setRetryError("");
    try {
      await request("/api/dp/time-recording/time-bank", { method: "POST", json: {
        action: "retry_calculation", competence, expectedVersion: individualByUid.get(uid)?.closureVersion ?? closedVersion, employeeUid: uid,
      }, fallbackError: "Não foi possível apurar esta pessoa." });
      setBankReload((revision) => revision + 1);
    } catch (cause) {
      setRetryError(errorMessageOf(cause, "Não foi possível apurar esta pessoa."));
    } finally { setRetrying(null); refreshPayroll(); }
  }

  const loadSummary = useCallback(async () => {
    const generation = ++summaryRequest.current;
    setSummaryRead(readScopeKey ? { scopeKey: readScopeKey, value: null, error: null, loading: true } : null);
    if (!closedVersion || !readScopeKey) return;
    try {
      const result = await request<ClosingSummary>(`/api/dp/time-recording/closing-progress?competence=${competence}${organizationQuery}`, { fallbackError: "Não foi possível ler os pacotes." });
      if (result.closure?.version != null && result.closure.version !== closedVersion) throw new Error("O fechamento mudou. Abra a competência novamente.");
      if (generation === summaryRequest.current) setSummaryRead({ scopeKey: readScopeKey, value: result, error: null, loading: false });
    } catch (cause) { if (generation === summaryRequest.current) setSummaryRead({ scopeKey: readScopeKey, value: null, error: errorMessageOf(cause, "Não foi possível consultar o acompanhamento."), loading: false }); }
  }, [closedVersion, competence, organizationQuery, readScopeKey, request]);
  useEffect(() => { void loadSummary(); }, [loadSummary, packagesKey]);

  async function act(kind: "close" | "reopen") {
    if (!data) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      if (orgMode) {
        if (!current || !overview) return;
        if (kind === "close") {
          const result = await request<{ timeBank?: { failures: unknown[] } }>("/api/dp/time-recording/closures", { method: "POST",
            json: { action: "closeOrganization", competence, organizationKey: current.key, expectedVersion: overview.organizationVersion }, fallbackError: "Não foi possível fechar a organização." });
          if (result.timeBank?.failures.length) setNotice(`Fechada. A apuração falhou para ${result.timeBank.failures.length} pessoa(s): repita na apuração para a folha.`);
        } else {
          const result = await request<{ cancellations?: { requested: number; cancelled: number; failed: number } }>(`/api/dp/time-recording/closures/${competence}`, { method: "PATCH",
            json: { action: "reopen", organizationKey: current.key, expectedVersion: current.version, reason: reason.trim() }, fallbackError: "Não foi possível reabrir a organização." });
          const sends = result.cancellations;
          if (sends?.requested) setNotice(`${sends.cancelled} de ${sends.requested} envio(s) sem assinatura cancelado(s).${sends.requested > sends.cancelled ? " Os demais são conferidos de novo pela rotina de hora em hora; assinado ou recusado é mantido." : ""}`);
          setReason("");
        }
      } else if (kind === "close") {
        await request("/api/dp/time-recording/closures", { method: "POST", json: { competence, expectedVersion: data.closure?.version ?? 0 }, fallbackError: "Não foi possível fechar a competência." });
      } else {
        await request(`/api/dp/time-recording/closures/${competence}`, { method: "PATCH", json: { action: "reopen", expectedVersion: data.closure?.version, reason: reason.trim() }, fallbackError: "Não foi possível reabrir a competência." });
        setReason("");
      }
      setConfirming(null);
      void load();
    } catch (cause) {
      setActionError(errorMessageOf(cause, kind === "close" ? "Não foi possível fechar a competência." : "Não foi possível reabrir a competência."));
    } finally {
      setBusy(false);
    }
  }

  function requestClose() {
    setActionError(null);
    const alerts = alertsState?.competence === competence && alertsState.revision === alertsRevision ? alertsState.response : null;
    if (!closed && alerts && !alerts.pendingOutsideScope && !alerts.alerts.some((alert) =>
      !alert.decision && (!orgMode || memberOf(alert.employeeUid)?.days.includes(alert.date)))) {
      void act("close");
    } else {
      setConfirming("close");
    }
  }

  const closed = orgMode ? current?.status === "closed" : data?.closure?.status === "closed";
  /** O que vale para a pessoa: por organização, o resultado só existe com todas as organizações dela fechadas. */
  const closedFor = (uid: string) => closed && !(orgMode && memberOf(uid)?.awaiting);
  const emptyPerson = (uid: string, name: string | null): ClosurePerson => ({ uid, name, adjustments: [], absences: [], shiftSwaps: [] });
  const sortedTeam = [...orgTeam].sort((left, right) => (left.username ?? "").localeCompare(right.username ?? "", "pt-BR"));
  const recordOf = (uid: string) => data?.people.find((item) => item.uid === uid);
  const flagsOf = (uid: string): ClosurePersonFlags => {
    const record = recordOf(uid);
    return { requests: orgMode ? memberOf(uid)?.pending ?? 0 : record ? pendingOfPerson(record) : 0, alerts: alertsOf(uid)?.filter((item) => !item.released).length ?? null,
      automaticAbsences: record?.absences.filter((item) => item.automatic && item.effect !== "excused_absence").length ?? 0 };
  };
  const openPerson = (uid: string) => { setCheckingKey(null); setSelected(recordOf(uid) ?? emptyPerson(uid, orgTeam.find((item) => item.id === uid)?.username ?? null)); };
  const orgPeople = (data?.people ?? []).filter((person) => orgMode ? Boolean(memberOf(person.uid)) : organizationOf(person.uid) === activeOrg);
  const orgPending = orgMode ? (current?.people ?? []).reduce((sum, person) => sum + person.pending, 0) : orgPeople.reduce((sum, person) => sum + pendingOfPerson(person), 0);
  // Só agrupa com o acompanhamento da mesma versão do fechamento que está na tela.
  const stagedSummary = closed && summary?.closure?.version === closedVersion ? summary : null;
  const sidebarGroups: ClosureSidebarGroup[] = (() => {
    if (!detailOpen) {
      return [{ organization: "", people: orgOptions.map(([name, count]) => ({
        key: name, name, pending: 0, meta: String(count), detail: `${count} ${count === 1 ? "pessoa" : "pessoas"} no fechamento`, selected: name === activeOrg,
        onClick: () => setOrgName(name),
      })) }];
    }
    if (activeStage !== "point") {
      return [{ organization: "", people: switchOptions.map((name) => ({ key: name, name, pending: 0, meta: "",
        detail: "Regional desta competência", selected: name === activeOrg,
        onClick: () => { setOrgName(name); setSelected(null); setConfirming(null); setActionError(null); setNotice(null); setCycleStatus(null); },
      })) }];
    }
    const query = sidebarQuery.trim().toLocaleLowerCase("pt-BR");
    const members = sortedTeam.filter((member) => !query || (member.username ?? "").toLocaleLowerCase("pt-BR").includes(query)).map((member) => {
      const name = member.username ?? "Sem nome";
      const record = data?.people.find((item) => item.uid === member.id);
      return { key: member.id, name, pending: orgMode ? memberOf(member.id)?.pending ?? 0 : record ? pendingOfPerson(record) : 0, selected: selected?.uid === member.id,
        flags: openCompetence ? flagsOf(member.id) : undefined,
        detail: record ? `${record.adjustments.length} ajustes · ${record.absences.length} ausências · ${record.shiftSwaps.length} trocas` : "Sem pedidos no mês",
        onClick: () => { setCheckingKey(null); setSelected(record ?? emptyPerson(member.id, name)); } };
    });
    if (!members.length) return [];
    // Mês fechado: a lista segue a etapa de cada pessoa. Sem resposta do acompanhamento, continua por organização.
    if (stagedSummary) {
      return groupByClosingStage(members, (member) => individualByUid.get(member.key)?.phase, (member) => individualByUid.get(member.key)?.released).map((group) => ({
        organization: group.stage.title,
        people: group.people.map((member) => {
          const phase = individualByUid.get(member.key)?.phase;
          return { ...member, pending: phase === "signed" ? 0 : 1, meta: phase === "signed" ? "ok" : "", detail: phase ? CLOSING_PHASES[phase] : "Situação não informada" };
        }),
      }));
    }
    return [{ organization: activeOrg ?? NO_ORGANIZATION, people: members }];
  })();
  const sidebarTotal = sidebarGroups.reduce((sum, group) => sum + group.people.length, 0);
  const sidebarClear = sidebarGroups.reduce((sum, group) => sum + group.people.filter((person) => person.flags ? !hasSomethingToTreat(person.flags) : !person.pending).length, 0);
  const alertsKnown = sortedTeam.every((member) => flagsOf(member.id).alerts !== null);
  const orgAlertDays = openCompetence ? sortedTeam.reduce((sum, member) => sum + (flagsOf(member.id).alerts ?? 0), 0) : 0;
  // O fechamento é de todas as organizações: alerta de qualquer uma o trava.
  const otherAlertDays = openCompetence && !orgMode ? (data?.people ?? []).filter((item) => !orgTeam.some((member) => member.id === item.uid))
    .reduce((sum, item) => sum + (alertsOf(item.uid)?.filter((alert) => !alert.released).length ?? 0), 0) : 0;
  // Mês aberto abre direto numa pessoa, uma vez por mês e organização; "Visão da organização" volta e não reabre.
  const autoKey = openCompetence && (!wantsOverview || orgMode) && activeOrg && sortedTeam.length ? `${competence}/${activeOrg}` : null;
  const opening = autoKey !== null && openedFor !== autoKey;
  const autoTarget = opening && alertsSettled ? firstPersonToOpen(sortedTeam.map((member) => ({ uid: member.id, flags: flagsOf(member.id) }))) : null;
  useEffect(() => {
    if (!autoKey || !autoTarget) return;
    setOpenedFor(autoKey);
    // Quem já escolheu uma pessoa enquanto os alertas carregavam não é trocado.
    const target = recordOf(autoTarget) ?? emptyPerson(autoTarget, sortedTeam.find((item) => item.id === autoTarget)?.username ?? null);
    setSelected((current) => current ?? target);
  }, [autoKey, autoTarget]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocked = orgMode ? Boolean(data?.truncated || !current || organizationBlocked(current, overview?.inconsistent.length ?? 0))
    : Boolean(data && (data.pending.adjustments || data.pending.absences || data.pending.shiftSwaps || data.truncated));
  const monthPending = orgMode ? current?.pending : data?.pending;
  const checkKey = `${competence}/${orgMode ? activeOrg : "*"}`;
  const checking = Boolean(detailOpen && data && !closed && checkingKey === checkKey);
  const closeButtonLabel = orgMode ? `Fechar o mês · ${activeOrg ?? "a organização"}` : "Fechar o mês (todas as organizações)";
  return (
    <div className="space-y-3">
    {detailOpen ? <div className="flex flex-wrap items-center gap-3">
      <Button variant="ds-secondary" size="sm" onClick={() => { setCheckingKey(null); setDetailOpen(false); setData(null); setSelected(null); setActionError(null); setConfirming(null); setAlertsState(null); setOpenedFor(null); setActiveStage("point"); setPayrollVisited(false); setCycleStatus(null); }}><ArrowLeft aria-hidden="true" className="h-4 w-4" />Todos os meses</Button>
      <h2 className="text-lg font-black text-ds-ink">{competenceLabel(competence)}</h2>
      {data?.competence === competence && (!wantsOverview || loadedOverview?.value) ? <StatusPill variant={closed ? "ok" : "neutral"}>{closed ? `Ponto fechado · versão ${closedVersion}` : data.closure?.reopenings?.length ? "Ponto reaberto" : "Ponto aberto"}</StatusPill> : <StatusPill variant="neutral">Consultando Ponto</StatusPill>}
    </div> : null}
    {detailOpen ? <PayrollMacroStages active={activeStage} onChange={(stage) => { setActiveStage(stage); if (stage !== "point") setPayrollVisited(true); }} canPoint
      pointStatus={!data || wantsOverview && !loadedOverview?.value ? "loading" : closed ? "closed" : "open"}
      payrollBlocked={regionContext?.status !== "closed"} cycleStatus={cycleStatus} /> : null}
    <div className="flex flex-col gap-[14px] lg:flex-row lg:items-start">
    <ClosureSidebar mode={detailOpen && activeStage === "point" ? "people" : "organizations"} title={detailOpen ? activeOrg ?? "Fechamento" : "Fechamento · DP"} subtitle={detailOpen ? competenceLabel(competence) : "Organizações"}
      groups={sidebarGroups} query={sidebarQuery} onQueryChange={setSidebarQuery} showBack={detailOpen} compactMobile={detailOpen}
      onBack={() => { setCheckingKey(null); setDetailOpen(false); setData(null); setSelected(null); setActionError(null); setConfirming(null); setAlertsState(null); setOpenedFor(null); setActiveStage("point"); setPayrollVisited(false); setCycleStatus(null); }}
      onRegionalOverview={() => { setCheckingKey(null); setSelected(null); if (autoKey) setOpenedFor(autoKey); }}
      doneCount={sidebarClear} totalCount={sidebarTotal} doneLabel={stagedSummary ? "assinadas" : !openCompetence ? "sem pendência" : alertsKnown ? "sem pedido nem alerta que trave" : "sem pedido"}
      organizationSwitch={detailOpen && activeStage === "point" && activeOrg ? { value: activeOrg, options: switchOptions, onChange: (value) => { setOrgName(value); setSelected(null); setConfirming(null); setActionError(null); setNotice(null); setCycleStatus(null); } } : undefined} />
    <div className="min-w-0 flex-1 space-y-3">
      {!detailOpen ? <section aria-label="Calendário do Ponto"><h2 className="mb-2 text-sm font-bold text-ds-ink">Calendário do Ponto</h2><ClosureYearOverview firebaseUser={firebaseUser} people={people} organization={activeOrg} onOpen={(value) => { setData(null); setOverviewState(null); setSelected(null); setOpenedFor(null); setSummaryRead(null); setAlertsState(null); setCheckingKey(null); setOrgName(activeOrg); setCompetence(value); setDetailOpen(true); setActiveStage("point"); setPayrollVisited(false); setCycleStatus(null); }} /></section> : null}
      {detailOpen && payrollGrants && payrollVisited ? <div hidden={activeStage === "point"}>
        {regionContext ? <RegionalPayrollSection key={`${competence}/${regionContext.organizationKey}/${regionContext.closureVersion}`} firebaseUser={firebaseUser} grants={payrollGrants}
          externalContext={{ competence, region: regionContext }} stage={activeStage} onCycleStatus={setCycleStatus} />
          : <div className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface p-4 text-sm">
            <p role={loadedOverview?.error || data && !wantsOverview ? "alert" : "status"}>
              {!data ? "Carregando fechamento desta competência…"
                : loadedOverview?.error ? loadedOverview.error
                  : wantsOverview && !loadedOverview ? "Consultando as regionais desta competência…"
                    : !wantsOverview ? "Esta competência usa o fechamento legado e não possui uma regional de folha comprovada. Consulte o Ponto."
                      : "A regional selecionada não consta no fechamento desta competência. Selecione outra regional ou atualize a consulta."}
            </p>
            {wantsOverview && loadedOverview ? <Button type="button" variant="ds-secondary" size="sm" onClick={reloadOverview}>Atualizar regionais</Button> : null}
          </div>}
      </div> : null}
      {detailOpen && activeStage !== "point" && !payrollGrants ? <p role="alert" className="rounded-ds-card border border-ds-border bg-ds-surface p-4 text-sm">Esta etapa exige acesso à folha regional.</p> : null}
      {activeStage === "point" ? <>
      {detailOpen && notice ? <p role="status" className="rounded-ds-btn bg-ds-caution-bg px-3 py-2 text-sm font-semibold text-ds-caution">{notice}</p> : null}
      {wantsOverview && loadedOverview?.error ? <p role="alert" className="text-sm text-ds-danger">{loadedOverview.error} <button type="button" className="font-bold underline" onClick={reloadOverview}>Tentar de novo</button></p> : null}
      {wantsOverview && !loadedOverview ? <p role="status" className="text-sm text-ds-ink-muted">Separando o mês por organização…</p> : null}
      {overview?.inconsistent.length ? <p role="alert" className="rounded-ds-btn bg-ds-caution-bg px-3 py-2 text-sm font-semibold text-ds-caution">
        Corrija o vínculo antes de fechar: {overview.inconsistent.map((person) => person.name ?? "Sem nome").join(", ")}. Sem ele não dá para saber a organização.</p> : null}
      {overview?.hiddenOrganizations ? <p className="text-xs text-ds-ink-muted">{overview.hiddenOrganizations} {overview.hiddenOrganizations === 1 ? "organização tem unidades fora do seu acesso" : "organizações têm unidades fora do seu acesso"} e não aparece{overview.hiddenOrganizations === 1 ? "" : "m"} aqui.</p> : null}
      {orgMode && !current ? <p className="text-sm text-ds-ink-muted">Nenhuma organização com equipe neste mês ao seu alcance.</p> : null}
      {orgMode && current?.key === "none" ? <p className="rounded-ds-btn bg-ds-caution-bg px-3 py-2 text-xs font-semibold text-ds-caution">Estas pessoas estão sem unidade financeira no cadastro. Confira o vínculo.</p> : null}
      {detailOpen && closedVersion ? <section aria-label="Apuração para a folha" className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Apuração para a folha</h3>
          <div className="flex flex-wrap gap-2">
            {data?.can.close && currentPayroll?.total ? <Button variant="ds-secondary" size="sm" disabled={listing} loading={listing} loadingLabel="Gerando…"
              onClick={() => void downloadAccountantList()}>Baixar lista do contador</Button> : null}
            <Button variant="ds-secondary" size="sm" disabled={Boolean(retrying)} onClick={refreshPayroll}>Atualizar apuração</Button>
          </div>
        </div>
        {payrollError || retryError ? <p role="alert" className="text-sm text-ds-danger">{payrollError || retryError}</p> : null}
        {currentPayroll ? <>
          <p role="status"><strong>{currentPayroll.ready ? "Folha pronta para o contador" : !currentPayroll.total ? "Competência sem colaboradores" : "Folha pendente de apuração ou conferência"}</strong>
            {currentPayroll.total ? ` · ${currentPayroll.readyCount} de ${currentPayroll.total} ${currentPayroll.total === 1 ? "pessoa" : "pessoas"} com apuração pronta na competência` : ""}</p>
          {currentPayroll.people.filter((person) => selected ? person.uid === selected.uid : person.status !== "ready").map((person) =>
            <div key={person.uid} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm">
              <span><strong>{nameOf(person.uid)}</strong> · {person.reason}</span>
              {data?.can.close && (person.status === "failed" || person.status === "missing") ?
                <Button size="sm" variant="ds-secondary" disabled={Boolean(retrying)} onClick={() => void retryCalculation(person.uid)}>
                  {retrying === person.uid ? "Apurando…" : person.status === "failed" ? "Repetir apuração" : "Apurar esta pessoa"}</Button> : null}
            </div>)}
          {!selected && currentPayroll.people.some((person) => person.status === "ready") ? <details>
            <summary className="cursor-pointer text-sm">Pessoas com apuração concluída e conferida</summary>
            <ul className="mt-2 text-sm">{currentPayroll.people.filter((person) => person.status === "ready").map((person) =>
              <li key={person.uid}>{nameOf(person.uid)}</li>)}</ul>
          </details> : null}
        </> : !payrollError ? <p role="status">Conferindo a versão {closedVersion}…</p> : null}
      </section> : null}
      {checking ? <ClosureOrganizationCheck firebaseUser={firebaseUser} competence={competence}
        title={orgMode ? activeOrg ?? "Organização" : "Todas as organizações"} monthEnded={monthEnded} canClose={Boolean(data?.can.close) && !blocked && confirming !== "close"}
        blockedReason={!blocked ? null : data?.truncated ? "O mês tem mais pedidos do que o fechamento comporta numa vez."
          : monthPending && (monthPending.adjustments || monthPending.absences || monthPending.shiftSwaps) ? `Há pedidos sem decisão ${orgMode ? "nesta organização" : "no mês"}.`
            : "Corrija o vínculo indicado acima antes de fechar."}
        busy={busy} error={confirming === "close" ? null : actionError} closeLabel={closeButtonLabel} onClose={requestClose} onBack={() => setCheckingKey(null)}
        onOpenPerson={(uid) => { setCheckingKey(null); setSelected(recordOf(uid) ?? emptyPerson(uid, names.get(uid) ?? null)); }}
        members={(orgMode ? orgTeam : team).map((member) => ({
          person: recordOf(member.id) ?? emptyPerson(member.id, member.username ?? null), name: nameOf(member.id),
          ownDays: orgMode ? new Set(memberOf(member.id)?.days ?? []) : undefined,
          alerts: alertsOf(member.id)?.filter((alert) => !alert.released).length ?? null,
          hasEmail: !people.some((item) => item.id === member.id && !item.email),
        }))} /> : null}
      {detailOpen && data && confirming === "close" ? <ClosureAlertsPanel key={competence} firebaseUser={firebaseUser}
        competence={competence} expectedVersion={data.closure?.version ?? 0} closed={orgMode ? false : Boolean(closed)} nameOf={(uid) => names.get(uid) ?? uid}
        inScope={orgMode ? (alert) => Boolean(memberOf(alert.employeeUid)?.days.includes(alert.date)) : undefined}
        closeLabel={orgMode ? `Fechar ${competenceLabel(competence)} · ${activeOrg}` : undefined}
        busy={busy} closeError={actionError} onClose={() => act("close")} onCancel={() => { setConfirming(null); if (releasedInPanel.current) { releasedInPanel.current = false; setAlertsRevision((revision) => revision + 1); } }}
        onReleased={() => { releasedInPanel.current = true; }} /> : null}
      {detailOpen && error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
      {detailOpen && !data && !error ? <p className="text-sm text-ds-ink-muted">Carregando fechamento…</p> : null}
      {detailOpen && data && !selected && opening ? <p role="status" className="text-sm text-ds-ink-muted">Abrindo a primeira pessoa com algo a tratar…</p> : null}
      {detailOpen && data && !selected && !opening && (!wantsOverview || (loadedOverview?.value && (!orgMode || current))) ? <>
        <p className="text-sm text-ds-ink">{orgPeople.length} {orgPeople.length === 1 ? "pessoa" : "pessoas"} em {activeOrg} · {orgPeople.reduce((sum, person) => sum + person.adjustments.length, 0)} ajustes de ponto · {orgPeople.reduce((sum, person) => sum + person.absences.length, 0)} ausências · {orgPeople.reduce((sum, person) => sum + person.shiftSwaps.length, 0)} trocas de turno.</p>
        {closed && !orgMode ? <p className="text-xs text-ds-ink-muted">Fechada em {whenBR(data.closure!.closedAt)} por {nameOf(data.closure!.closedBy)}. Carimbo da declaração: <span className="font-mono">{data.closure!.manifestHash?.slice(0, 16)}…</span></p> : null}
        {closed && orgMode ? <p className="text-xs text-ds-ink-muted">Fechada em {whenBR(current!.closedAt)}.{current!.people.some((person) => person.awaiting) ? " Quem também teve dias em outra organização aberta aguarda o fechamento dela." : ""}</p> : null}
        {closed && !orgMode && data.closure!.changes ? <p className="text-xs text-ds-ink-muted">Em relação à versão anterior: {data.closure!.changes.added.length} itens novos, {data.closure!.changes.changed.length} alterados, {data.closure!.changes.removed.length} retirados.</p> : null}
        <TrailStep number={1} title="Sanar pendências da folha" state={closed ? "done" : "active"}
          summary={closed ? "Folha declarada" : orgPending || orgAlertDays ? `${[orgPending ? `${orgPending} ${orgPending === 1 ? "pedido sem decisão" : "pedidos sem decisão"}` : null,
            orgAlertDays ? `${orgAlertDays} ${orgAlertDays === 1 ? "dia com alerta que trava" : "dias com alerta que trava"}` : null].filter(Boolean).join(" e ")} nesta organização`
            : blocked ? "Sem pedido aberto nesta organização; há pedidos em outra" : !alertsKnown ? "Nenhum pedido sem decisão; os alertas são conferidos no fechamento"
              : otherAlertDays ? "Sem pedido nem alerta que trave nesta organização; há alertas em outra" : "Sem pedido nem alerta que trave"}>
          {!closed ? <p className="text-xs text-ds-ink-muted">Ao fechar, o sistema ainda confere dias devolvidos, pedidos de classificação de batida e a escala das faltas automáticas.</p> : null}
          {!closed && monthPending && (monthPending.adjustments || monthPending.absences || monthPending.shiftSwaps) ? <p role="status" className="rounded-ds-btn bg-ds-caution-bg px-3 py-2 text-xs font-semibold text-ds-caution">
            Há pedidos sem decisão no mês: {monthPending.adjustments} de ajuste, {monthPending.absences} de ausência e {monthPending.shiftSwaps} de troca de turno ({orgMode ? "nesta organização" : "todas as organizações"}). Decida-os antes de fechar.</p> : null}
          {!closed && data.truncated ? <p role="alert" className="text-xs font-semibold text-ds-danger">O mês tem mais pedidos do que o fechamento comporta numa vez. Fale com o desenvolvimento.</p> : null}
        {(() => {
          const declared = orgPeople.filter((person) => person.adjustments.length || person.absences.length || person.shiftSwaps.length).sort((left, right) => pendingOfPerson(right) - pendingOfPerson(left));
          const groups = new Map<string, typeof declared>();
          const groupOf = (uid: string) => orgMode ? activeOrg ?? NO_ORGANIZATION : organizationOf(uid);
          for (const person of declared) groups.set(groupOf(person.uid), [...(groups.get(groupOf(person.uid)) ?? []), person]);
          const ordered = [...groups.entries()].sort(([left], [right]) => (left === NO_ORGANIZATION ? 1 : right === NO_ORGANIZATION ? -1 : left.localeCompare(right, "pt-BR")));
          return ordered.map(([organization, members]) => {
            const pendingPeople = members.filter((person) => pendingOfPerson(person)).length;
            return (
              <section key={organization} className="space-y-1.5">
                <div className="flex items-baseline gap-2 pt-2">
                  <h3 className="text-sm font-black text-ds-ink">{organization}</h3>
                  <span className="text-xs font-bold text-ds-ink-muted">{members.length} {members.length === 1 ? "pessoa" : "pessoas"}{pendingPeople ? ` · ${pendingPeople} com pendência` : ""}</span>
                </div>
                {members.map((person) => {
                  const pending = pendingOfPerson(person);
                  return (
                    <LiftRow key={person.uid} table onClick={() => setSelected(person)} className="flex items-center justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-extrabold text-ds-ink">{person.name ?? nameOf(person.uid)}</span>
                        <span className="block text-sm text-ds-ink-muted">{person.adjustments.length} ajustes · {person.absences.length} ausências · {person.shiftSwaps.length} trocas</span>
                      </span>
                      {pending ? <StatusPill variant="warn">{pending} pendente{pending > 1 ? "s" : ""}</StatusPill> : <StatusPill variant="neutral">Declarado</StatusPill>}
                    </LiftRow>
                  );
                })}
              </section>
            );
          });
        })()}
        </TrailStep>
        <TrailStep number={2} title={orgMode ? "Fechar a organização" : "Fechar a competência"} state={closed ? "done" : blocked ? "locked" : "active"}
          summary={closed ? `Fechada · versão ${closedVersion}` : blocked ? "Libera quando não houver pedido sem decisão" : orgMode ? "Congela a declaração dos dias desta organização" : "Congela a declaração de todas as organizações"}>
        {actionError ? <p role="alert" className="text-xs font-semibold text-ds-danger">{actionError}</p> : null}
        {confirming !== "close" && ((closed && !orgMode) || (!closed && data.can.close)) ? <Button variant="ds-secondary" disabled={!closed && blocked}
          loading={busy} onClick={requestClose}>{closed ? "Consultar justificativas do fechamento" : closeButtonLabel}</Button> : null}
        {closed && data.can.reopen ? <div className="space-y-2">
          <textarea rows={2} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} aria-label="Motivo da reabertura"
            className="w-full rounded-ds-btn border border-ds-border bg-ds-surface px-3 py-2 text-sm text-ds-ink" placeholder="Motivo da reabertura (mínimo de 10 caracteres)" />
          {confirming === "reopen"
            ? <InlineConfirm message={orgMode ? `Reabrir ${activeOrg}? A versão fica guardada. Quem tem dias aqui perde o resultado do mês, e os envios ainda sem assinatura são cancelados.` : "Reabrir a competência? A versão fechada fica guardada; o próximo fechamento cria outra e declara o que mudou."} confirmLabel={orgMode ? "Reabrir organização" : "Reabrir competência"} loadingLabel="Reabrindo…"
                loading={busy} onConfirm={() => void act("reopen")} onCancel={() => setConfirming(null)} />
            : <Button variant="ds-secondary" disabled={reason.trim().length < 10} onClick={() => { setActionError(null); setConfirming("reopen"); }}>{orgMode ? "Reabrir organização" : "Reabrir competência"}</Button>}
        </div> : null}
        {!orgMode && data.closure?.reopenings?.length ? <ul className="space-y-1 text-xs text-ds-ink-muted">{data.closure.reopenings.map((entry) => (
          <li key={entry.at}>Reaberta em {whenBR(entry.at)} por {nameOf(entry.by)} (da versão {entry.fromVersion}): {entry.reason}</li>))}</ul> : null}
        </TrailStep>
        <TrailStep number={3} title="Histórico de assinaturas anteriores" state={!closed ? "locked" : summary?.finalization ? "done" : "active"}
          summary={!closed ? "Disponível depois do fechamento" : "Consulta dos pacotes antigos; novos contracheques seguem pela Folha regional"}>
        {closed ? <div className="space-y-2">
          <p className="text-xs text-ds-ink-muted">Os pacotes anteriores permanecem para consulta. Novas prévias são disponibilizadas por pessoa na Folha regional; assinatura ou recusa acontece no Coala Go, sem condicionar o fechamento do ponto.</p>
          {summary ? <div className="flex flex-wrap items-center gap-2">
            {summary.finalization ? <StatusPill variant="ok">Pacote antigo concluído em {whenBR(summary.finalization.at)}</StatusPill> : <StatusPill variant="neutral">Pacotes antigos em histórico</StatusPill>}
            <span className="text-xs text-ds-ink-muted">{summary.counts.closed} assinados no fluxo anterior · {summary.counts.pending} pendentes · {summary.counts.overdue} atrasados</span>
          </div> : null}
          {summary?.overdue.length ? <p role="status" className="rounded-ds-btn bg-ds-caution-bg px-3 py-2 text-xs font-semibold text-ds-caution">{summary.overdue.length} pacote(s) antigo(s) permanecem pendentes ou recusados. Consulte o histórico individual.</p> : null}
          {summaryError ? <p role="alert" className="text-sm text-ds-danger">{summaryError}</p> : null}
          <Button size="sm" variant="ds-secondary" disabled={summaryLoading} onClick={() => void loadSummary()}>{summaryLoading ? "Consultando acompanhamento…" : "Atualizar acompanhamento"}</Button>
          <label className="block text-sm">Situação do fechamento<select aria-label="Situação do fechamento" className="ml-2 h-10 max-w-full rounded-md border border-ds-border bg-ds-surface px-3" value={progressFilter} onChange={(event) => setProgressFilter(event.target.value as ClosingPhase | "")}><option value="">Todas as situações</option>{Object.entries(CLOSING_PHASES).map(([key,label]) => <option key={key} value={key}>{label} · {orgTeam.filter((person) => individualByUid.get(person.id)?.phase === key).length}</option>)}</select></label>
          <p className="text-xs text-ds-ink-muted">O acompanhamento abaixo consulta somente registros dos pacotes anteriores.</p>
          {progressFilter && !orgTeam.some((person) => individualByUid.get(person.id)?.phase === progressFilter) ? <p className="text-sm text-ds-ink-muted">Nenhum colaborador nesta situação.</p> : null}
          {orgTeam.filter((person) => !progressFilter || individualByUid.get(person.id)?.phase === progressFilter).map((person) => {
            const individual = individualByUid.get(person.id);
            return <LiftRow key={`${person.id}-${packagesKey}`} table onClick={() => setSelected(data.people.find((item) => item.uid === person.id) ?? { uid: person.id, name: person.username ?? null, adjustments: [], absences: [], shiftSwaps: [] })}
              className="flex items-center justify-between gap-3">
              <span className="truncate text-sm font-bold text-ds-ink">{person.username ?? "Sem nome"}</span>
              <StatusPill variant={individual?.phase === "signed" ? "ok" : individual?.phase && ["divergent", "stale", "refused", "send_failed", "overdue"].includes(individual.phase) ? "danger" : "warn"}>{individual?.phase ? CLOSING_PHASES[individual.phase] : summaryError ? "Situação indisponível" : "Consultando situação"}</StatusPill>
            </LiftRow>;
          })}
        </div> : null}
        </TrailStep>
        {summary?.canReadFinance ? <TrailStep number={4} title="Conciliação financeira da folha" state={closed ? "active" : "locked"} summary="Conferir recibos e guias com os títulos existentes">
          {closed ? <PayrollFinancePanel key={`${competence}/${activeOrg}`} firebaseUser={firebaseUser} competence={competence} people={orgTeam} /> : null}
        </TrailStep> : null}
      </> : null}
      {detailOpen && data?.competence === competence && selected && !checking ? (() => {
        const person = data?.people.find((item) => item.uid === selected.uid) ?? selected;
        const member = orgMode ? memberOf(person.uid) : undefined;
        const personClosed = Boolean(closedFor(person.uid));
        const pending = orgMode ? member?.pending ?? 0 : pendingOfPerson(person);
        return <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-ds-card border border-ds-border bg-ds-surface px-4 py-3">
            <div className="flex min-w-0 items-center gap-3">
            <PersonAvatar name={person.name ?? nameOf(person.uid)} avatarUrl={people.find((item) => item.id === person.uid)?.avatarUrl} color={people.find((item) => item.id === person.uid)?.color} size={56} />
            <div className="min-w-0">
              <span className="block text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-ds-ink-muted">{competenceLabel(competence)} · {closed ? orgMode ? "organização fechada" : "competência fechada" : orgMode ? "organização aberta" : "competência aberta"}</span>
              <span className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-black text-ds-ink">{person.name ?? nameOf(person.uid)}</h2>
                {pending ? <StatusPill variant="warn">{pending} pendente{pending > 1 ? "s" : ""}</StatusPill> : null}
                {stagedSummary && individualByUid.get(person.uid)?.phase ? <StatusPill variant={individualByUid.get(person.uid)!.phase === "signed" ? "ok" : "neutral"}>
                  {[closingStageStep(individualByUid.get(person.uid)!.phase!, Boolean(stagedSummary.finalization), individualByUid.get(person.uid)!.released), CLOSING_PHASES[individualByUid.get(person.uid)!.phase!]].filter(Boolean).join(" · ")}</StatusPill> : null}
              </span>
              <span className="block text-sm text-ds-ink-muted">{[people.find((item) => item.id === person.uid)?.jobRoleName, activeOrg].filter(Boolean).join(" · ")}</span>
            </div>
            </div>
            <div className="flex gap-2">
              {([["‹ Anterior", -1], ["Próxima pessoa ›", 1]] as const).map(([label, step]) => {
                const index = sortedTeam.findIndex((item) => item.id === person.uid);
                const target = index < 0 ? undefined : sortedTeam[index + step];
                return <Button key={label} variant="ds-secondary" size="sm" disabled={!target} onClick={() => target && openPerson(target.id)}>{label}</Button>;
              })}
            </div>
          </div>
          {person.rosterReason ? <p className="text-sm text-ds-ink-muted">{rosterReasons[person.rosterReason]}</p> : null}
          {member && member.days.length < new Date(Date.UTC(Number(competence.slice(0, 4)), Number(competence.slice(5, 7)), 0)).getUTCDate() ? <p className="text-sm text-ds-ink-muted">
            Nesta organização: {daysLabel(member.days)}. Os demais dias são de outra organização e aparecem apagados, só para consulta.</p> : null}
          {closed && member?.awaiting ? <p role="status" className="rounded-ds-btn bg-ds-caution-bg px-3 py-2 text-sm font-semibold text-ds-caution">
            Banco de horas, espelho, contador e assinatura desta pessoa saem quando a outra organização dela também fechar.</p> : null}
          <ClosurePersonTrail key={`${person.uid}-${bankReload}-${current?.key ?? ""}`} firebaseUser={firebaseUser} competence={competence} person={person} closed={personClosed} ownDays={member ? new Set(member.days) : undefined} payrollStatus={currentPayroll?.people.find((item) => item.uid === person.uid)} onBankUpdated={refreshPayroll} canManage={data?.can.close ?? false} alerts={alertsOf(person.uid)} onDecided={refreshAfterDecision}
            requests={<>
            <div className="space-y-4">
              <RequestGroup title="Ajustes de ponto" count={person.adjustments.length}>
            {person.adjustments.length ? person.adjustments.map((item) => (
              <div key={item.id} className="space-y-0.5 border-b border-ds-border py-2 text-sm last:border-0">
                <p className="font-bold text-ds-ink">{dateBR(item.workDate)} · {ADJUSTMENT_KIND_LABELS[item.kind].title} · {ADJUSTMENT_STATUS_LABELS[item.status]}</p>
                <p className="text-ds-ink">{item.original?.inclusionId ? `Incluída por ajuste às ${timeOf(item.original.markedAt)}` : item.original ? `Original ${timeOf(item.original.markedAt)} (NSR ${item.original.nsr})` : "Sem batida original"}{item.inclusion ? ` → incluída ${timeOf(item.inclusion.markedAt)}` : item.kind === "discard" ? " → desconsiderada" : ""}</p>
                <p className="text-xs text-ds-ink-muted">Pedido por {nameOf(item.requestedBy)} em {whenBR(item.requestedAt)}: {item.reason}</p>
                {item.decidedBy ? <p className="text-xs text-ds-ink-muted">Decidido por {nameOf(item.decidedBy)} em {whenBR(item.decidedAt)}{item.decisionReason ? `: ${item.decisionReason}` : ""}</p> : null}
              </div>)) : <p className="text-sm text-ds-ink-muted">Nenhum ajuste no mês.</p>}
          </RequestGroup>
              <RequestGroup title="Ausências" aside="sem motivo nem anexo" count={person.absences.length}>
            {person.absences.length ? person.absences.map((item) => (
              <div key={item.id} className="space-y-0.5 border-b border-ds-border py-2 text-sm last:border-0">
                <p className="font-bold text-ds-ink">{item.typeName} · {ABSENCE_STATUS[item.status] ?? item.status}{item.approval === "tacit_timeout" ? " por decurso de prazo" : ""}</p>
                <p className="text-ds-ink">{item.startDate === item.endDate ? dateBR(item.startDate) : `${dateBR(item.startDate)} a ${dateBR(item.endDate)}`}{item.startTime && item.endTime ? ` · ${item.startTime}–${item.endTime}` : ""} · {item.quantity} {item.unit === "hour" ? "h" : item.quantity === 1 ? "dia" : "dias"}</p>
                <p className="text-xs text-ds-ink-muted">{item.attachmentCount ? `${item.attachmentCount} comprovante(s) no pedido` : "Sem comprovante"}{item.decidedBy ? ` · decidido por ${nameOf(item.decidedBy)} em ${whenBR(item.decidedAt)}` : ""}</p>
              </div>)) : <p className="text-sm text-ds-ink-muted">Nenhuma ausência no mês.</p>}
          </RequestGroup>
              <RequestGroup title="Trocas de turno" aside="aceite autenticado" count={person.shiftSwaps.length}>
            {person.shiftSwaps.length ? person.shiftSwaps.map((item) => {
              const requester = item.requesterUid === person.uid;
              const own = requester ? item.offeredShift : item.requestedShift;
              const incoming = requester ? item.requestedShift : item.offeredShift;
              const counterpart = requester ? item.targetName : item.requesterName;
              return <div key={item.id} className="space-y-0.5 border-b border-ds-border py-2 text-sm last:border-0">
                <p className="font-bold text-ds-ink">{dateBR(item.date)} · {SHIFT_SWAP_STATUS[item.status] ?? item.status} · {item.unitName}</p>
                <p className="text-ds-ink">{own.startTime}–{own.endTime} por {incoming.startTime}–{incoming.endTime} · com {counterpart}</p>
                {item.reason ? <p className="text-xs text-ds-ink-muted">Motivo: {item.reason}</p> : null}
                {item.acts.map((act, index) => <p key={`${act.action}:${act.at}:${index}`} className="text-xs text-ds-ink-muted">
                  {act.actorName} em {whenBR(act.at)}: {act.declaration}
                </p>)}
              </div>;
            }) : <p className="text-sm text-ds-ink-muted">Nenhuma troca de turno no mês.</p>}
          </RequestGroup>
            </div>
            </>}
            // Os arquivos já enviados continuam disponíveis mesmo com o mês reaberto.
            closing={(blockers) => <>{personClosed ? <>
              <MirrorCard firebaseUser={firebaseUser} competence={competence} employeeUid={person.uid} />
              <ClosingPackageCard firebaseUser={firebaseUser} competence={competence} employeeUid={person.uid} onChanged={() => setPackagesKey((value) => value + 1)} />
            </> : <div className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface px-4 py-3">
              <h4 className="text-sm font-black text-ds-ink">Fechar a folha de ponto</h4>
              <p className="text-xs text-ds-ink-muted">{orgMode ? "O fechamento congela os dias das pessoas desta organização." : "Hoje o fechamento congela a competência de todas as pessoas de uma vez e gera o espelho de cada uma."} O espelho só vai ao colaborador no envio final, junto com o contracheque.</p>
              {actionError ? <p role="alert" className="text-xs font-semibold text-ds-danger">{actionError}</p> : null}
              {!closed && blockers.length ? <ul aria-label="O que falta para fechar" className="list-disc space-y-0.5 pl-5 text-sm font-semibold text-ds-caution">{blockers.map((item) => <li key={item}>{item}</li>)}</ul> : null}
              <Button variant="primary-page" onClick={() => { setActionError(null); setCheckingKey(checkKey); }}>{orgMode ? `Conferir a organização · ${activeOrg}` : "Conferir todas as organizações"}</Button>
              {!closed && blocked ? <p className="text-xs text-ds-caution">Há pedidos sem decisão {orgMode ? "nesta organização" : "no mês (em alguma pessoa)"}. Decida-os antes de fechar.</p> : null}
            </div>}
              <ClosingPackageFiles firebaseUser={firebaseUser} competence={competence} employeeUid={person.uid} reloadKey={packagesKey} /></>} />
        </div>;
      })() : null}
      </> : null}
    </div>
    </div>
    </div>
  );
}

/** Pedidos do mês recolhidos; a contagem no título mostra o que há para abrir. */
function RequestGroup({ title, aside, count, children }: { title: string; aside?: string; count: number; children: React.ReactNode }) {
  return <details className="rounded-ds-btn-lg border border-ds-border bg-ds-surface">
    <summary className="cursor-pointer px-4 py-2.5 text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-ink-faint">{title} · {count}{aside ? <span className="ml-2 font-semibold normal-case tracking-normal">{aside}</span> : null}</summary>
    <div className="border-t border-ds-divider px-4 py-2.5">{children}</div>
  </details>;
}

type TrailState = "done" | "active" | "locked";
/** Etapa da trilha de fechamento: número, situação e resumo; o conteúdo só abre quando a etapa não está bloqueada. */
function TrailStep({ number, title, state, summary, children }: { number: number; title: string; state: TrailState; summary: string; children: React.ReactNode }) {
  return (
    <section className={cn("rounded-[16px] border bg-ds-surface px-4 py-3.5", state === "active" ? "border-ds-accent-ink/40" : "border-ds-border", state === "locked" && "opacity-70")}>
      <div className="flex items-center gap-3">
        <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-black",
          state === "done" ? "bg-ds-ok text-white" : state === "active" ? "bg-ds-accent-ink text-white" : "bg-ds-divider text-ds-ink-muted")}>{state === "done" ? "✓" : number}</span>
        <div className="min-w-0">
          <h3 className="text-sm font-black text-ds-ink">{title}</h3>
          <p className="text-xs font-semibold text-ds-ink-muted">{summary}</p>
        </div>
      </div>
      {state !== "locked" ? <div className="mt-3 space-y-2">{children}</div> : null}
    </section>
  );
}
