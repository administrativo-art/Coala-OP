import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { Agent, request as nativeRequest, type RequestOptions } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { assertCcgWsdlArtifact } from './wsdl-artifact';
import type { CcgMtlsTransport } from './client';
import { assertCcgProductionReady, CCG_BINDING, CCG_ENDPOINT, CCG_MAX_RESPONSE_BYTES, CCG_TIMEOUT_MS, CcgError, validateCcgGtin } from './contract';
import type { CcgIssuerScope, CcgManagedCredential, CcgManagedIdentityResolver, CcgPurpose } from './managed-identity';
import { CCG_PUBLIC_AUTHORITIES } from './public-trust';
import { serializeCcgRequest } from './soap';
import { parseCcgSoapResponse } from './response';
import { ccgMimeCategory } from './response-details';

export const CCG_WSDL_URL = `${CCG_ENDPOINT}?WSDL`;
const host = new URL(CCG_ENDPOINT).hostname;
type Discovery = { source: typeof CCG_WSDL_URL; retrievedAt: string; httpStatus: number; sha256: string; bytes: number;
  outcome: 'artifact' | 'http_refusal'; bindingVerified: false; artifact?: Uint8Array };
type Options = { request?: typeof nativeRequest; clock?: () => Date; timeoutMs?: number; scope?: CcgIssuerScope };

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

function identityAgent(scope: CcgIssuerScope, credential: CcgManagedCredential, now: Date, purpose: CcgPurpose) {
  let ownedKey: Buffer | undefined; let ownedCertificate: Buffer | undefined;
  try {
    if (!credential || credential.purpose !== purpose || credential.scope.workspaceId !== scope.workspaceId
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

type HttpResult = { status: number; contentType: string; body: Uint8Array };
function boundedRequest(agent: Agent, signal: AbortSignal, request: typeof nativeRequest, soap?: Uint8Array): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const safeReject = (error: CcgError) => { if (!settled) { settled = true; reject(error); } };
    const headers: Record<string, string | number> = { Accept: soap ? 'application/soap+xml' : 'application/wsdl+xml, application/xml, text/xml', 'Accept-Encoding': 'identity' };
    if (soap) { headers['Content-Type'] = `application/soap+xml; charset=utf-8; action="${CCG_BINDING.soapAction}"`; headers['Content-Length'] = soap.byteLength; }
    const options: RequestOptions = { method: soap ? 'POST' : 'GET', agent, servername: host, rejectUnauthorized: true,
      minVersion: 'TLSv1.2', checkServerIdentity, headers };
    const req = request(new URL(soap ? CCG_ENDPOINT : CCG_WSDL_URL), options, response => {
      const status = response.statusCode ?? 0;
      const contentType = String(response.headers['content-type'] ?? '');
      const details = { stage: 'http' as const, statusCode: status, mime: ccgMimeCategory(contentType) };
      if (status >= 300 && status < 400) { safeReject(new CcgError('REDIRECT_REFUSED', undefined, { ...details, reason: 'status' })); req.destroy(); return; }
      if (status < 100 || status > 599) { safeReject(new CcgError('TRANSPORT_FAILED', undefined, { ...details, reason: 'status' })); req.destroy(); return; }
      const length = response.headers['content-length'], encoding = response.headers['content-encoding'];
      if (length && (!/^\d+$/.test(length) || Number(length) > CCG_MAX_RESPONSE_BYTES)) {
        safeReject(new CcgError('RESPONSE_TOO_LARGE', undefined, { ...details, reason: /^\d+$/.test(length) ? 'size' : 'length' })); req.destroy(); return;
      }
      if (encoding && encoding !== 'identity') { safeReject(new CcgError('RESPONSE_TOO_LARGE', undefined, { ...details, reason: 'encoding' })); req.destroy(); return; }
      if (soap && status === 200 && !/^application\/soap\+xml(?:;|$)/i.test(contentType)) {
        safeReject(new CcgError('XML_INVALID', undefined, { ...details, reason: 'mime' })); req.destroy(); return;
      }
      const chunks: Buffer[] = []; let size = 0;
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > CCG_MAX_RESPONSE_BYTES) { safeReject(new CcgError('RESPONSE_TOO_LARGE', undefined, { ...details, reason: 'size' })); req.destroy(); return; }
        chunks.push(chunk);
      });
      response.on('error', () => safeReject(new CcgError('TRANSPORT_FAILED', undefined, { ...details, reason: 'stream' })));
      response.on('aborted', () => safeReject(new CcgError('TRANSPORT_FAILED', undefined, { ...details, reason: 'aborted' })));
      response.on('end', () => { if (!settled) { settled = true; resolve({ status, contentType, body: Buffer.concat(chunks, size) }); } });
    });
    const abort = () => { safeReject(new CcgError('TIMEOUT')); req.destroy(); };
    signal.addEventListener('abort', abort, { once: true });
    req.once('close', () => signal.removeEventListener('abort', abort));
    req.on('error', () => safeReject(new CcgError('TRANSPORT_FAILED')));
    if (signal.aborted) abort(); else if (soap) req.end(soap); else req.end();
  });
}

/** No network at construction. Identity is scoped to the exact authorized operation. */
export function createCcgHttpsAdapter(resolver: CcgManagedIdentityResolver, options: Options = {}) {
  const timeoutMs = options.timeoutMs ?? CCG_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > CCG_TIMEOUT_MS) throw new CcgError('INPUT_INVALID');
  const now = options.clock ?? (() => new Date()); const lookupScope = options.scope ? Object.freeze({ ...options.scope }) : undefined;
  async function managed<T>(scope: CcgIssuerScope, purpose: CcgPurpose, outerSignal: AbortSignal | undefined,
    limit: number, useAgent: (agent: Agent, signal: AbortSignal) => Promise<T>): Promise<T> {
    checkScope(scope); const requestedScope = Object.freeze({ ...scope }); const controller = new AbortController();
    const abort = () => controller.abort(); let rejectAbort: () => void = () => undefined;
    const stopped = new Promise<never>((_resolve, reject) => { rejectAbort = () => reject(new CcgError('TIMEOUT')); });
    controller.signal.addEventListener('abort', rejectAbort, { once: true });
    outerSignal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, limit);
    try {
      if (outerSignal?.aborted) controller.abort();
      const work = (async () => {
        if (controller.signal.aborted) throw new CcgError('TIMEOUT');
        return resolver.withCredential(requestedScope, purpose, controller.signal, async credential => {
        if (controller.signal.aborted) throw new CcgError('TIMEOUT');
        const owned = identityAgent(requestedScope, credential, now(), purpose);
        try { return await useAgent(owned.agent, controller.signal); } finally { owned.dispose(); }
      }); })();
      return await Promise.race([work, stopped]);
    } catch (error) { if (error instanceof CcgError) throw error; throw new CcgError('TRANSPORT_FAILED'); }
    finally { clearTimeout(timer); outerSignal?.removeEventListener('abort', abort); controller.signal.removeEventListener('abort', rejectAbort); }
  }
  return {
    async discoverWsdl(scope: CcgIssuerScope): Promise<Discovery> {
      const response = await managed(scope, 'ccg_wsdl_discovery', undefined, timeoutMs,
        (agent, signal) => boundedRequest(agent, signal, options.request ?? nativeRequest));
      const metadata = { source: CCG_WSDL_URL as typeof CCG_WSDL_URL, retrievedAt: now().toISOString(), httpStatus: response.status,
        sha256: createHash('sha256').update(response.body).digest('hex'), bytes: response.body.byteLength, bindingVerified: false as const };
      if (response.status !== 200) return { ...metadata, outcome: 'http_refusal' };
      try { assertCcgWsdlArtifact(response.body); } catch { throw new CcgError('DISCOVERY_INVALID'); }
      return { ...metadata, outcome: 'artifact', artifact: response.body };
    },
    async exchange(request: Parameters<CcgMtlsTransport['exchange']>[0]): Promise<Uint8Array> {
      validateCcgGtin(request.gtin); assertCcgProductionReady();
      if (!lookupScope) throw new CcgError('IDENTITY_INVALID');
      if (request.endpoint !== CCG_ENDPOINT || request.layoutVersion !== '1.00' || request.redirect !== 'error' || request.mutualTlsRequired !== true
        || request.maxResponseBytes !== CCG_MAX_RESPONSE_BYTES || !Number.isSafeInteger(request.timeoutMs) || request.timeoutMs < 1
        || request.timeoutMs > CCG_TIMEOUT_MS || !(request.signal instanceof AbortSignal)) throw new CcgError('INPUT_INVALID');
      const soap = serializeCcgRequest(request.gtin);
      const response = await managed(lookupScope, 'ccg_gtin_lookup', request.signal, Math.min(timeoutMs, request.timeoutMs),
        (agent, signal) => boundedRequest(agent, signal, options.request ?? nativeRequest, soap));
      if (response.status !== 200) {
        if (response.status === 500 && /^application\/soap\+xml(?:;|$)/i.test(response.contentType)) {
          try { parseCcgSoapResponse(response.body, request.gtin, now().toISOString()); }
          catch (error) { if (error instanceof CcgError && error.code === 'SOAP_FAULT') throw error; }
        }
        throw new CcgError('HTTP_REFUSED', response.status, { stage: 'http', reason: 'status', statusCode: response.status, mime: ccgMimeCategory(response.contentType) });
      }
      return response.body;
    },
  } satisfies CcgMtlsTransport & { discoverWsdl(scope: CcgIssuerScope): Promise<Discovery> };
}
