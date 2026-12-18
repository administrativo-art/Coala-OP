import "server-only";

import { dbAdmin } from "@/lib/firebase-admin";
import { resolvePdvFilialId } from "@/lib/kiosk-identifiers";
import {
  fetchPdvLegalCashConferences,
  getAccessToken,
} from "@/lib/integrations/pdv-legal-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { buildCashClosureFromPdv } from "./build-cash-closure";
import { autoLinkAppPreLinks } from "./withdrawal-classification.server";
import { cashClosureId } from "./persistence";
import { rejectPendingOperatorSource } from "./operator-source-review.server";
import { getCashClosure, getCashClosureHeader, importNativeCashConference, recordCashClosureSyncError, upsertClosureFromPdv } from "./repository.server";
import { assertCashClosureAccess } from "./access.server";
import type { CashClosureActor } from "./types";
import { createCashConferenceCollector } from "./daily-conference.server";

async function resolveKiosk(kioskId: string) {
  const [kioskSnapshot, unitSnapshot] = await Promise.all([
    dbAdmin.collection("kiosks").doc(kioskId).get(),
    dbAdmin.collection("dp_units").doc(kioskId).get(),
  ]);
  const snapshot = kioskSnapshot.exists ? kioskSnapshot : unitSnapshot;
  if (!snapshot.exists) throw new Error("Unidade não encontrada.");
  const data = snapshot.data() ?? {};
  const pdvFilialId = resolvePdvFilialId({
    id: snapshot.id,
    pdvFilialId: typeof data.pdvFilialId === "string" ? data.pdvFilialId : null,
  });
  if (!pdvFilialId) throw new Error("A unidade não possui filial do PDV Legal configurada.");
  return {
    id: snapshot.id,
    name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : snapshot.id,
    pdvFilialId,
  };
}

export async function hydrateNativeCashConference(closureId: string, operatorId: string, context: ServerUserContext) {
  const current = await getCashClosure(closureId);
  if (!current) throw new Error("Fechamento não encontrado.");
  if (current.closure.workspaceId !== context.workspace_id) throw new Error("Fechamento fora do workspace.");
  assertCashClosureAccess(context, "resync", current.closure.kioskId);
  if (!current.lines.some(line => line.operatorId === operatorId)) throw new Error("Operador não pertence ao fechamento.");
  if (current.closure.status === "approved" || current.operators.some(operator => operator.operatorId === operatorId && operator.status === "approved")) throw new Error("Operador finalizado; reabra antes de atualizar a origem.");
  const kiosk = await resolveKiosk(current.closure.kioskId);
  if (kiosk.pdvFilialId !== current.closure.pdvFilialId) throw new Error("A filial do fechamento mudou.");
  const token = await getAccessToken();
  const raw = await fetchPdvLegalCashConferences(token, current.closure.date, kiosk.pdvFilialId);
  return importNativeCashConference({ id: closureId, operatorId, raw, context,
    scope: { kioskId: kiosk.id, date: current.closure.date, pdvFilialId: kiosk.pdvFilialId } });
}

export async function syncCashClosure(input: {
  workspaceId: string;
  kioskId: string;
  date: string;
  createOnly?: boolean;
  recoverPdvReview?: boolean;
  actor: CashClosureActor;
  /** Quando presente, as notas vinculadas no aplicativo são conciliadas assim que o dia é sincronizado. */
  context?: ServerUserContext;
}) {
  const observedAt = new Date().toISOString();
  const kiosk = await resolveKiosk(input.kioskId);
  if (input.recoverPdvReview) {
    const header = await getCashClosureHeader(cashClosureId(kiosk.id, input.date));
    if (!header || header.workspaceId !== input.workspaceId || header.kioskId !== kiosk.id
      || header.date !== input.date || header.pdvFilialId !== kiosk.pdvFilialId
      || !header.pdvOperatorSourceReviews?.length) rejectPendingOperatorSource();
  }
  try {
    const deadlineAt = Date.now() + 150_000, signal = AbortSignal.timeout(150_000);
    const collector = createCashConferenceCollector();
    const source = await collector.collect(kiosk.pdvFilialId, input.date, signal, deadlineAt, { requireNative: false });
    const operatorNameById = await collector.names(signal, deadlineAt);
    const built = buildCashClosureFromPdv(source.coupons, {
      workspaceId: input.workspaceId,
      kioskId: kiosk.id,
      kioskName: kiosk.name,
      pdvFilialId: kiosk.pdvFilialId,
      date: input.date,
      operatorNameById,
      cashMovements: source.cashMovements, collectedDates: source.collectedDates, movementDates: source.movementDates, nativeConferences: source.officialRaw,
    });
    const result = await upsertClosureFromPdv(built, input.actor, { nativeConferences: source.officialRaw, createOnly: input.createOnly, recoverPdvReview: input.recoverPdvReview, observedAt, openRegisterOperatorIds: source.openRegisterOperatorIds });
    // Best effort: a sangria that cannot be reconciled automatically stays open for the finance panel.
    if (!input.createOnly && !input.recoverPdvReview && input.context) await autoLinkAppPreLinks(result.closure.id, input.context).catch(() => undefined);
    return { ...result, nativeSourceStatus: source.nativeStatus };
  } catch (error) {
    if (!input.createOnly && !input.recoverPdvReview) await recordCashClosureSyncError({
      workspaceId: input.workspaceId,
      kioskId: kiosk.id,
      kioskName: kiosk.name,
      pdvFilialId: kiosk.pdvFilialId,
      date: input.date,
      error: "Falha ao sincronizar com o PDV Legal.",
    });
    throw error;
  }
}
