import type { CashClosureLine } from "./types";

/** Browser-safe presentation of the server-normalized line; never authorizes a write. */
export function cashCountOrigin(line: CashClosureLine) {
  if (line.countedCents !== null && line.countedBy && !line.countedBy.startsWith("system:")) {
    return { kind: "human" as const, label: "Conferência humana", proof: line.stoneCountProof ?? null };
  }
  if (line.stoneCountProof?.status === "valid" && line.countedBy === "system:stone-cash-proof" && line.countedCents !== null) {
    return { kind: "stone" as const, label: "Conferido pela Stone · bruto capturado", proof: line.stoneCountProof };
  }
  if (line.stoneCountProof?.status === "stale") {
    if (line.stoneCountProof.staleReason === "manual_count") return { kind: "pending" as const, label: "Aguardando contagem manual", proof: line.stoneCountProof };
    return { kind: "stone_stale" as const, label: "Prova Stone desatualizada · conferir novamente", proof: line.stoneCountProof };
  }
  return { kind: line.countedBy === "system:pdv" ? "legacy_pdv" as const : "pending" as const,
    label: line.countedBy === "system:pdv" ? "Automático legado do PDV · sem prova Stone" : "Aguardando conferência", proof: null };
}
