import { addDays, format } from "date-fns";
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { FieldPath } from "firebase-admin/firestore";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { toRouteAccessError } from "@/lib/security/route-access.server";
import { parseReturnRequestPage, returnRequestCreateSchema, returnRequestCursor, RETURN_REQUEST_PAGE_SIZE } from "@/features/return-requests/lib/schema";
import type { z } from "zod";

import { prepareManualTask, ensureTaskProject, ensureTaskSubproject } from "@/features/tasks/lib/server";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { dbAdmin } from "@/lib/firebase-admin";
import { type ReturnRequest } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RETURN_REQUEST_ASSIGNEE_ID = "__return_request_handler__";
const RETURN_REQUEST_ORIGIN_LINK = "/dashboard/stock/returns";
const STOCK_TASK_PROJECT_SLUG = "stock";
const RETURN_REQUEST_SUBPROJECT_SLUG = "return-requests";

function canReadRequests(context: Awaited<ReturnType<typeof requireUser>>) {
  return context.isDefaultAdmin || !!context.permissions?.stock?.returns?.view;
}

function canCreateRequests(context: Awaited<ReturnType<typeof requireUser>>) {
  return context.isDefaultAdmin || !!context.permissions?.stock?.returns?.add;
}

type RouteContext = { params: Promise<Record<string, never>> };
async function authenticate(request: NextRequest) {
  return requireUser(request).catch((cause) => { throw toRouteAccessError(cause, "RETURN_REQUEST"); });
}

const listContract = defineSecurityContract({
  schemaVersion: 1, id: "stock.return-request.list", version: 1,
  surface: { method: "GET", path: "/api/stock/return-requests" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "stock.returns.view" }, resourceScope: { kind: "none" },
  input: { kind: "schema", schema: "stock.return-request.page", unknownFields: "reject" },
  effects: { mode: "read", audit: "none" }, errorExposure: "sanitized",
});
const listEnforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, ReturnType<typeof parseReturnRequestPage>>(listContract, {
  authenticate: ({ request }) => authenticate(request),
  parseInput: ({ request }) => {
    try { return parseReturnRequestPage(request.nextUrl.searchParams); }
    catch (cause) { throw new AppError({ code: "RETURN_REQUEST_PAGE_INVALID", kind: "VALIDATION", safeMessage: "Página de chamados inválida.", cause }); }
  },
  authorize: ({ actor }) => { if (!canReadRequests(actor)) throw new AppError({ code: "RETURN_REQUEST_READ_FORBIDDEN", kind: "AUTHORIZATION" }); },
});
export const GET = secureRoute({ contract: listContract, enforcer: listEnforcer }, async ({ security: { input } }) => {
  let source = dbAdmin.collection("returnRequests").orderBy("createdAt", "desc").orderBy(FieldPath.documentId(), "desc").limit(RETURN_REQUEST_PAGE_SIZE);
  if (input) source = source.startAfter(input.createdAt, input.id);
  const snap = await source.get();
  const requests = snap.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as ReturnRequest);
  return NextResponse.json({ requests, nextCursor: snap.size === RETURN_REQUEST_PAGE_SIZE ? returnRequestCursor(requests.at(-1)!) : null });
});

const createContract = defineSecurityContract({
  schemaVersion: 1, id: "stock.return-request.create", version: 1,
  surface: { method: "POST", path: "/api/stock/return-requests" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "stock.returns.add" }, resourceScope: { kind: "none" },
  input: { kind: "schema", schema: "stock.return-request.create", unknownFields: "strip" },
  effects: { mode: "write", audit: "server-authoritative" }, errorExposure: "sanitized",
});
const createEnforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, z.infer<typeof returnRequestCreateSchema>>(createContract, {
  authenticate: ({ request }) => authenticate(request),
  parseInput: async ({ request }) => {
    const parsed = returnRequestCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: "RETURN_REQUEST_INPUT_INVALID", kind: "VALIDATION", safeMessage: "Payload inválido para abertura da avaria." });
    return parsed.data;
  },
  authorize: ({ actor }) => { if (!canCreateRequests(actor)) throw new AppError({ code: "RETURN_REQUEST_CREATE_FORBIDDEN", kind: "AUTHORIZATION" }); },
});
export const POST = secureRoute({ contract: createContract, enforcer: createEnforcer }, async ({ request, security: { actor: context, input: body } }) => {

    const tipo = body.tipo;
    const insumoId = body.insumoId;
    const lote = body.lote.trim();
    const quantidade = body.quantidade;
    const motivo = body.motivo.trim();

    const idempotencyKey = request.headers.get("idempotency-key")?.trim();
    if (idempotencyKey && (idempotencyKey.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(idempotencyKey))) {
      throw new AppError({ code: "RETURN_REQUEST_KEY_INVALID", kind: "VALIDATION", safeMessage: "Chave da tentativa inválida." });
    }
    const hash = (value: string) => createHash("sha256").update(value).digest("hex");
    const payloadHash = hash(JSON.stringify({ tipo, insumoId, lote, quantidade, motivo }));
    const requestId = idempotencyKey
      ? `rr_${hash(JSON.stringify([context.workspace_id, context.userDoc.id, idempotencyKey]))}`
      : undefined;
    const requestRef = requestId
      ? dbAdmin.collection("returnRequests").doc(requestId)
      : dbAdmin.collection("returnRequests").doc();
    const matchesExisting = (data: Record<string, unknown>) =>
      !!idempotencyKey && data.idempotencyPayloadHash === payloadHash &&
      data.idempotencyUserId === context.userDoc.id && data.idempotencyWorkspaceId === context.workspace_id;
    const taskRef = dbAdmin.collection("tasks").doc(`return_${requestRef.id}`);
    if (idempotencyKey) {
      // Read-only fast path: a committed attempt must not depend on product or task setup.
      // The transaction below checks the same identity again for concurrent requests.
      const existing = await requestRef.get();
      if (existing.exists) {
        const data = existing.data() ?? {};
        if (!matchesExisting(data)) {
          throw new AppError({ code: "RETURN_REQUEST_KEY_CONFLICT", kind: "CONFLICT", httpStatus: 409, safeMessage: "Chave já usada para outro chamado." });
        }
        return NextResponse.json({ request: { id: requestRef.id, ...data } as ReturnRequest });
      }
    }
    const productSnap = await dbAdmin.collection("products").doc(insumoId).get();
    if (!productSnap.exists) {
      return NextResponse.json({ error: "Insumo não encontrado." }, { status: 404 });
    }
    const productData = productSnap.data() ?? {};
    const productName = typeof productData.name === "string" && productData.name.trim()
      ? productData.name : body.insumoId;
    const now = new Date();
    const nowIso = now.toISOString();
    const today = format(now, "yyyy-MM-dd");
    const counterRef = dbAdmin.collection("counters").doc(`returnRequests_${today}`);

    const projectId = await ensureTaskProject(context, {
      slug: STOCK_TASK_PROJECT_SLUG,
      name: "Gestão de Estoque",
      description: "Projeto macro das tarefas operacionais de estoque.",
    });
    const subprojectId = await ensureTaskSubproject(context, {
      projectId,
      slug: RETURN_REQUEST_SUBPROJECT_SLUG,
      name: "Avarias e devoluções",
      description: "Quadro de tarefas geradas por chamados de avaria, devolução e bonificação.",
    });
    // Project, subproject and initial status are prepared before the transaction.
    // The canonical task builder is pure after those lookups; the callback only reads/writes Firestore.
    const makeTask = (numero: string) => prepareManualTask({
      context,
      input: {
        title: `Avaria ${numero}: ${productName}`,
        description: [
          `Tipo: ${tipo === "devolucao" ? "Devolução" : "Bonificação"}`,
          `Insumo: ${productName}`,
          `Lote: ${lote}`,
          `Quantidade: ${quantidade}`,
          `Motivo: ${motivo}`,
        ].join("\n"),
        assigneeType: "role",
        assigneeId: RETURN_REQUEST_ASSIGNEE_ID,
        origin: { kind: "legacy", type: "return_request", id: requestRef.id },
        projectId,
        subprojectId,
        subprojectName: "Avarias e devoluções",
        priority: "high",
        watcherUserIds: [context.userDoc.id],
        visibilityScope: "workspace",
        originLink: RETURN_REQUEST_ORIGIN_LINK,
      },
    });
    // Prepare one payload per possible counter value outside the transaction would be wasteful.
    // Resolve the status once and let the builder accept a title chosen in the callback.
    const taskTemplate = await makeTask("__NUMBER__");

    const result = await dbAdmin.runTransaction(async (tx) => {
      const [existing, counterSnap] = await Promise.all([tx.get(requestRef), tx.get(counterRef)]);
      if (existing.exists) {
        const data = existing.data() ?? {};
        if (!matchesExisting(data)) {
          throw new AppError({ code: "RETURN_REQUEST_KEY_CONFLICT", kind: "CONFLICT", httpStatus: 409, safeMessage: "Chave já usada para outro chamado." });
        }
        return { request: { id: requestRef.id, ...data } as ReturnRequest, created: false };
      }
      const nextCount = Number(counterSnap.data()?.count ?? 0) + 1;
      const prefix = tipo === "devolucao" ? "DEV" : "BON";
      const numero = `${prefix}-${today.replace(/-/g, "")}-${String(nextCount).padStart(4, "0")}`;
      const payload: Omit<ReturnRequest, "id"> & Record<string, unknown> = {
        numero, insumoId, insumoNome: productName, lote, quantidade, tipo, motivo,
        status: "em_andamento",
        dataPrevisaoRetorno: addDays(now, 45).toISOString(),
        historico: [{
          statusAnterior: "em_andamento", statusNovo: "em_andamento",
          changedBy: { userId: context.userDoc.id, username: context.userDoc.username },
          changedAt: nowIso, detalhes: "Chamado criado.",
        }],
        checklist: {}, createdAt: nowIso, updatedAt: nowIso,
        createdBy: { userId: context.userDoc.id, username: context.userDoc.username },
        taskId: taskRef.id,
        ...(idempotencyKey ? {
          idempotencyPayloadHash: payloadHash,
          idempotencyUserId: context.userDoc.id,
          idempotencyWorkspaceId: context.workspace_id,
        } : {}),
      };
      tx.create(requestRef, payload);
      tx.create(taskRef, { ...taskTemplate, title: `Avaria ${numero}: ${productName}` });
      tx.set(counterRef, { count: nextCount }, { merge: true });
      return { request: { id: requestRef.id, ...payload } as ReturnRequest, created: true };
    });
    return NextResponse.json({ request: result.request }, { status: result.created ? 201 : 200 });
});
