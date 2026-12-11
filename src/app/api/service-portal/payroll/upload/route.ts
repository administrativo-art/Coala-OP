import { NextResponse } from 'next/server';
import { portalPayrollContract, portalPayrollUploadEnforcer, portalPayrollHeaders as headers } from '@/features/service-portal/payroll-portal-route-security.server';
import { secureRoute } from '@/lib/security/secure-route.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = secureRoute({ contract: portalPayrollContract('POST', '/api/service-portal/payroll/upload', 'upload'),
  enforcer: portalPayrollUploadEnforcer }, async ({ request, security }) =>
  NextResponse.json(await security.resource.receive(request), { headers }));
