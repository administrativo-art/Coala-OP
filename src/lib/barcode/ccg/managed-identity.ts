export type CcgIssuerScope = Readonly<{ workspaceId: string; issuerId: string; cnpj: string }>;
export type CcgPurpose = 'ccg_wsdl_discovery' | 'ccg_gtin_lookup';
export type CcgManagedCredential = Readonly<{
  scope: CcgIssuerScope;
  purpose: CcgPurpose;
  /** Public leaf + chain. Manager must bind the fiscal taxpayer to this certificate. */
  certificateChainPem: Buffer;
  /** Existing managed PEM stays in this backend callback; never returned by discovery or written to disk. */
  privateKeyPem: Buffer;
}>;

/** Trusted backend-only port. No implementation selects a secret, reads env or reuses REP-P. */
export interface CcgManagedIdentityResolver {
  withCredential<T>(scope: CcgIssuerScope, purpose: CcgPurpose, signal: AbortSignal,
    use: (credential: CcgManagedCredential) => Promise<T>): Promise<T>;
}
