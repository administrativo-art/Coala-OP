import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';

import { canManageOperationalUnits } from '@/app/api/dp/_unit-structure';
import { fetchPdvLegalFiliais } from '@/lib/integrations/pdv-legal-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = secureRoute(employeeRoute("GET", "/api/integrations/pdvlegal/filiais", "integrations.pdvlegal.filiais",
  canManageOperationalUnits,
), async () => {
  try {
    const filiais = await fetchPdvLegalFiliais();
    return NextResponse.json({
      filiais,
      checkedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : 'Não foi possível consultar as filiais do PDV Legal.';
    const status = message.includes('permissão') || message.includes('autoriz') ? 403 : 502;
    return NextResponse.json({ error: "Não foi possível consultar as filiais do PDV Legal." }, { status });
  }
});
