import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { schedulerAllowed } from "@/features/instagram-scheduler/access.server";
import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";

import { serializeInstagramSchedule } from "@/features/instagram-scheduler/serialize.server";
import {
  legacyMarketingDbAdmin,
  marketingDbAdmin,
  shouldReadLegacyMarketingDatabase,
} from "@/lib/firebase-marketing-admin";
import { AppError } from "@/lib/observability/app-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isMissingIndexError(cause: unknown) {
  const code = (cause as { code?: unknown } | null)?.code;
  return code === 9 || code === "9" || code === "failed-precondition";
}

function scheduledAtMillis(doc: { data(): Record<string, unknown> | undefined }) {
  const value = doc.data()?.scheduledAt as { toMillis?: () => number } | undefined;
  return typeof value?.toMillis === "function" ? value.toMillis() : 0;
}

async function listWorkspaceScheduleFrom(db: Firestore, workspaceId: string) {
  const collection = db.collection("instagramScheduledPosts");
  try {
    const snapshot = await collection
      .where("workspace_id", "==", workspaceId)
      .orderBy("scheduledAt", "desc")
      .limit(100)
      .get();
    return snapshot.docs;
  } catch (cause) {
    if (!isMissingIndexError(cause)) throw cause;
    const snapshot = await collection
      .where("workspace_id", "==", workspaceId)
      .limit(100)
      .get();
    return snapshot.docs.sort((left, right) => scheduledAtMillis(right) - scheduledAtMillis(left));
  }
}

export const GET = secureRoute({
  ...employeeRoute("GET", "/api/integrations/instagram/schedule", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "listInstagramSchedule" },
}, async ({ security }) => {
    const context = security.actor;
    const [currentDocs, legacyDocs] = await Promise.all([
      listWorkspaceScheduleFrom(marketingDbAdmin, context.workspace_id),
      shouldReadLegacyMarketingDatabase()
        ? listWorkspaceScheduleFrom(legacyMarketingDbAdmin, context.workspace_id)
        : Promise.resolve([]),
    ]);
    const byId = new Map(legacyDocs.map((doc) => [doc.id, doc]));
    currentDocs.forEach((doc) => byId.set(doc.id, doc));
    const docs = [...byId.values()]
      .filter((doc) => doc.data()?.hiddenFromGrid !== true)
      .sort((left, right) => scheduledAtMillis(right) - scheduledAtMillis(left))
      .slice(0, 100);

    return NextResponse.json(
      { items: docs.map(serializeInstagramSchedule) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
});

export const POST = secureRoute({
  ...employeeRoute("POST", "/api/integrations/instagram/schedule", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "createInstagramSchedule" },
}, async () => {
    throw new AppError({
      code: "INSTAGRAM_EDITORIAL_POST_REQUIRED",
      kind: "CONFLICT",
      safeMessage: "Crie o post em Planejado e conclua as aprovações antes de agendar.",
      reportable: false,
    });
});
