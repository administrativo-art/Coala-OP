export const CCG_ENDPOINT = 'https://dfe-servico.svrs.rs.gov.br/ws/ccgConsGTIN/ccgConsGTIN.asmx';
export const CCG_NAMESPACE = 'http://www.portalfiscal.inf.br/nfe';
export const CCG_MAX_RESPONSE_BYTES = 64 * 1024;
export const CCG_TIMEOUT_MS = 20_000;
export const CCG_CONTRACT = Object.freeze({
  layoutVersion: '1.00', bindingVerified: false,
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
  XML_INVALID: 'Resposta XML CCG inválida ou fora do contrato fixado.',
  RESPONSE_TOO_LARGE: 'Resposta CCG excedeu o limite local de64KiB.',
  SOAP_FAULT: 'O serviço CCG retornou falha SOAP; conteúdo técnico omitido.',
  GTIN_MISMATCH: 'O retorno CCG não corresponde ao GTIN solicitado.',
  TRANSPORT_FAILED: 'Não foi possível consultar o CCG; causa técnica omitida e nenhuma repetição automática realizada.',
  TIMEOUT: 'Consulta CCG excedeu o tempo local; nenhuma repetição automática realizada.',
  BINDING_UNVERIFIED: 'Binding SOAP oficial ainda não comprovado; serialização e consulta real CCG indisponíveis.',
  IDENTITY_INVALID: 'Identidade fiscal gerida ausente, inválida ou fora do escopo autorizado para descoberta CCG.',
  TRUST_INVALID: 'Confiança pública fixada do cliente CCG inválida.',
  REDIRECT_REFUSED: 'Redirecionamento do serviço CCG recusado.',
  DISCOVERY_INVALID: 'A descoberta CCG não retornou artefato WSDL válido.',
} as const;
export class CcgError extends Error {
  constructor(public readonly code: keyof typeof messages) { super(messages[code]); }
}
export function assertCcgProductionReady(): never { throw new CcgError('BINDING_UNVERIFIED'); }

export type CcgResult = {
  source: 'sefaz_svrs_ccg'; retrievedAt: string; contract: typeof CCG_CONTRACT;
  transportVerification: 'not_proven'; requestedGtin: string; layoutVersion: '1.00';
  verAplic: string; cStat: string; xMotivo: string; dhResp: string;
  outcome: 'success' | 'partial' | 'rejected'; gtin?: string; tpGTIN?: 8 | 12 | 13 | 14;
  xProd?: string; ncm?: string; cest: string[]; statusAllowsFiscalData: boolean;
  warnings: ('partial_documentation_conflict' | 'rejected_fiscal_data_omitted' | 'success_missing_optional_fields')[];
};
