import "server-only";

import type { ServerUserContext } from "@/lib/auth-server";
import { dbAdmin } from "@/lib/firebase-admin";
import { AppError } from "@/lib/observability/app-error";
import { canAccessUnit } from "@/lib/unit-access";
import { WORKSPACE_ID } from "@/lib/workspace";
import type { StockAuditSession } from "@/types";
import { cancelStockCountSession, completeStockCountSession, isStockCountOwner, saveStockCountDraft } from "./lib/finalize";
import { cancelStockCountTaskSafely, syncStockCountTaskSafely } from "./lib/task-sync";
import { OWN_OPEN_STOCK_COUNT_SESSION_LIMIT } from "./lib/visibility";
import {
  applyMobileCountEntries,
  cancelMobileCountSchema,
  MOBILE_COUNT_EXIT_REASONS,
  mobileCountPhotoUrl,
  parseProductPhotoDataUri,
  saveMobileCountSchema,
  startMobileCountSchema,
  toMobileCountItem,
} from "./mobile-count";

/** A unit with more lots than this needs the count split by area before the app can handle it. */
// The authoritative shared builder bounds lots and caches product/base IDs.
import { startStockCountSession } from './session-builder.server';
import { isStockCountV2, STOCK_COUNT_LEGACY_MESSAGE } from './quantity-contract';

function failure(code: string, safeMessage: string, kind: "VALIDATION" | "AUTHORIZATION" | "NOT_FOUND" | "CONFLICT" = "CONFLICT"): never {
  throw new AppError({ code: `MOBILE_COUNT_${code}`, kind, safeMessage });
}

/** Own permission of the app list: counting in the web system does not grant counting in the app. */
export function assertCanPerformMobileCount(actor: ServerUserContext) {
  if (!actor.isDefaultAdmin && actor.permissions.app?.stockCount?.perform !== true) {
    failure("FORBIDDEN", "Sua conta não possui permissão para contar estoque pelo aplicativo.", "AUTHORIZATION");
  }
}

/**
 * Photo and counting instruction come from the product registration at read time, as in the web
 * count; they are not stored in the session, so a photo added later shows up in an open count.
 */
async function sessionPayload(session: StockAuditSession) {
  const items = session.items ?? [];
  const productIds = [...new Set(items.map((item) => item.productId).filter(Boolean))];
  const snapshots = productIds.length ? await dbAdmin.getAll(...productIds.map((id) => dbAdmin.collection("products").doc(id))) : [];
  const media = new Map(snapshots.filter(snapshot => (snapshot.get('workspaceId') ?? 'coala') === session.workspaceId).map((snapshot) => [snapshot.id, {
    imageUrl: mobileCountPhotoUrl(snapshot.id, snapshot.get("imageUrl")),
    countingInstruction: typeof snapshot.get("countingInstruction") === "string" ? String(snapshot.get("countingInstruction")).trim().slice(0, 400) || null : null,
  }]));
  return {
    id: session.id,
    kioskId: session.kioskId,
    kioskName: session.kioskName,
    status: session.status,
    quantityContractVersion: session.quantityContractVersion ?? null,
    editable: session.status === 'pending_review' && isStockCountV2(session),
    reviewMessage: isStockCountV2(session) ? null : STOCK_COUNT_LEGACY_MESSAGE,
    startedAt: session.startedAt,
    // Last save on the server: the app compares it with a draft left on the phone and keeps the newer one.
    updatedAt: typeof (session as { updatedAt?: unknown }).updatedAt === "string" ? (session as { updatedAt?: string }).updatedAt : null,
    items: items.map((item) => ({ ...toMobileCountItem(isStockCountV2(session) ? item : { ...item, measurement: undefined }), imageUrl: media.get(item.productId)?.imageUrl ?? null, countingInstruction: media.get(item.productId)?.countingInstruction ?? null })),
  };
}

async function ownOpenSessions(actor: ServerUserContext, transaction: FirebaseFirestore.Transaction) {
  // Bounded by owner and status; unit scope is rechecked in memory because access can change after a session starts.
  const snapshot = await transaction.get(dbAdmin.collection("stockAuditSessions")
    .where("workspaceId", "==", actor.workspace_id)
    .where("auditedBy.userId", "==", actor.userDoc.id)
    .where("status", "==", "pending_review")
    .limit(OWN_OPEN_STOCK_COUNT_SESSION_LIMIT));
  return snapshot.docs
    .map((document) => ({ ...document.data(), id: document.id }) as StockAuditSession)
    .filter((session) => canAccessUnit(actor.userDoc, session.kioskId, { isDefaultAdmin: actor.isDefaultAdmin }));
}

/** Units the operator may count and the counts they left open. */
export async function loadMobileCountContext(actor: ServerUserContext) {
  assertCanPerformMobileCount(actor);
  const { unitDocs, sessions } = await dbAdmin.runTransaction(async transaction => {
    const sessions = await ownOpenSessions(actor, transaction);
    const page = await transaction.get(dbAdmin.collection('kiosks').limit(201));
    const byId = new Map<string, FirebaseFirestore.DocumentSnapshot>(page.docs.map(doc => [doc.id, doc]));
    const missing = [...new Set(sessions.map(session => session.kioskId))]
      .filter(id => id && !id.includes('/') && !byId.has(id));
    if (missing.length) {
      const extra = await transaction.getAll(...missing.map(id => dbAdmin.collection('kiosks').doc(id)));
      for (const doc of extra) if (doc.exists) byId.set(doc.id, doc);
    }
    return { unitDocs: [...byId.values()], sessions };
  });
  const units = unitDocs
    .filter((document) => (document.get("workspaceId") ?? 'coala') === actor.workspace_id && canAccessUnit(actor.userDoc, document.id, { isDefaultAdmin: actor.isDefaultAdmin }))
    .map((document) => ({ id: document.id, name: String(document.get("name") || document.get("displayName") || document.id) }))
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
  return {
    units,
    openSessions: sessions.filter(session => units.some(unit => unit.id === session.kioskId)).map((session) => ({ id: session.id, kioskId: session.kioskId, kioskName: session.kioskName, startedAt: session.startedAt, itemCount: session.items?.length ?? 0 })),
    exitReasons: MOBILE_COUNT_EXIT_REASONS,
  };
}

/** Opens a count for the unit, or returns the one this operator already has open there. */
export async function startMobileCount(raw: unknown, actor: ServerUserContext) {
  assertCanPerformMobileCount(actor);
  const parsed = startMobileCountSchema.safeParse(raw);
  if (!parsed.success) failure("INPUT_INVALID", "Unidade inválida.", "VALIDATION");
  const { kioskId } = parsed.data;
  if (!canAccessUnit(actor.userDoc, kioskId, { isDefaultAdmin: actor.isDefaultAdmin })) {
    failure("UNIT_FORBIDDEN", "A unidade não está no escopo da sua conta.", "AUTHORIZATION");
  }
  const result = await startStockCountSession({ context: actor, kioskId, restartSessionId: parsed.data.restartSessionId, source: 'coala-notas-android' });
  if (result.replaced) await cancelStockCountTaskSafely({ context: actor, sessionId: result.replaced.id, taskId: result.replaced.taskId, label: 'mobile-restart' });
  await syncStockCountTaskSafely({ context: actor, session: result.session, label: 'create' });
  return { session: await sessionPayload(result.session), resumed: result.resumed };
}

/**
 * Photo of a product whose registration stores the image inside the document. One document read;
 * any operator who may count may see product photos, which carry no unit or cost data.
 */
export async function loadMobileCountPhoto(productId: string, actor: ServerUserContext) {
  assertCanPerformMobileCount(actor);
  const product = await dbAdmin.collection("products").doc(productId).get();
  if ((product.get('workspaceId') ?? 'coala') !== actor.workspace_id) failure("PHOTO_NOT_FOUND", "Foto não encontrada.", "NOT_FOUND");
  const photo = parseProductPhotoDataUri(product.get("imageUrl"));
  if (!photo) failure("PHOTO_NOT_FOUND", "Foto não encontrada.", "NOT_FOUND");
  return { contentType: photo.contentType, bytes: Buffer.from(photo.base64, "base64") };
}

/**
 * Cancels an open count, by the same rule as the web: only who started it, only while open.
 * Nothing was applied to stock yet, so removing the session undoes it entirely.
 */
export async function cancelMobileCount(raw: unknown, actor: ServerUserContext) {
  assertCanPerformMobileCount(actor);
  const parsed = cancelMobileCountSchema.safeParse(raw);
  if (!parsed.success) failure("INPUT_INVALID", "Contagem inválida.", "VALIDATION");
  const result = await cancelStockCountSession({ context: actor, sessionId: parsed.data.sessionId });
  if (!result.alreadyCancelled) await cancelStockCountTaskSafely({ context: actor, sessionId: parsed.data.sessionId, taskId: result.taskId, label: 'mobile-cancel' });
  return { cancelled: true, alreadyCancelled: result.alreadyCancelled };
}

/** Saves the draft or, with `complete`, applies the count to stock through the same transaction the web uses. */
export async function saveMobileCount(raw: unknown, actor: ServerUserContext) {
  assertCanPerformMobileCount(actor);
  const parsed = saveMobileCountSchema.safeParse(raw);
  if (!parsed.success) failure("INPUT_INVALID", parsed.error.issues[0]?.message ?? "Contagem inválida.", "VALIDATION");
  const input = parsed.data;
  const reference = dbAdmin.collection("stockAuditSessions").doc(input.sessionId);
  const snapshot = await reference.get();
  const session = { ...(snapshot.data() ?? {}), id: snapshot.id } as StockAuditSession;
  if (!snapshot.exists || session.workspaceId !== actor.workspace_id || !session.kioskId || !isStockCountOwner(actor, session)
    || !canAccessUnit(actor.userDoc, session.kioskId, { isDefaultAdmin: actor.isDefaultAdmin })) {
    failure("NOT_FOUND", "Contagem não encontrada.", "NOT_FOUND");
  }
  const unit = await dbAdmin.collection('kiosks').doc(session.kioskId).get();
  if (!unit.exists || (unit.get('workspaceId') ?? 'coala') !== actor.workspace_id) failure("NOT_FOUND", "Contagem não encontrada.", "NOT_FOUND");
  if (session.status === "completed") return { status: "completed" as const, alreadyCompleted: true, adjustedLots: 0 };
  if (!isStockCountV2(session)) failure('LEGACY_REVIEW_REQUIRED', STOCK_COUNT_LEGACY_MESSAGE);
  const applied = applyMobileCountEntries(session.items ?? [], input.entries);
  if (!applied.ok) failure("ENTRIES_INVALID", applied.error, "VALIDATION");
  const adjustedLots = applied.items.filter((item) => item.finalQuantity !== item.systemQuantity).length;

  if (!input.complete) {
    await saveStockCountDraft({ context: actor, sessionId: input.sessionId, items: applied.items, basis: 'packages' });
    await syncStockCountTaskSafely({ context: actor, session: { ...session, items: applied.items }, label: "update" });
    return { status: "pending_review" as const, alreadyCompleted: false, adjustedLots };
  }
  const result = await completeStockCountSession({ context: actor, sessionId: input.sessionId, items: applied.items, basis: 'packages' }).catch((cause) => {
    // The shared finalizer signals business conflicts with a numeric code and a message written for the operator.
    const code = (cause as { code?: number }).code;
    if (typeof code === "number" && code >= 400 && code < 500) failure("COMPLETE_REJECTED", (cause as Error).message, code === 404 ? "NOT_FOUND" : "CONFLICT");
    throw cause;
  });
  await syncStockCountTaskSafely({ context: actor, session: result.session, label: "complete" });
  return { status: "completed" as const, alreadyCompleted: result.alreadyCompleted, adjustedLots };
}
