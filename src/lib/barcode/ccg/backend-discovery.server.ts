import 'server-only';
import { WORKSPACE_ID } from '@/lib/workspace';
import type { CcgDiscoveryConfiguration } from './backend-discovery';

/** Public binding configuration only. Default closed until purpose is explicitly activated. */
export function ccgRuntimeConfiguration(): CcgDiscoveryConfiguration {
  return { enabled: process.env.CCG_WSDL_DISCOVERY_ENABLED === 'true',
    identitySource: process.env.CCG_MANAGED_IDENTITY_SOURCE ?? '',
    expectedCnpj: process.env.CCG_EXPECTED_SIGNER_CNPJ ?? '', workspaceId: WORKSPACE_ID };
}
export function ccgLookupRuntimeConfiguration(): CcgDiscoveryConfiguration {
  return { enabled: process.env.CCG_GTIN_LOOKUP_ENABLED === 'true',
    identitySource: process.env.CCG_MANAGED_IDENTITY_SOURCE ?? '',
    expectedCnpj: process.env.CCG_EXPECTED_SIGNER_CNPJ ?? '', workspaceId: WORKSPACE_ID };
}
/** Existing managed source. No new secret reference can be selected by a caller. */
export function readExistingCcgManagedPem() { return process.env.REP_P_ICP_SIGNER_PEM; }
