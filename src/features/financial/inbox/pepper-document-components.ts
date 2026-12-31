import type { PepperRule } from "./pepper-policy";

type DocumentRule = NonNullable<NonNullable<PepperRule["amountReview"]>["documentComponents"]>;
type DocumentLine = { label: string; cents: number };
export type PepperDocumentBreakdown = { model: string; lines: DocumentLine[] };
export const PEPPER_DOCUMENT_MODEL = "gpt-6.3-astra";

function demonstrative(text: string) {
  const normalized = text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
  const start = /\bDEMONSTRATIVO\b/.exec(normalized)
    ?? /\bVALOR DO DOCUMENTO:\s*(?:R\$\s*)?[0-9.]+,[0-9]{2}[.\s]+REFERENCIA\s*:\s*AO\s+/.exec(normalized);
  if (!start) return "";
  return normalized.slice(start.index + start[0].length, start.index + start[0].length + 1000)
    .split(/\b(?:LOCAL DE PAGAMENTO|DADOS DO PAGADOR|INSTRUCOES)\b/)[0] ?? "";
}

function documentedLine(section: string, aliases: string[]): DocumentLine | null {
  const labels = aliases.map(alias => alias.normalize("NFD").replace(/\p{M}/gu, "")
    .trim().toUpperCase().replace(/\./g, "").replace(/\s+/g, " "))
    .sort((a, b) => b.length - a.length);
  if (labels.some(label => !/^[A-Z]+(?: [A-Z]+)*$/.test(label))) return null;
  const amount = "(\\d{1,3}(?:\\.\\d{3})*,\\d{2}|\\d+,\\d{2})(?![0-9])";
  const matches = [...section.matchAll(new RegExp(
    "(?:^|[^A-Z0-9])(" + labels.map(label => label.replace(/ /g, "\\s+")).join("|")
    + ")[. :\\t]*(?:R\\$[ \\t]*)?" + amount, "g",
  ))];
  if (matches.length !== 1) return null;
  const [, label, value] = matches[0]!;
  const cents = Number(value!.replace(/[.,]/g, ""));
  return Number.isSafeInteger(cents) && cents > 0 ? { label: label!.replace(/\s+/g, " "), cents } : null;
}

export function hasPepperDocumentFpp(text: string, equivalentTexts: string[] = []) {
  return [text, ...equivalentTexts].some(version => /\bFPP\b/.test(demonstrative(version)));
}

export function pepperDocumentComponents(text: string, total: number, rule: DocumentRule): DocumentLine[] | null {
  const section = demonstrative(text);
  const expected = [rule.fixedAliases, rule.variableAliases, ...rule.additional.map(item => item.aliases)];
  const lines = expected.map(aliases => documentedLine(section, aliases));
  if (!lines.every(line => line !== null) || new Set(lines.map(line => line.label)).size !== lines.length
    || lines.reduce((sum, line) => sum + line.cents, 0) !== total
    || rule.additional.some((item, index) => item.cents !== lines[index + 2]?.cents)) return null;
  return lines;
}

export function samePepperDocumentBreakdown(text: string, total: number, rule: DocumentRule,
  verified: PepperDocumentBreakdown | undefined, equivalentTexts: string[] = []) {
  if (!verified || !/^gpt-6\.3-astra(?:-[a-z0-9-]+)?$/.test(verified.model)) return false;
  return [text, ...equivalentTexts].every((version, index) => {
    const proof = pepperDocumentComponents(version, total, rule);
    return proof !== null && proof.length === verified.lines.length
      && proof.every((line, row) => line.cents === verified.lines[row]?.cents
        && (index > 0 || line.label === verified.lines[row]?.label));
  });
}
