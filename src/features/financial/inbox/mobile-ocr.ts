import type { MobilePurchaseAnalysis } from "./mobile-upload";

function money(text: string) {
  const value = text.replace(/\s|R\$/gi, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
}
function validCnpj(digits: string) {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2][i] : [6,5,4,3,2,9,8,7,6,5,4,3,2][i]);
    return sum % 11 < 2 ? 0 : 11 - sum % 11;
  };
  return digit(12) === Number(digits[12]) && digit(13) === Number(digits[13]);
}
const cnpjPattern = /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b\d{14}\b/g;
const issuerHeading = /^(?:(?:(?:IDENTIFICA[CÇ][AÃ]O|DADOS)\s+(?:DO|DA)\s+|CNPJ\s+(?:(?:DO|DA)\s+)?))?(?:EMITENTE|REMETENTE|FORNECEDOR)\b/i;
const recipientHeading = /^(?:(?:(?:IDENTIFICA[CÇ][AÃ]O|DADOS)\s+(?:DO|DA)\s+|CNPJ\s+(?:(?:DO|DA)\s+)?))?(?:DESTINAT[AÁ]RIO|TOMADOR|CONSUMIDOR)\b/i;
const otherSection = /^(?:TRANSPORTADOR|DADOS (?:DOS PRODUTOS|ADICIONAIS)|C[AÁ]LCULO DO IMPOSTO|INFORMA[CÇ][ÕO]ES COMPLEMENTARES|DATA (?:DA |DE )?EMISS[AÃ]O|VALOR TOTAL|TOTAL)\b/i;

const ocrLines = (text: string) => text.slice(0, 16_000).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const cnpjMatches = (text: string) => [...text.matchAll(cnpjPattern)].map(match => match[0]);
const taxId = (text: string) => text.replace(/\D/g, "");

/** Identify parties only inside an explicit fiscal heading's bounded block. */
export function readFiscalOcrParties(text: string) {
  const issuer = new Set<string>();
  const recipient = new Set<string>();
  let issuerLines: string[] = [];
  let hasPartyHeading = false;
  let hasRecipientHeading = false;
  let ambiguousHeading = false;
  let block: Set<string> | null = null;
  let remaining = 0;
  for (const line of ocrLines(text)) {
    const startsIssuer = issuerHeading.test(line);
    const startsRecipient = recipientHeading.test(line);
    if (startsIssuer || startsRecipient) {
      hasPartyHeading = true;
      if (startsRecipient) hasRecipientHeading = true;
      // The standard DANFE heading "DESTINATÁRIO / REMETENTE" introduces the recipient.
      const heading = line.replace(/^DESTINAT[AÁ]RIO\s*\/\s*REMETENTE\b/i, "DESTINATÁRIO");
      if (startsIssuer ? /\b(?:DESTINAT[AÁ]RIO|TOMADOR|CONSUMIDOR)\b/i.test(heading)
        : /\b(?:EMITENTE|REMETENTE|FORNECEDOR)\b/i.test(heading)) ambiguousHeading = true;
      block = startsIssuer ? issuer : recipient;
      if (block === issuer) issuerLines = [];
      remaining = 7;
    } else if (otherSection.test(line)) {
      block = null;
    }
    if (!block || remaining-- <= 0) continue;
    if (block === issuer) issuerLines.push(line);
    for (const id of cnpjMatches(line)) block.add(taxId(id));
  }
  const singleValid = (party: Set<string>, other: Set<string>) => {
    const [id] = party;
    return !ambiguousHeading && party.size === 1 && id !== undefined && validCnpj(id) && !other.has(id) ? id : null;
  };
  return { hasRecipientHeading, issuerTaxId: singleValid(issuer, recipient), recipientTaxId: singleValid(recipient, issuer), issuerLines, hasPartyHeading };
}

function date(text: string) {
  const match = text.match(/\b(\d{2})[/-](\d{2})[/-](20\d{2})\b|\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (!match) return null;
  const iso = match[4] ? `${match[4]}-${match[5]}-${match[6]}` : `${match[3]}-${match[2]}-${match[1]}`;
  const parsed = new Date(`${iso}T12:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

/** OCR is untrusted evidence for a review draft, never fiscal authorization or a payment instruction. */
export function parseMobilePurchaseOcr(text: string): MobilePurchaseAnalysis | null {
  const lines = ocrLines(text);
  if (!lines.length) return null;
  const serviceInvoice = lines.some((line) => /\bNFS[ -]?E\b|NOTA FISCAL DE SERVI[CÇ]OS|\bDPS\b/i.test(line));
  const nfce = !serviceInvoice && lines.some((line) => /\bNFC[ -]?E\b|NOTA FISCAL DE CONSUMIDOR/i.test(line));
  const providerStart = lines.findIndex((line) => /PRESTADOR(?:\s+DE\s+SERVI[CÇ]OS)?/i.test(line));
  const recipientStart = lines.findIndex((line) => /TOMADOR|DESTINAT[AÁ]RIO/i.test(line));
  const providerLines = providerStart >= 0 ? lines.slice(providerStart, recipientStart > providerStart ? recipientStart : providerStart + 8) : [];
  const parties = serviceInvoice ? null : readFiscalOcrParties(text);
  const allCnpjs = cnpjMatches(lines.join("\n"));
  const cnpjText = serviceInvoice ? cnpjMatches(providerLines.join("\n"))[0] ?? ""
    : !parties?.hasPartyHeading && allCnpjs.length === 1 ? allCnpjs[0] : "";
  const cnpj = taxId(cnpjText);
  const supplierTaxId = parties?.issuerTaxId ?? (validCnpj(cnpj) ? cnpj : null);
  const cnpjLine = lines.findIndex((line) => line.includes(cnpjText) && cnpjText.length > 0);
  const serviceName = providerLines.find((line, index) => index > 0 && /[A-Za-zÀ-ÿ]{3}/.test(line) && !/CNPJ|CPF|INSCRI[CÇ][AÃ]O|ENDERE[CÇ]O|MUNIC[IÍ]PIO|PRESTADOR/i.test(line));
  const merchantLines = parties?.hasPartyHeading ? parties.issuerLines.slice(1) : cnpjLine > 0 ? lines.slice(0, cnpjLine) : lines;
  const supplierName = serviceInvoice ? serviceName?.slice(0, 240) ?? null
    : merchantLines.find((line) => /[A-Za-zÀ-ÿ]{3}/.test(line) && !/^(CNPJ|CPF|INSCRI[CÇ][AÃ]O|ENDERE[CÇ]O|CUPOM|NOTA|DOCUMENTO|DANFE|NFC-E|NF-E|EMISSÃO)/i.test(line))?.slice(0, 240) ?? null;
  const emissionLine = serviceInvoice ? lines.find((line) => /DATA\s+(?:(?:DA|DE)\s+)?EMISS[AÃ]O/i.test(line)) : null;
  const purchaseDate = serviceInvoice ? emissionLine ? date(emissionLine) : null : lines.map(date).find(Boolean) ?? null;
  const totalLine = serviceInvoice ? lines.find((line) => /VALOR\s+L[IÍ]QUIDO/i.test(line)) ?? lines.find((line) => /VALOR\s+(?:DOS?\s+)?SERVI[CÇ]OS?/i.test(line))
    : lines.find((line) => /^(?:VALOR\s+)?TOTAL(?:\s+A\s+PAGAR)?\b/i.test(line) && !/TROCO|DINHEIRO|RECEBIDO|SUBTOTAL/i.test(line));
  const amountCents = totalLine ? money(totalLine.replace(/^(?:VALOR\s+)?TOTAL(?:\s+A\s+PAGAR)?\s*[:=-]?\s*|^.*?VALOR\s+(?:L[IÍ]QUIDO|DOS?\s+SERVI[CÇ]OS?)\s*[:=-]?\s*/i, "")) : null;
  const items = serviceInvoice ? [] : lines.flatMap((line) => {
    const match = line.match(/^(.{3,}?)\s+(\d+(?:[,.]\d+)?)\s+(UN|KG|LT|L|CX|PCT)\s+(?:R\$\s*)?([\d.,]+)\s+(?:R\$\s*)?([\d.,]+)$/i);
    if (!match || /TOTAL|TROCO|DINHEIRO|RECEBIDO/i.test(match[1])) return [];
    const quantity = Number(match[2].replace(",", "."));
    const unitPriceCents = money(match[4]);
    const totalCents = money(match[5]);
    if (!Number.isFinite(quantity) || quantity <= 0 || !unitPriceCents || !totalCents) return [];
    return [{ description: match[1].slice(0, 180), quantity, unit: match[3].toUpperCase(), unitPriceCents, totalCents,
      productId: null, packages: null, aiTreatment: "needs_review" as const, aiConfidence: "low" as const, aiReason: null }];
  }).slice(0, 100);
  if (!supplierName && !supplierTaxId && !purchaseDate && !amountCents && !items.length) return null;
  const itemSum = items.reduce((sum, item) => sum + item.totalCents, 0);
  return { purchaseDocumentKind: serviceInvoice ? "unknown" : nfce ? "nfce" : "coupon_or_receipt", purchaseDocumentKindConfidence: "low", fiscalAuthorizationStatus: "unknown", fiscalAuthorizationEvidence: null,
    supplierName, supplierTaxId, purchaseDate, amountCents: items.length && amountCents && itemSum !== amountCents ? null : amountCents, items, confidence: "low", suggestedAccountId: null, payment: null,
    warnings: serviceInvoice ? ["NFS-e de serviços: prestador e tomador são identidades distintas; revise sem criar linhas de estoque."]
      : items.length && amountCents && itemSum !== amountCents ? ["A soma das linhas lidas difere do total; confira a nota."] : [] };
}

export function needsOpenAiAfterOcr(analysis: MobilePurchaseAnalysis | null, allowedAccountCount: number) {
  if (!analysis) return true;
  return !analysis.supplierName || !analysis.supplierTaxId || !analysis.purchaseDate || !analysis.amountCents || !analysis.items.length
    || Boolean(allowedAccountCount && !analysis.suggestedAccountId)
    || analysis.items.some((item) => item.totalCents === null)
    || analysis.items.reduce((sum, item) => sum + (item.totalCents ?? 0), 0) !== analysis.amountCents;
}

export function chooseMobileOcrFallback(analysis: MobilePurchaseAnalysis | null, allowedAccountCount: number, needsFiscalEvidence = false): "none" | "account" | "visual" {
  // OCR is never independent proof of authorization. A company payment without proof
  // needs a visual fiscal reading before the existing independent verification gate.
  if (needsFiscalEvidence) return "visual";
  if (!needsOpenAiAfterOcr(analysis, allowedAccountCount)) return "none";
  const coreComplete = Boolean(analysis?.supplierName && analysis.supplierTaxId && analysis.purchaseDate && analysis.amountCents && analysis.items.length
    && analysis.items.every((item) => item.totalCents !== null)
    && analysis.items.reduce((sum, item) => sum + (item.totalCents ?? 0), 0) === analysis.amountCents);
  if (coreComplete && !allowedAccountCount) return "none";
  if (coreComplete) return "account";
  return "visual";
}
