import { NextResponse } from "next/server";

import { revalidateFinancialInboxSender } from "@/features/financial/inbox/revalidate-sender.server";
import { analyzeFinancialInboxMessage } from "@/features/financial/inbox/workflow.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { assertInboxResponse, financialRoute } from "@/features/financial/lib/financial-route.server";

export const runtime = "nodejs";

export const POST = secureRoute(financialRoute("inbox.analyze"), async ({ security }) => {
  const actor = security.actor;
  const id = security.resource.id;
  await revalidateFinancialInboxSender(id, actor.workspace_id);
  const message = await analyzeFinancialInboxMessage(id, actor.workspace_id);
  assertInboxResponse(actor, message);
  return NextResponse.json({ message }, { headers: { "Cache-Control": "private, no-store" } });
});
