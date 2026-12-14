/** A fiscal entity belongs to at most one commercial group at a time. */
export function supplierGroupLinkDecision(currentGroupId: string | null, requestedGroupId: string, action: "link" | "unlink") {
  if (action === "link") return currentGroupId && currentGroupId !== requestedGroupId ? "already_linked" as const : "allowed" as const;
  return currentGroupId === requestedGroupId ? "allowed" as const : "link_changed" as const;
}

/** Historical aggregation is by the purchase's explicit snapshot, never by matching name or CNPJ root. */
export function purchaseMatchesSupplierHistory(purchase: { supplierGroupId?: string | null; supplierEntityId?: string | null }, filter: { supplierGroupId?: string; supplierEntityId?: string }) {
  return filter.supplierEntityId ? purchase.supplierEntityId === filter.supplierEntityId : Boolean(filter.supplierGroupId && purchase.supplierGroupId === filter.supplierGroupId);
}

export function resolveExactSupplierCnpj(cnpj: string, candidates: Array<{ id: string; type?: string; documentNormalized?: string | null; document?: string | null; cnpj?: string | null }>, coverageComplete: boolean, truncated = false) {
  const matches = new Set(candidates.filter((candidate) => candidate.type === "pessoa_juridica"
    && String(candidate.documentNormalized ?? candidate.document ?? candidate.cnpj ?? "").replace(/\D/g, "") === cnpj).map((candidate) => candidate.id));
  if (matches.size > 1 || truncated) return { status: "ambiguous" as const, id: null };
  const id = [...matches][0];
  if (id) return { status: "found" as const, id };
  return { status: coverageComplete ? "absent" as const : "inconclusive" as const, id: null };
}
