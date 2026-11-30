/**
 * Hora noturna reduzida (CLT art. 73, § 1º): cada 52min30s entre 22h e 5h contam como uma hora, ou seja, o tempo
 * real × 8/7. Puro. Converte uma vez por dia, em minutos inteiros; a fração sobe. Batidas, espelho, AEJ e o descanso de 11h
 * continuam em tempo real. Não cobre a prorrogação depois das 5h (Súmula 60, II, do TST).
 */
export const reducedNightMinutes = (realMinutes: number) => Math.ceil((realMinutes * 8) / 7);

/** Minutos convertidos do dia, separados entre os que são hora extra e os da jornada. */
export type NightSplit = { normal: number; overtime: number };

const instantMs = (markedAt: string) => Date.parse(markedAt.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
function offsetOf(markedAt: string) {
  const match = markedAt.match(/([+-])(\d{2})(\d{2})$/);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * 60_000 : -3 * 60 * 60_000;
}

/** Minutos reais noturnos no fim do dia que formam `extraMinutes` já convertidos: a hora extra são os últimos trabalhados. */
function nightInTail(markings: string[], extraMinutes: number) {
  const sorted = [...markings].sort((left, right) => instantMs(left) - instantMs(right));
  // Em sétimos de minuto, para somar 8/7 sem erro de ponto flutuante.
  let remaining = extraMinutes * 7;
  let night = 0;
  for (let index = sorted.length - (sorted.length % 2) - 2; index >= 0 && remaining > 0; index -= 2) {
    const start = instantMs(sorted[index]);
    const offset = offsetOf(sorted[index]);
    for (let cursor = instantMs(sorted[index + 1]); cursor > start && remaining > 0; cursor -= 60_000) {
      const hour = new Date(cursor - 60_000 + offset).getUTCHours();
      const isNight = hour >= 22 || hour < 5;
      if (isNight) night += 1;
      remaining -= isNight ? 8 : 7;
    }
  }
  return night;
}

/** A batida movida `minutes` no tempo, no mesmo fuso. */
function shifted(markedAt: string, minutes: number) {
  const offset = offsetOf(markedAt);
  return `${new Date(instantMs(markedAt) + minutes * 60_000 + offset).toISOString().slice(0, 19)}${markedAt.slice(19)}`;
}

/**
 * As batidas como a tolerância as considera: a ponta absorvida conta como no horário. `early` é quanto chegou antes e
 * `late` quanto saiu depois do previsto (negativos: chegou depois ou saiu antes); só a ponta absorvida é informada.
 */
export function consideredMarkings(markings: string[], absorbed: { early?: number; late?: number }) {
  if (markings.length < 2) return markings;
  const result = [...markings].sort((left, right) => instantMs(left) - instantMs(right));
  // A ponta movida nunca passa da batida que forma par com ela.
  if (absorbed.early) {
    const moved = shifted(result[0], absorbed.early);
    result[0] = instantMs(moved) > instantMs(result[1]) ? result[1] : moved;
  }
  if (absorbed.late) {
    const pair = result[result.length - 2];
    const moved = shifted(result[result.length - 1], -absorbed.late);
    result[result.length - 1] = instantMs(moved) < instantMs(pair) ? pair : moved;
  }
  return result;
}

/**
 * `nightMinutes`: minutos reais noturnos que contam no dia. `overtimeMinutes`: quanto do dia é trabalho a mais, já
 * convertido (na folga e no feriado, o dia inteiro).
 */
export function splitNight(markings: string[], nightMinutes: number, overtimeMinutes: number): NightSplit {
  const total = reducedNightMinutes(nightMinutes);
  // O noturno da extra nunca passa da própria extra.
  const overtime = overtimeMinutes > 0 ? Math.min(total, overtimeMinutes, reducedNightMinutes(Math.min(nightMinutes, nightInTail(markings, overtimeMinutes)))) : 0;
  return { normal: total - overtime, overtime };
}
