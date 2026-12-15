import { BarcodeValidator } from '../barcode-validator';
import { ccgResponseDetails, type CcgResponseDetails } from './response-details';

export const CCG_ENDPOINT = 'https://dfe-servico.svrs.rs.gov.br/ws/ccgConsGTIN/ccgConsGTIN.asmx';
export const CCG_NAMESPACE = 'http://www.portalfiscal.inf.br/nfe';
export const CCG_SOAP_NAMESPACE = 'http://www.w3.org/2003/05/soap-envelope';
export const CCG_BINDING = Object.freeze({
  namespace: 'http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin',
  operation: 'ccgConsGTIN', input: 'nfeDadosMsg', response: 'ccgConsGTINResponse', output: 'nfeResultMsg',
  soapAction: 'http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin/ccgConsGTIN',
  wsdlSource: `${CCG_ENDPOINT}?WSDL`,
  wsdlSha256: '3c1099ac2dcda40aaea58ece897c0342a2a64429d05ae8fe203647635d970499',
  verification: 'manual_official_wsdl_sha256',
});
export const CCG_MAX_RESPONSE_BYTES = 64 * 1024;
export const CCG_TIMEOUT_MS = 20_000;
export const CCG_CONTRACT = Object.freeze({
  layoutVersion: '1.00', bindingVerified: true, binding: CCG_BINDING,
  schemaSource: 'https://dfe-portal.svrs.rs.gov.br/NFE/DownloadArquivoEstatico/?sistema=NFE&tipoArquivo=2&nomeArquivo=PL_ConsultaGTIN_v1.00.zip',
  schemas: {
    'consGTIN_v1.00.xsd': '70dfc09a70c978a7b80c8a05dfee3e2053849fa954207957f206a6b7f2882667',
    'retConsGTIN_v1.00.xsd': 'eb9827a2dc53476f6003ab680be3aae5200b78c23ec0a307fa6828e2b6a7b94f',
    'leiauteCcgConsGTIN_v1.00.xsd': '7415a5d77badf7d4f88708505e57b02353550ba895210be4549498c7e3ce76ef',
    'tiposBasicosCcgConsGTIN_v1.00.xsd': 'fc519b5394200c26bbf420eed5ca44399d1e74a2aead4801ccbaf4468e4a4544',
  },
});

const messages = {
  INPUT_INVALID: 'GTIN inválido para consulta CCG.',
  GTIN_PREFIX_UNSUPPORTED: 'O CCG disponibiliza GTIN com prefixo GS1 Brasil 789 ou 790; código não elegível para este serviço.',
  XML_INVALID: 'Resposta XML CCG inválida ou fora do contrato fixado.',
  RESPONSE_TOO_LARGE: 'Resposta CCG excedeu o limite local de64KiB.',
  SOAP_FAULT: 'O serviço CCG retornou falha SOAP; conteúdo técnico omitido.',
  GTIN_MISMATCH: 'O retorno CCG não corresponde ao GTIN solicitado.',
  TRANSPORT_FAILED: 'Não foi possível consultar o CCG; causa técnica omitida e nenhuma repetição automática realizada.',
  TIMEOUT: 'Consulta CCG excedeu o tempo local; nenhuma repetição automática realizada.',
  BINDING_UNVERIFIED: 'Binding SOAP oficial ainda não comprovado; serialização e consulta real CCG indisponíveis.',
  IDENTITY_INVALID: 'Identidade fiscal gerida ausente, inválida ou fora do escopo autorizado para a operação CCG.',
  TRUST_INVALID: 'Confiança pública fixada do cliente CCG inválida.',
  REDIRECT_REFUSED: 'Redirecionamento do serviço CCG recusado.',
  DISCOVERY_INVALID: 'A descoberta CCG não retornou artefato WSDL válido.',
  HTTP_REFUSED: 'O serviço CCG recusou a requisição HTTP; nenhum dado fiscal foi confirmado.',
} as const;
export const CCG_ERROR_MESSAGES = messages;
export class CcgError extends Error {
  readonly responseDetails?: CcgResponseDetails;
  constructor(public readonly code: keyof typeof messages, public readonly httpStatus?: number, details?: CcgResponseDetails) {
    super(messages[code]); this.responseDetails = ccgResponseDetails(details);
  }
}
export function assertCcgProductionReady(): void {
  if (!CCG_CONTRACT.bindingVerified || CCG_BINDING.verification !== 'manual_official_wsdl_sha256'
    || CCG_BINDING.wsdlSha256 !== '3c1099ac2dcda40aaea58ece897c0342a2a64429d05ae8fe203647635d970499') throw new CcgError('BINDING_UNVERIFIED');
}

/** Padding is used only to locate the GS1 prefix (MOC1.7.1); the submitted identity never changes. */
export function validateCcgGtin(gtin: string): string {
  if (typeof gtin !== 'string' || !/^\d+$/.test(gtin) || !BarcodeValidator.validate(gtin).ok
    || (gtin.length === 14 && gtin.startsWith('0'))) throw new CcgError('INPUT_INVALID');
  const normalized = gtin.padStart(14, '0');
  const prefix = normalized.startsWith('000000') ? normalized.slice(6, 9) : normalized.slice(1, 4);
  if (!['789', '790'].includes(prefix)) throw new CcgError('GTIN_PREFIX_UNSUPPORTED');
  return gtin;
}

export type CcgResult = {
  source: 'sefaz_svrs_ccg'; retrievedAt: string; contract: typeof CCG_CONTRACT;
  transportVerification: 'not_proven'; requestedGtin: string; layoutVersion: '1.00';
  verAplic: string; cStat: string; xMotivo: string; dhResp: string;
  outcome: 'success' | 'partial' | 'rejected'; gtin?: string; tpGTIN?: 8 | 12 | 13 | 14;
  xProd?: string; ncm?: string; cest: string[]; statusAllowsFiscalData: boolean;
  warnings: ('partial_documentation_conflict' | 'rejected_fiscal_data_omitted' | 'success_missing_optional_fields')[];
};
