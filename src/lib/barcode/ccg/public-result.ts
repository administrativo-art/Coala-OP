import { z } from 'zod';
import { CCG_BINDING, validateCcgGtin, type CcgResult } from './contract';

export const ccgLookupPublicSchema = z.object({
  source: z.literal('sefaz_svrs_ccg'), retrievedAt: z.string().datetime({ offset: true }),
  contract: z.object({ layoutVersion: z.literal('1.00'), bindingVerified: z.literal(true),
    verification: z.literal(CCG_BINDING.verification), wsdlSha256: z.literal(CCG_BINDING.wsdlSha256) }),
  transportVerification: z.literal('not_proven'), requestedGtin: z.string().refine(value => { try { validateCcgGtin(value); return true; } catch { return false; } }),
  cStat: z.string().regex(/^\d{3,4}$/), xMotivo: z.string().min(1).max(255), dhResp: z.string().datetime({ offset: true }), verAplic: z.string().min(1).max(20),
  outcome: z.enum(['success', 'partial', 'rejected']), gtin: z.string().regex(/^\d{8,14}$/).optional(),
  tpGTIN: z.union([z.literal(8), z.literal(12), z.literal(13), z.literal(14)]).optional(),
  xProd: z.string().min(2).max(500).optional(), ncm: z.string().regex(/^\d{8}$/).optional(), cest: z.array(z.string().regex(/^\d{7}$/)).max(3),
  statusAllowsFiscalData: z.boolean(), warnings: z.array(z.enum(['partial_documentation_conflict', 'rejected_fiscal_data_omitted', 'success_missing_optional_fields'])).max(2),
}).superRefine((value, context) => {
  const success = value.cStat === '9490', partial = ['9497', '9498'].includes(value.cStat);
  const usable = success && Boolean(value.gtin && value.tpGTIN && value.xProd && value.ncm);
  if ((value.gtin !== undefined && value.gtin !== value.requestedGtin)
    || (value.gtin && value.tpGTIN && value.gtin.length !== value.tpGTIN)
    || (partial && !value.warnings.includes('partial_documentation_conflict'))
    || (!success && !value.warnings.includes('rejected_fiscal_data_omitted'))
    || (!success && value.ncm !== undefined) || (!success && !partial && (value.gtin || value.tpGTIN || value.xProd || value.cest.length))
    || value.statusAllowsFiscalData !== usable || value.outcome !== (success ? usable ? 'success' : 'partial' : partial ? 'partial' : 'rejected')) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Resultado fiscal incompatível com o status/GTIN.' });
  }
});

/** DTO projection is shared by API and CLI; unknown fields are stripped, never serialized. */
export function publicCcgLookup(result: CcgResult) {
  return ccgLookupPublicSchema.parse({ source: result.source, retrievedAt: result.retrievedAt,
    contract: { layoutVersion: result.layoutVersion, bindingVerified: true, verification: CCG_BINDING.verification, wsdlSha256: CCG_BINDING.wsdlSha256 },
    transportVerification: result.transportVerification, requestedGtin: result.requestedGtin,
    cStat: result.cStat, xMotivo: result.xMotivo, dhResp: result.dhResp, verAplic: result.verAplic, outcome: result.outcome,
    ...(result.gtin ? { gtin: result.gtin } : {}), ...(result.tpGTIN ? { tpGTIN: result.tpGTIN } : {}),
    ...(result.xProd ? { xProd: result.xProd } : {}), ...(result.ncm ? { ncm: result.ncm } : {}),
    cest: [...result.cest], statusAllowsFiscalData: result.statusAllowsFiscalData, warnings: [...result.warnings] });
}
