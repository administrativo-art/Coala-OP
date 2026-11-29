"use client";

import { useCallback, useEffect, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";
import { ChevronDown } from "lucide-react";

import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { ClosureReleasePanel } from "@/features/service-portal/closure-release-panel";
import type { ProviderGrant, ProviderMember, ProviderOffice } from "@/features/service-portal/types";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";

import { accountantAccesses, type AccountantAccess } from "./accountant-access";

type Management = { offices: ProviderOffice[]; members: ProviderMember[]; grants: ProviderGrant[]; employers: Array<{ id: string; name: string }> };

/**
 * "Liberar ao contador" dentro do fechamento. Usa os acessos, a prévia e a liberação de Prestadores de serviço, com a
 * mesma permissão no servidor; criar ou revogar acesso continua só naquela tela.
 */
export function AccountantReleaseCard({ firebaseUser, competence, employeeUid, onReleased }: {
  firebaseUser: FirebaseUser | null; competence: string; employeeUid: string; onReleased: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [accesses, setAccesses] = useState<AccountantAccess[] | null>(null);
  const [grantId, setGrantId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const data = await authenticatedApiRequest<Management>("/api/dp/service-providers",
        { getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null), fallbackError: "Não foi possível consultar os acessos do contador." });
      const found = accountantAccesses(data, competence, new Date());
      setAccesses(found);
      setGrantId(found.length === 1 ? found[0].grantId : "");
    } catch (cause) {
      setAccesses(null);
      setError(errorMessageOf(cause, "Não foi possível consultar os acessos do contador."));
    } finally { setBusy(false); }
  }, [firebaseUser, competence]);
  useEffect(() => { setExpanded(false); setAccesses(null); setGrantId(""); setError(""); }, [competence, employeeUid]);

  return <section aria-label="Liberar ao contador" className="space-y-3 border-t border-ds-border pt-3">
    <Button type="button" variant="ds-secondary" size="sm" disabled={busy} onClick={() => { setExpanded(!expanded); if (!expanded) void load(); }}>Liberar ao contador</Button>
    {expanded ? <div className="space-y-3 rounded-ds-md bg-ds-page p-3">
      {busy ? <p role="status" className="text-sm">Consultando os acessos do contador…</p> : null}
      {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}
      {accesses && !accesses.length ? <p className="text-sm">Nenhum contador tem acesso a este mês. Crie o acesso em <a className="font-bold underline" href="/dashboard/dp/prestadores">Prestadores de serviço</a> e volte aqui.</p> : null}
      {accesses?.length ? <label className="block space-y-1 text-sm">Acesso do contador
        <span className="relative block"><select aria-label="Acesso do contador" className="h-10 w-full appearance-none rounded-md border border-ds-border bg-ds-surface pl-3 pr-9" value={grantId} onChange={(event) => setGrantId(event.target.value)}>
          <option value="">Selecione o acesso</option>
          {accesses.map((item) => <option key={item.grantId} value={item.grantId}>{item.label}</option>)}
        </select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3 h-4 w-4" /></span>
      </label> : null}
      {grantId ? <ClosureReleasePanel key={`${grantId}/${employeeUid}`} grantId={grantId} firebaseUser={firebaseUser} fixedEmployeeUid={employeeUid} onReleased={onReleased} /> : null}
    </div> : null}
  </section>;
}
