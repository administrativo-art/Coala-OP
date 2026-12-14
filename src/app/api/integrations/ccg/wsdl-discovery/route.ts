import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-server';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { createCcgDiscoveryEnforcer, executeCcgDiscovery } from '@/lib/barcode/ccg/backend-discovery';
import { ccgRuntimeConfiguration, readExistingCcgManagedPem } from '@/lib/barcode/ccg/backend-discovery.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'integrations.ccg.wsdl-discovery.read', version: 1,
  surface: { method: 'GET', path: '/api/integrations/ccg/wsdl-discovery' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'ccg-managed-issuer-admin' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'none' }, effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const enforcer = createCcgDiscoveryEnforcer(requireUser, ccgRuntimeConfiguration);
export const GET = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await executeCcgDiscovery(security.resource, readExistingCcgManagedPem), { headers: { 'Cache-Control': 'private, no-store' } }));
