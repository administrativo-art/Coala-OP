import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';
import { replenishmentPolicyEnabled } from '@/lib/replenishment-feature';

export const runtime = 'nodejs';
export const GET = secureRoute({ ...employeeRoute("GET", "/api/stock/replenishment-policy", "stock.replenishment-policy",
  a => a.userDoc.id === a.decoded.uid,
), observability: { source: "api-stock", operation: "read-replenishment-policy" } }, async () => {

  return NextResponse.json({ enabled: replenishmentPolicyEnabled() });
});
