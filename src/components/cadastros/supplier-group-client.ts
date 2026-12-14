import { AuthenticatedApiError, type AuthenticatedApiRequestInit } from "@/lib/authenticated-api-client";
import type { LocalPurchaseSummary } from "@/features/purchasing/local-purchase-admin";

export type Establishment = { id: string; name: string; document: string; establishmentLabel?: string | null; supplierGroupId?: string | null };
export type GroupPage = { group: { id: string; name: string }; establishments: Establishment[]; nextCursor: string | null };
export type GroupDirectory = { groups: Array<{ id: string; name: string; status: string }>; nextCursor: string | null };
export type HistoryPage = { purchases: LocalPurchaseSummary[]; nextCursor: string | null };
export type Lookup = { status: "found" | "absent" | "ambiguous" | "inconclusive" | "denied" | "unavailable"; entities: Establishment[] };
export type SupplierApi = <T>(input: RequestInfo | URL, init?: AuthenticatedApiRequestInit) => Promise<T>;
export const cnpjDigits = (value: string) => value.replace(/\D/g, "");

export async function supplierGroupDirectory(api: SupplierApi, cursor?: string) {
  return api<GroupDirectory>(`/api/registry/supplier-groups?cursor=${encodeURIComponent(cursor ?? "")}`);
}
export async function supplierGroupPage(api: SupplierApi, groupId: string, cursor?: string) {
  return api<GroupPage>(`/api/registry/supplier-groups?groupId=${encodeURIComponent(groupId)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
}
export async function lookupSupplierCnpj(api: SupplierApi, cnpj: string): Promise<Lookup> {
  const exact = cnpjDigits(cnpj);
  if (exact.length !== 14) throw new Error("Informe os 14 dígitos do CNPJ.");
  try { return await api<Lookup>(`/api/registry/supplier-groups?cnpj=${exact}`); }
  catch (error) { return { status: error instanceof AuthenticatedApiError && error.status === 403 ? "denied" : "unavailable", entities: [] }; }
}
export async function linkExactSupplier(api: SupplierApi, groupId: string, cnpj: string, entity: Establishment, establishmentLabel: string) {
  if (cnpjDigits(cnpj).length !== 14 || cnpjDigits(entity.document) !== cnpjDigits(cnpj)) throw new Error("O CNPJ do cadastro deve coincidir exatamente.");
  if (!establishmentLabel.trim()) throw new Error("Informe o estabelecimento.");
  return api<{ id: string }>("/api/registry/supplier-groups", { method: "POST", json: { action: "link", groupId, entityId: entity.id, establishmentLabel: establishmentLabel.trim() } });
}
export async function supplierHistoryPage(api: SupplierApi, filter: { groupId: string; entityId?: string | null }, cursor?: string) {
  const key = filter.entityId ? "supplierEntityId" : "supplierGroupId";
  const value = filter.entityId ?? filter.groupId;
  return api<HistoryPage>(`/api/purchasing/local-purchases/list?${key}=${encodeURIComponent(value)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
}
