/**
 * Quem participa do ponto, e desde quando. Enquanto o ponto está em teste, só quem está na lista recebe falta
 * automática e entra no fechamento. Configuração `DP_TIME_PARTICIPANTS`:
 * - vazia: todos, sem data de início (comportamento anterior);
 * - `uid@AAAA-MM-DD,...`: só essas contas de `main.users`, a partir da data de cada uma;
 * - `*@AAAA-MM-DD`: todos, a partir da data. Conta listada ao lado de `*` vale desde a data mais antiga das duas.
 * Fora da participação nada é apagado: registros antigos continuam guardados e apenas não produzem efeito.
 */
export type TimeParticipation = { everyoneFrom: string | null; people: ReadonlyMap<string, string> } | null;

const ENTRY = /^(\*|[A-Za-z0-9_-]{1,128})@(\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]))$/;

export function parseTimeParticipation(value: string | undefined | null): TimeParticipation {
  const entries = (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  if (!entries.length) return null;
  let everyoneFrom: string | null = null;
  const people = new Map<string, string>();
  for (const entry of entries) {
    const match = ENTRY.exec(entry);
    // Configuração errada não pode virar "todos": voltaria a lançar falta em quem está fora do teste.
    if (!match) throw new Error('DP_TIME_PARTICIPANTS_INVALID');
    // Entrada repetida é erro de edição: uma sobrescreveria a outra sem aviso.
    if (match[1] === '*' ? everyoneFrom !== null : people.has(match[1])) throw new Error('DP_TIME_PARTICIPANTS_INVALID');
    if (match[1] === '*') everyoneFrom = match[2];
    else people.set(match[1], match[2]);
  }
  return { everyoneFrom, people };
}

const startOf = (rule: NonNullable<TimeParticipation>, uid: string) => {
  const dates = [rule.people.get(uid), rule.everyoneFrom].filter((date): date is string => Boolean(date)).sort();
  return dates[0] ?? null;
};

export function participatesOn(rule: TimeParticipation, uid: string, date: string) {
  if (!rule) return true;
  const start = startOf(rule, uid);
  return start !== null && date >= start;
}

/** Entra no fechamento quem começou a participar até o último dia da competência. */
export function participatesInCompetence(rule: TimeParticipation, uid: string, competenceEnd: string) {
  return participatesOn(rule, uid, competenceEnd);
}
