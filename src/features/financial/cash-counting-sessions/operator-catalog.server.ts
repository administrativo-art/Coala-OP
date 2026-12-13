import "server-only";
import { dbAdmin as db } from "@/lib/firebase-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { getAccessToken, fetchPdvLegalUsers, type PdvLegalUser } from "@/lib/integrations/pdv-legal-admin";
import { operationalUnitIds } from "@/features/hr/lib/pdv-operational-unit-sync";
import { MANUAL_DEPOSIT_MIN_REF_DATE } from "./schemas";
import { AppError } from "@/lib/observability/app-error";
import { countingFailure } from "./deposit-source.server";

export const depositCountCapabilities = () => ({ registrationEnabled: process.env.COUNT_FOR_DEPOSIT_WRITES_ENABLED === "true",
  source: "manual_deposit" as const, earliestRefDate: MANUAL_DEPOSIT_MIN_REF_DATE, countsAreAuditApprovals: false, centsArePhysicalBag: true });

export async function resolveCountingKiosk(workspaceId: string, kioskId: string) {
  const row = await db.collection("kiosks").doc(kioskId).get(), data = row.data();
  if (!data || (data.workspaceId ?? WORKSPACE_ID) !== workspaceId || (!data.workspaceId && workspaceId !== WORKSPACE_ID)
    || typeof data.pdvFilialId !== "string" || !/^\d+$/.test(data.pdvFilialId.trim())) countingFailure("KIOSK_SCOPE", "Unidade sem filial PDV válida neste workspace.", "AUTHORIZATION");
  return { id: kioskId, name: String(data!.name ?? kioskId), filialId: data!.pdvFilialId.trim() as string };
}

/** Exact immutable identity, never name/CPF/registrationIdPdv equivalence. */
export function eligibleCountingOperators(users: PdvLegalUser[], filialId: string, linkedIds: Set<string>) {
  const counts = new Map<string, number>(); for (const user of users) counts.set(user.id, (counts.get(user.id) ?? 0) + 1);
  return users.filter(user => /^\d+$/.test(user.id) && counts.get(user.id) === 1 && user.active !== false
    && (user.filialId === filialId || user.filialId === null && linkedIds.has(user.id)))
    .map(user => ({ operatorId: user.id, operatorNamespace: "pdvlegal.usuariopdv" as const, name: user.name, active: user.active,
      identityBasis: user.filialId === filialId ? "provider_filial" as const : "explicit_active_access" as const }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.operatorId.localeCompare(b.operatorId));
}

/** No HR registration/first-unit fallback: only stored exact-unit access or the exact kiosk map key. */
export function explicitCountingOperatorIds(data: Record<string, unknown>, kioskId: string, operationalId: string, filialId: string) {
  if (data.isActive === false || data.pdvAccessEnabled === false || !operationalUnitIds(data).includes(operationalId)) return [];
  const ids = new Set<string>();
  if (Array.isArray(data.pdvAccesses)) for (const value of data.pdvAccesses) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const row = value as Record<string, unknown>;
    if (row.unitId === operationalId && row.status === "active" && (!row.filialId || row.filialId === filialId)
      && typeof row.externalUserId === "string" && /^\d+$/.test(row.externalUserId)) ids.add(row.externalUserId);
  }
  if (data.pdvOperatorIds && typeof data.pdvOperatorIds === "object" && !Array.isArray(data.pdvOperatorIds)) {
    const value = (data.pdvOperatorIds as Record<string, unknown>)[kioskId];
    const id = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : value;
    if (typeof id === "string" && /^\d+$/.test(id)) ids.add(id);
  }
  return [...ids];
}

export async function loadCountingOperatorCatalog(workspaceId: string, kioskId: string, signal?: AbortSignal) {
  const unit = await resolveCountingKiosk(workspaceId, kioskId);
  const limits = { timeoutMs: 30_000, maxBytes: 4_000_000, maxRows: 5000, deadlineAt: Date.now() + 30_000, signal };
  let users: PdvLegalUser[];
  try { const token = await getAccessToken(limits); users = await fetchPdvLegalUsers(token, limits); }
  catch { throw new AppError({ code: "DEPOSIT_COUNT_CATALOG_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível consultar o cadastro de operadores. Tente novamente sem alterar os campos." }); }
  const linkedIds = new Set<string>();
  if (users.some(user => user.filialId === null)) {
    const units = await db.collection("dp_units").where("pdvFilialId", "==", unit.filialId).limit(2).get();
    if (units.size > 1) countingFailure("OPERATOR_SCOPE", "Filial associada a mais de uma unidade operacional.");
    const unitData = units.docs[0]?.data();
    if (unitData && ((unitData.workspaceId ?? WORKSPACE_ID) !== workspaceId || unitData.isArchived === true)) countingFailure("OPERATOR_SCOPE", "Unidade operacional fora do workspace ativo.");
    const operationalId = units.docs[0]?.id ?? kioskId;
    const snapshots = await Promise.all([
      db.collection("users").where("unitIds", "array-contains", operationalId).limit(201).get(),
      db.collection("users").where("assignedKioskIds", "array-contains", kioskId).limit(201).get(),
    ]);
    if (snapshots.some(snapshot => snapshot.size > 200)) countingFailure("CATALOG_LIMIT", "Vínculos excedem o limite por unidade.");
    const links = new Map<string, Set<string>>();
    for (const document of new Map(snapshots.flatMap(snapshot => snapshot.docs.map(doc => [doc.id, doc] as const))).values()) {
      const data = document.data();
      if ((data.workspaceId ?? WORKSPACE_ID) !== workspaceId) continue;
      for (const externalUserId of explicitCountingOperatorIds(data, kioskId, operationalId, unit.filialId)) {
        const owners = links.get(externalUserId) ?? new Set<string>(); owners.add(document.id); links.set(externalUserId, owners);
      }
    }
    for (const [id, owners] of links) if (owners.size === 1) linkedIds.add(id);
  }
  return { unit, operators: eligibleCountingOperators(users, unit.filialId, linkedIds), capabilities: depositCountCapabilities() };
}
