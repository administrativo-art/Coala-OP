"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PortalClosures } from "@/features/service-portal/portal-closures";
import { PayrollPortalWorkspace } from "@/features/service-portal/payroll-portal-workspace";
import type { UploadAttempt, UploadAttempts } from "@/features/service-portal/payroll-portal-files";
import type { FileKind } from "@/features/service-portal/payroll-portal-client";
import { portalDateTime, portalMonthLabel } from "@/features/service-portal/payroll-portal-client";
import { PortalRequestError, portalRequest } from "@/features/service-portal/client";
import type { PortalPrincipal, ProviderGrant } from "@/features/service-portal/types";

type Session = { principal: PortalPrincipal; grants: (Pick<ProviderGrant, "id" | "employerUnitId" | "competence" | "expiresAt"> & { employerName: string; employerCnpj: string })[] };
// Prévia de desenho (dados fictícios, sem API): só em desenvolvimento e com a flag. Em produção a query é ignorada.
const PREVIEW_ENABLED = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_ACCOUNTANT_PORTAL_PREVIEW === "1";
const PayrollPortalPrototype = PREVIEW_ENABLED
  ? dynamic(() => import("@/features/service-portal/payroll-portal-prototype"), { ssr: false })
  : null;
const previewRequested = () => PREVIEW_ENABLED && typeof window !== "undefined"
  && new URLSearchParams(window.location.search).get("previa") === "folha";
const serverPreview = () => false;
const subscribePreview = (notify: () => void) => {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
};

export default function ServicePortalPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [accessRevision, setAccessRevision] = useState(0);
  const [uploadStore, setUploadStore] = useState<{ scope: string; cycles: Record<string, UploadAttempts> } | null>(null);
  const uploadScope = session ? JSON.stringify([session.principal.workspaceId, session.principal.officeId, session.principal.memberId]) : "";
  const uploadAttempts = uploadStore?.scope === uploadScope ? uploadStore.cycles : {};
  function setUploadAttempt(cycleId: string, kind: FileKind, attempt: UploadAttempt | null) {
    setUploadStore((previous) => {
      const cycles = previous?.scope === uploadScope ? previous.cycles : {};
      return { scope: uploadScope, cycles: { ...cycles, [cycleId]: { ...cycles[cycleId], [kind]: attempt ?? undefined } } };
    });
  }
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const expire = useCallback(() => {
    setSession(null);
    setUploadStore(null);
    setError("Sua sessão expirou. Entre novamente para continuar.");
  }, []);
  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    setAccessRevision((current) => current + 1);
    setSession((current) => current ? { ...current, grants: [] } : null);
    try {
      const next = await portalRequest<Session>("/api/service-portal/session");
      if (!previewRequested()) {
        const scope = JSON.stringify([next.principal.workspaceId, next.principal.officeId, next.principal.memberId]);
        setUploadStore((previous) => previous?.scope === scope ? previous : null);
        setSession(next);
      }
    } catch (cause) {
      if (cause instanceof PortalRequestError && cause.status === 401) expire();
      else setError("Não foi possível atualizar seu acesso. Tente novamente.");
    } finally { setLoading(false); }
  }, [expire]);
  const preview = useSyncExternalStore(subscribePreview, previewRequested, serverPreview);
  useEffect(() => {
    // Decide a prévia depois de hidratar e antes de qualquer consulta da sessão real.
    if (previewRequested()) return;
    let current = true;
    void portalRequest<Session>("/api/service-portal/session")
      .then((next) => { if (current) setSession(next); })
      .catch(() => { if (current) setSession(null); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [preview]);
  async function login(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await portalRequest("/api/service-portal/login", { email, password });
      setPassword("");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível entrar."); }
    finally { setBusy(false); }
  }
  async function logout() {
    setBusy(true);
    setError("");
    try { await portalRequest("/api/service-portal/logout", {}); setSession(null); setUploadStore(null); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Não foi possível sair."); }
    finally { setBusy(false); }
  }
  if (preview && PayrollPortalPrototype) return <PayrollPortalPrototype />;
  return <main className="min-h-screen bg-ds-page px-4 py-6 font-ds text-ds-ink sm:px-6">
    <div className={session ? "mx-auto max-w-[1540px] space-y-4" : "mx-auto max-w-md space-y-7"}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-sm text-ds-ink-muted">Coala · Prestadores de serviço</p>
          <h1 className="mt-2 text-3xl font-bold">Portal do Contador</h1></div>
        {session ? <div className="flex flex-wrap items-center justify-end gap-3"><p className="text-sm text-ds-ink-muted">{session.principal.name}</p>
          <Button variant="ds-ghost" disabled={busy} onClick={async () => {
            setBusy(true); setError("");
            try { await refresh(); } finally { setBusy(false); }
          }}>Atualizar acessos</Button>
          <Button variant="ds-secondary" disabled={busy} onClick={() => void logout()}>Sair</Button></div> : null}
      </header>
      {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
      {loading ? <p role="status">Consultando seu acesso…</p> : session ? <>
        <PayrollPortalWorkspace key={`${session.principal.memberId}/${accessRevision}`} months={[...new Set(session.grants.map((grant) => grant.competence))].sort().reverse()}
          attempts={uploadAttempts} setAttempt={setUploadAttempt} onExpired={expire} />
        {session.grants.length ? <LegacyClosures key={accessRevision} grants={session.grants} onExpired={expire} /> : null}
      </> : <form onSubmit={login} className="space-y-4 rounded-ds-card border border-ds-border bg-ds-surface p-6">
        <p className="text-sm text-ds-ink-muted">Entre com o acesso individual concedido ao seu escritório.</p>
        <label className="block space-y-2 text-sm">E-mail<Input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} /></label>
        <label className="block space-y-2 text-sm">Senha<Input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} /></label>
        <Button variant="primary-modal" className="w-full" disabled={busy}>{busy ? "Entrando…" : "Entrar"}</Button>
        <p className="text-sm text-ds-ink-muted">No primeiro acesso ou para recuperar sua senha, solicite um convite ao RH.</p>
      </form>}
    </div>
  </main>;
}

function LegacyClosures({ grants, onExpired }: { grants: Session["grants"]; onExpired: () => void }) {
  const [employerId, setEmployerId] = useState("");
  const [grantId, setGrantId] = useState("");
  const employers = [...new Map(grants.map((grant) => [grant.employerUnitId, { id: grant.employerUnitId, name: grant.employerName, cnpj: grant.employerCnpj }])).values()]
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
  const activeEmployer = employers.some((employer) => employer.id === employerId) ? employerId : employers.length === 1 ? employers[0].id : "";
  const months = grants.filter((grant) => grant.employerUnitId === activeEmployer).sort((left, right) => right.competence.localeCompare(left.competence));
  const selected = months.find((grant) => grant.id === grantId) ?? (months.length === 1 ? months[0] : null);
  return <details className="space-y-4 rounded-ds-card border border-ds-border bg-ds-surface p-5">
    <summary className="cursor-pointer text-sm font-bold">Fechamentos individuais</summary>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-sm">Empresa<span className="relative block">
        <select value={activeEmployer} onChange={(event) => { setEmployerId(event.target.value); setGrantId(""); }}
          className="h-11 w-full appearance-none rounded-ds-sm border border-ds-border bg-ds-surface pl-3 pr-9">
          <option value="">Selecione uma empresa</option>
          {employers.map((employer) => <option key={employer.id} value={employer.id}>{employer.name}{employer.cnpj ? " · " + CnpjValidator.format(employer.cnpj) : ""}</option>)}
        </select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3.5 h-4 w-4" />
      </span></label>
      <label className="space-y-1 text-sm">Competência do fechamento individual<span className="relative block">
        <select value={selected?.id ?? ""} disabled={!activeEmployer} onChange={(event) => setGrantId(event.target.value)}
          className="h-11 w-full appearance-none rounded-ds-sm border border-ds-border bg-ds-surface pl-3 pr-9 disabled:opacity-50">
          <option value="">Selecione uma competência</option>
          {months.map((grant) => <option key={grant.id} value={grant.id}>{portalMonthLabel(grant.competence)}</option>)}
        </select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3.5 h-4 w-4" />
      </span></label>
    </div>
    {selected ? <article key={selected.id} className="space-y-1 border-t border-ds-border py-3">
      <h3 className="font-semibold">{portalMonthLabel(selected.competence)}</h3>
      <p className="text-sm">Empresa · {selected.employerName}</p>
      <p className="text-sm text-ds-ink-muted">Acesso válido até {portalDateTime(selected.expiresAt)}.</p>
      <PortalClosures grantId={selected.id} onExpired={onExpired} />
    </article> : null}
  </details>;
}
