/** Only an explicitly labelled month on the source page proves its competence; dates elsewhere are ignored. */
const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function printedPayrollCompetences(pageText: string): string[] {
  const text = normalize(pageText);
  const found = new Set<string>();
  const label = /\b(?:competencia|referencia|periodo)\s*(?:de|da|:|-)?\s*((?:20\d{2}[-/]\d{1,2})|(?:\d{1,2}[-/]20\d{2})|(?:(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\s*(?:de|\/|-)\s*20\d{2}))/g;
  for (const match of text.matchAll(label)) {
    const value = match[1], named = MONTHS.findIndex((month) => value.startsWith(month));
    let year: number, month: number;
    if (named >= 0) { year = Number(value.match(/20\d{2}/)?.[0]); month = named + 1; }
    else { const parts = value.split(/[-/]/).map(Number); [year, month] = parts[0] >= 2000 ? parts : [parts[1], parts[0]]; }
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12)
      found.add(`${year}-${String(month).padStart(2, '0')}`);
  }
  return [...found].sort();
}
export const pageProvesCompetence = (pageText: string, competence: string) => {
  const periods = printedPayrollCompetences(pageText);
  return periods.length === 1 && periods[0] === competence;
};
