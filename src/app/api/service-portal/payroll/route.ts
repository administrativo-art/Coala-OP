import { NextResponse } from 'next/server';
import { portalPayrollEnforcer, portalPayrollContract, portalPayrollHeaders as headers } from '@/features/service-portal/payroll-portal-route-security.server';
import { portalPayrollMessage, portalPayrollQuery } from '@/features/service-portal/payroll-portal-schemas';
import { postPortalPayrollMessage, readPortalPayroll } from '@/features/service-portal/payroll-portal.server';
import { secureRoute } from '@/lib/security/secure-route.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const path = '/api/service-portal/payroll';

export const GET = secureRoute({ contract: portalPayrollContract('GET', path, 'portal'),
  enforcer: portalPayrollEnforcer(portalPayrollQuery) }, async ({ security }) =>
  NextResponse.json(await readPortalPayroll(security.actor, security.input), { headers }));
export const POST = secureRoute({ contract: portalPayrollContract('POST', path, 'portal'),
  enforcer: portalPayrollEnforcer(portalPayrollMessage) }, async ({ security }) =>
  NextResponse.json(await postPortalPayrollMessage(security.actor, security.input), { headers }));
