import { addDays, format } from "date-fns";
import { NextRequest, NextResponse } from "next/server";
import { FieldPath } from "firebase-admin/firestore";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { toRouteAccessError } from "@/lib/security/route-access.server";
import { parseReturnRequestPage, returnRequestCreateSchema, returnRequestCursor, RETURN_REQUEST_PAGE_SIZE } from "@/features/return-requests/lib/schema";
import type { z } from "zod";

import { createManualTask, ensureTaskProject, ensureTaskSubproject } from "@/features/tasks/lib/server";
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
export const POST = secureRoute({ contract: createContract, enforcer: createEnforcer }, async ({ security: { actor: context, input: body } }) => {

    const tipo = body.tipo;
    const insumoId = body.insumoId;
    const lote = body.lote.trim();
    const quantidade = body.quantidade;
    const motivo = body.motivo.trim();

    const productSnap = await dbAdmin.collection("products").doc(insumoId).get();
    if (!productSnap.exists) {
      return NextResponse.json({ error: "Insumo não encontrado." }, { status: 404 });
    }

    const productData = productSnap.data() ?? {};
    const productName =
      typeof productData.name === "string" && productData.name.trim()
        ? productData.name
        : body.insumoId;

    const today = format(new Date(), "yyyy-MM-dd");
    const counterRef = dbAdmin.collection("counters").doc(`returnRequests_${today}`);
    const requestRef = dbAdmin.collection("returnRequests").doc();

    const { requestPayload, newCount } = await dbAdmin.runTransaction(async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const currentCount = Number(counterSnap.data()?.count ?? 0);
      const nextCount = currentCount + 1;
      const prefix = body.tipo === "devolucao" ? "DEV" : "BON";
      const sequence = String(nextCount).padStart(4, "0");
      const numero = `${prefix}-${today.replace(/-/g, "")}-${sequence}`;
      const now = new Date();
      const nowIso = now.toISOString();

      const payload: Omit<ReturnRequest, "id"> = {
        numero,
        insumoId,
        insumoNome: productName,
        lote,
        quantidade,
        tipo,
        motivo,
        status: "em_andamento",
        dataPrevisaoRetorno: addDays(now, 45).toISOString(),
        historico: [
          {
            statusAnterior: "em_andamento",
            statusNovo: "em_andamento",
            changedBy: {
              userId: context.userDoc.id,
              username: context.userDoc.username,
            },
            changedAt: nowIso,
            detalhes: "Chamado criado.",
          },
        ],
        checklist: {},
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: {
          userId: context.userDoc.id,
          username: context.userDoc.username,
        },
      } as Omit<ReturnRequest, "id">;

      return { requestPayload: payload, newCount: nextCount };
    });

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

    const task = await createManualTask({
      context,
      input: {
        title: `Avaria ${requestPayload.numero}: ${productName}`,
        description: [
          `Tipo: ${tipo === "devolucao" ? "Devolução" : "Bonificação"}`,
          `Insumo: ${productName}`,
          `Lote: ${lote}`,
          `Quantidade: ${quantidade}`,
          `Motivo: ${motivo}`,
        ].join("\n"),
        assigneeType: "role",
        assigneeId: RETURN_REQUEST_ASSIGNEE_ID,
        origin: {
          kind: "legacy",
          type: "return_request",
          id: requestRef.id,
        },
        projectId,
        subprojectId,
        subprojectName: "Avarias e devoluções",
        priority: "high",
        watcherUserIds: [context.userDoc.id],
        visibilityScope: "workspace",
        originLink: RETURN_REQUEST_ORIGIN_LINK,
      },
    });

    const finalPayload = { ...requestPayload, taskId: task.id };
    await dbAdmin.runTransaction(async (tx) => {
      tx.set(requestRef, finalPayload);
      tx.set(counterRef, { count: newCount }, { merge: true });
    });

    const created = { id: requestRef.id, ...finalPayload } as ReturnRequest;

    return NextResponse.json({ request: created }, { status: 201 });
});
