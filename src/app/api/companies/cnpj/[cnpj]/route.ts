import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { CompanyLookupService } from '@/lib/company/company-lookup-service';
import { InternalCompanyRepository } from '@/lib/company/internal-company-repository';
import { canLookupCompany } from '../../_auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export const GET = secureRoute(employeeRoute<{ params: Promise<{ cnpj: string }> }>(
  "GET", "/api/companies/cnpj/[cnpj]", "companies.canLookupCompany", canLookupCompany,
), async ({ routeContext: context, security }) => {
  const userContext = security.actor;
  if (!userContext) return jsonError('Não autorizado.', 401);
  if (!canLookupCompany(userContext)) return jsonError('Sem permissão para consultar CNPJ.', 403);

  const { cnpj } = await context.params;
  const service = new CompanyLookupService(new InternalCompanyRepository(dbAdmin));
  const result = await service.lookup(cnpj, userContext.decoded.uid);
  if (!result.canManualRegister && !result.found) {
    return NextResponse.json(result, { status: 400 });
  }

  return NextResponse.json(result);
});
