import type { ReturnRequest } from "@/types";

/** The live snapshot may already contain a creation when its HTTP response arrives. */
export function upsertReturnRequestInList(current: ReturnRequest[], incoming: ReturnRequest) {
  const existing = current.find((row) => row.id === incoming.id);
  const winner = existing && Date.parse(existing.updatedAt) > Date.parse(incoming.updatedAt) ? existing : incoming;
  return [winner, ...current.filter((row) => row.id !== incoming.id)].sort((left, right) => {
    const time = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    return time || (left.id === right.id ? 0 : left.id > right.id ? -1 : 1);
  });
}
