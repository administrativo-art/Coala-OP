import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { schedulerAllowed } from "@/features/instagram-scheduler/access.server";
import { NextResponse } from "next/server";

import { fetchInstagramPublishedFeed } from "@/features/instagram-scheduler/meta-graph.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute({
  ...employeeRoute("GET", "/api/integrations/instagram/feed", "marketing.scheduler", schedulerAllowed),
  observability: { source: "api", operation: "listInstagramPublishedFeed" },
}, async () => {
    const result = await fetchInstagramPublishedFeed();
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, max-age=120" },
    });
});
