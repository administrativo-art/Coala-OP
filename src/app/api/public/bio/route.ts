import { secureRoute } from "@/lib/security/secure-route.server";
import { publicRoute } from "@/lib/security/portal-route.server";
import { NextResponse } from "next/server";

import { dbAdmin } from "@/lib/firebase-admin";

import { publicBioProjection } from "@/lib/public-bio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(publicRoute("GET", "/api/public/bio"), async () => {
  const snapshot = await dbAdmin.collection("public_site_settings").doc("coala-bio").get();
  const page = publicBioProjection(snapshot.get("published"));
  return NextResponse.json({ page }, {
    headers: {
      "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=60",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
