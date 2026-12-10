import { z } from "zod";

export const returnRequestCreateSchema = z.object({
  tipo: z.enum(["devolucao", "bonificacao"]),
  insumoId: z.string().min(1).max(512),
  lote: z.string().trim().min(1).max(512),
  quantidade: z.number().finite().positive(),
  motivo: z.string().trim().min(10).max(10_000),
}).strip();

export const RETURN_REQUEST_PAGE_SIZE = 50;
const cursorSchema = z.object({ createdAt: z.string().datetime({ offset: true }), id: z.string().min(1).max(512).refine((id) => !id.includes("/")) }).strict();

export function parseReturnRequestPage(params: URLSearchParams) {
  if ([...params.keys()].some((key) => key !== "cursor") || params.getAll("cursor").length > 1) throw new Error("Invalid query");
  const raw = params.get("cursor");
  if (raw === null) return undefined;
  if (!raw || raw.length > 1500 || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("Invalid cursor");
  return cursorSchema.parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
}

export function returnRequestCursor(row: { id: string; createdAt: string }) {
  return Buffer.from(JSON.stringify(cursorSchema.parse({ id: row.id, createdAt: row.createdAt }))).toString("base64url");
}
