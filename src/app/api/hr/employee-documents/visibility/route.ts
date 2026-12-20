import { NextRequest, NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { requireUser, type ServerUserContext } from "@/lib/auth-server";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { normalizeDocumentVisibilityConfig } from "@/lib/hr/employee-document-access";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { toRouteAccessError } from "@/lib/security/route-access.server";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import type { DocumentVisibilityConfig } from "@/types/rh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const levels = z.record(z.string().min(1).max(160).regex(/^[\w-]+$/), z.enum([
  "public", "restricted_partial", "restricted_total", "confidential",
]));
const schema = z.object({
  version: z.literal("coala-rh-documents-v1"),
  categories: levels,
  document_types: levels,
}).strict();

type Context = { params: Promise<Record<string, never>> };
function visibilityRoute(method: "GET" | "PUT") {
  const read = method === "GET";
  const contract = defineSecurityContract({
    schemaVersion: 1, version: 1,
    id: read ? "hr.document-visibility.read" : "hr.document-visibility.update",
    surface: { method, path: "/api/hr/employee-documents/visibility" },
    exposure: "authenticated", identity: { kind: "active-user" },
    authorization: { kind: "custom", strategy: read ? "collaborators-edit" : "default-admin" },
    resourceScope: { kind: "none" }, // Política global, independente da unidade do colaborador.
    input: { kind: "none" },
    effects: read ? { mode: "read", audit: "none" } : { mode: "write", audit: "server-authoritative" },
    errorExposure: "sanitized",
  });
  const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext>(contract, {
    authenticate: ({ request }) => requireUser(request).catch(cause => { throw toRouteAccessError(cause, "DOCUMENT_VISIBILITY"); }),
    authorize: ({ actor }) => {
      if (actor.isDefaultAdmin || (read && actor.permissions.dp.collaborators.edit)) return;
      throw new AppError({ code: "DOCUMENT_VISIBILITY_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para esta configuração." });
    },
  });
  return { contract, enforcer };
}

export const GET = secureRoute(visibilityRoute("GET"), async () => {
  const snap = await hrDbAdmin.collection("schema").doc("field_map").get();
  return NextResponse.json({
    documentVisibility: normalizeDocumentVisibilityConfig(snap.get("document_visibility") as DocumentVisibilityConfig | undefined),
  }, { headers: { "Cache-Control": "private, no-store" } });
});

export const PUT = secureRoute(visibilityRoute("PUT"), async ({ request, security: { actor } }) => {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError({ code: "DOCUMENT_VISIBILITY_INVALID", kind: "VALIDATION", safeMessage: "Configuração inválida." });
  const documentVisibility = normalizeDocumentVisibilityConfig(parsed.data);
  const now = Timestamp.now();
  const ref = hrDbAdmin.collection("schema").doc("field_map");
  const batch = hrDbAdmin.batch();
  batch.set(ref, { document_visibility: documentVisibility, updated_at: now, updated_by: actor.decoded.uid },
    { mergeFields: ["document_visibility", "updated_at", "updated_by"] });
  batch.create(ref.collection("audit").doc(), {
    action: "DOCUMENT_VISIBILITY_UPDATED", actorId: actor.decoded.uid,
    actorName: actor.userDoc.username ?? actor.decoded.uid, documentVisibility, at: now,
  });
  await batch.commit();
  return NextResponse.json({ ok: true, documentVisibility });
});
