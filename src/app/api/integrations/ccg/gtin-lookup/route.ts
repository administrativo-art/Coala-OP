import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth-server';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { createCcgLookupEnforcer, executeCcgLookup } from '@/lib/barcode/ccg/backend-lookup';
import { ccgLookupRuntimeConfiguration, readExistingCcgManagedPem } from '@/lib/barcode/ccg/backend-discovery.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'integrations.ccg.gtin-lookup.read', version: 1,
  surface: { method: 'GET', path: '/api/integrations/ccg/gtin-lookup' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'ccg-managed-issuer-admin' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'ccg-gtin-query-v1', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const enforcer = createCcgLookupEnforcer(requireUser, ccgLookupRuntimeConfiguration);
export const GET = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await executeCcgLookup(security.resource, security.input.gtin, readExistingCcgManagedPem), { headers: { 'Cache-Control': 'private, no-store' } }));
