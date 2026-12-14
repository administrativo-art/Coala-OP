import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { Agent, request as nativeRequest, type RequestOptions } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { assertCcgWsdlArtifact } from './wsdl-artifact';
import type { CcgMtlsTransport } from './client';
import { assertCcgProductionReady, CCG_ENDPOINT, CCG_MAX_RESPONSE_BYTES, CCG_TIMEOUT_MS, CcgError } from './contract';
import type { CcgIssuerScope, CcgManagedCredential, CcgManagedIdentityResolver } from './managed-identity';
import { CCG_PUBLIC_AUTHORITIES } from './public-trust';

export const CCG_WSDL_URL = `${CCG_ENDPOINT}?WSDL`;
const host = new URL(CCG_ENDPOINT).hostname;
type Discovery = { source: typeof CCG_WSDL_URL; retrievedAt: string; httpStatus: number; sha256: string; bytes: number;
  outcome: 'artifact' | 'http_refusal'; bindingVerified: false; artifact?: Uint8Array };
type Options = { request?: typeof nativeRequest; clock?: () => Date; timeoutMs?: number };

/** Returns only pinned public trust, never process/global CA state. */
export function ccgPublicTrust() {
  try {
    const certificates = CCG_PUBLIC_AUTHORITIES.map(item => {
      const certificate = new X509Certificate(item.pem);
      if (createHash('sha256').update(certificate.raw).digest('hex') !== item.derSha256) throw new Error();
      return certificate;
    });
    if (!certificates[0].ca || !certificates[1].ca || !certificates[0].verify(certificates[0].publicKey)
      || !certificates[1].verify(certificates[0].publicKey)) throw new Error();
    return CCG_PUBLIC_AUTHORITIES.map(item => item.pem);
  } catch { throw new CcgError('TRUST_INVALID'); }
}

function checkScope(scope: CcgIssuerScope) {
  if (!scope || !/^[A-Za-z0-9_-]{1,170}$/.test(scope.workspaceId) || !/^[A-Za-z0-9_-]{1,170}$/.test(scope.issuerId)
    || !/^\d{14}$/.test(scope.cnpj)) throw new CcgError('IDENTITY_INVALID');
}

function identityAgent(scope: CcgIssuerScope, credential: CcgManagedCredential, now: Date) {
  let ownedKey: Buffer | undefined; let ownedCertificate: Buffer | undefined;
  try {
    if (!credential || credential.purpose !== 'ccg_wsdl_discovery' || credential.scope.workspaceId !== scope.workspaceId
      || credential.scope.issuerId !== scope.issuerId || credential.scope.cnpj !== scope.cnpj
      || !Buffer.isBuffer(credential.privateKeyPem) || credential.privateKeyPem.length > 64 * 1024
      || !Buffer.isBuffer(credential.certificateChainPem) || credential.certificateChainPem.length > 64 * 1024) throw new Error();
    ownedCertificate = Buffer.from(credential.certificateChainPem);
    ownedKey = Buffer.from(credential.privateKeyPem);
    const certificate = new X509Certificate(ownedCertificate);
    const privateKey = createPrivateKey(ownedKey);
    if (!Number.isFinite(now.getTime()) || !certificate.checkPrivateKey(privateKey) || now.getTime() < Date.parse(certificate.validFrom)
      || now.getTime() > Date.parse(certificate.validTo)) throw new Error();
    const agent = new Agent({ keepAlive: false, maxSockets: 1, ca: ccgPublicTrust(), cert: ownedCertificate,
      key: ownedKey, rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: host, checkServerIdentity });
    return { agent, dispose() { try { agent.destroy(); } finally { ownedKey?.fill(0); ownedCertificate?.fill(0); } } };
  } catch (error) { ownedKey?.fill(0); ownedCertificate?.fill(0); if (error instanceof CcgError) throw error; throw new CcgError('IDENTITY_INVALID'); }
}

function discoverRequest(agent: Agent, signal: AbortSignal, request: typeof nativeRequest, now: () => Date): Promise<Discovery> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const safeReject = (error: CcgError) => { if (!settled) { settled = true; reject(error); } };
    const options: RequestOptions = { method: 'GET', agent, servername: host, rejectUnauthorized: true,
      minVersion: 'TLSv1.2', checkServerIdentity, headers: { Accept: 'application/wsdl+xml, application/xml, text/xml', 'Accept-Encoding': 'identity' } };
    const req = request(new URL(CCG_WSDL_URL), options, response => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) { safeReject(new CcgError('REDIRECT_REFUSED')); req.destroy(); return; }
      const length = response.headers['content-length'];
      const encoding = response.headers['content-encoding'];
      if ((length && (!/^\d+$/.test(length) || Number(length) > CCG_MAX_RESPONSE_BYTES))
        || (encoding && encoding !== 'identity')) { safeReject(new CcgError('RESPONSE_TOO_LARGE')); req.destroy(); return; }
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > CCG_MAX_RESPONSE_BYTES) { safeReject(new CcgError('RESPONSE_TOO_LARGE')); req.destroy(); return; }
        chunks.push(chunk);
      });
      response.on('error', () => safeReject(new CcgError('TRANSPORT_FAILED')));
      response.on('aborted', () => safeReject(new CcgError('TRANSPORT_FAILED')));
      response.on('end', () => {
        if (settled) return;
        try {
          const artifact = Buffer.concat(chunks, size);
          const metadata = { source: CCG_WSDL_URL as typeof CCG_WSDL_URL, retrievedAt: now().toISOString(), httpStatus: status,
            sha256: createHash('sha256').update(artifact).digest('hex'), bytes: size, bindingVerified: false as const };
          if (status !== 200) { settled = true; resolve({ ...metadata, outcome: 'http_refusal' }); return; }
          assertCcgWsdlArtifact(artifact);
          settled = true; resolve({ ...metadata, outcome: 'artifact', artifact });
        } catch { safeReject(new CcgError('DISCOVERY_INVALID')); }
      });
    });
    const abort = () => { safeReject(new CcgError('TIMEOUT')); req.destroy(); };
    signal.addEventListener('abort', abort, { once: true });
    req.once('close', () => signal.removeEventListener('abort', abort));
    req.on('error', () => safeReject(new CcgError('TRANSPORT_FAILED')));
    if (signal.aborted) abort(); else req.end();
  });
}

/** No network at construction. Only explicit backend discovery can use a managed identity. */
export function createCcgHttpsAdapter(resolver: CcgManagedIdentityResolver, options: Options = {}) {
  const timeoutMs = options.timeoutMs ?? CCG_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > CCG_TIMEOUT_MS) throw new CcgError('INPUT_INVALID');
  const now = options.clock ?? (() => new Date());
  return {
    async discoverWsdl(scope: CcgIssuerScope): Promise<Discovery> {
      checkScope(scope);
      const requestedScope = Object.freeze({ ...scope });
      const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { controller.abort(); reject(new CcgError('TIMEOUT')); }, timeoutMs); });
        return await Promise.race([resolver.withCredential(requestedScope, 'ccg_wsdl_discovery', controller.signal, async credential => {
          if (controller.signal.aborted) throw new CcgError('TIMEOUT');
          const owned = identityAgent(requestedScope, credential, now());
          try { return await discoverRequest(owned.agent, controller.signal, options.request ?? nativeRequest, now); }
          finally { owned.dispose(); }
        }), timeout]);
      } catch (error) { if (error instanceof CcgError) throw error; throw new CcgError('TRANSPORT_FAILED'); }
      finally { if (timer) clearTimeout(timer); }
    },
    async exchange(_request: Parameters<CcgMtlsTransport['exchange']>[0]): Promise<Uint8Array> {
      return assertCcgProductionReady();
    },
  } satisfies CcgMtlsTransport & { discoverWsdl(scope: CcgIssuerScope): Promise<Discovery> };
}
