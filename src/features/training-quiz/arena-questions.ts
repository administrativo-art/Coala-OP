import { displayName, generateQuiz, hasProductMeasureClue, quizProductName, usableSheets, type QuizSheet } from './quiz-generator';
import { photos, type Challenge } from './arena';

export type Puzzle = Challenge & { solution: number[]; explanation: string };
export const QUIZ_QUESTION_VERSION = 3;

/** Option order and true/false wording do not turn the same fact into a new challenge. */
export function puzzleKey(puzzle: Puzzle) {
  return [puzzle.format, puzzle.product, puzzle.explanation].join('|').toLocaleLowerCase('pt-BR');
}

function balancedPool(puzzles: Puzzle[], limit: number) {
  const groups = new Map<string, Puzzle[]>();
  shuffled(puzzles).forEach(puzzle => groups.set(puzzle.product, [...(groups.get(puzzle.product) ?? []), puzzle]));
  const result: Puzzle[] = [];
  while (result.length < limit) {
    let added = false;
    for (const group of groups.values()) {
      if (group.length && result.length < limit) { result.push(group.pop()!); added = true; }
    }
    if (!added) break;
  }
  return result;
}

export function shuffled<T>(list: readonly T[]): T[] {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const other = Math.floor(Math.random() * (i + 1));
    [result[i], result[other]] = [result[other], result[i]];
  }
  return result;
}

function choices(product: string, prompt: string, texts: string[], explanation: string, photo: string | null = null): Puzzle {
  const options = shuffled(texts);
  return { format: 'quick', product, prompt, options, explanation, photo, solution: [options.indexOf(texts[0])] };
}

const measurePattern = /(?<![\d⁄/.,])(\d+(?:[.,]\d+)?)(?=\s*(segundos?|ml|g|voltas?)\b)/i;

function sequenceMistake(product: string, steps: string[]): Puzzle[] {
  const pairs = [...new Set(steps.slice(0, -1).map((step, i) => step + ' → ' + steps[i + 1]))];
  if (pairs.length < 3) return [];
  const puzzles: Puzzle[] = [];
  for (let i = 0; i < steps.length - 1; i++) {
    const reversed = steps[i + 1] + ' → ' + steps[i];
    if (pairs.includes(reversed)) continue;
    const correct = steps[i] + ' → ' + steps[i + 1];
    const options = shuffled([reversed, ...shuffled(pairs).slice(0, 3)]);
    puzzles.push({ format: 'mistake', product, prompt: `No ${product}, qual destas sequências troca a ordem das etapas?`, options,
      solution: [options.indexOf(reversed)], explanation: 'A sequência correta é “' + correct + '”.', photo: null });
  }
  return puzzles;
}

function mistakePuzzles(product: string, steps: string[]): Puzzle[] {
  const measured = [...new Set(steps)].filter(text => {
    const match = text.match(measurePattern);
    return match && Number(match[1].replace(',', '.')) > 0 && !hasProductMeasureClue(product, match[1], match[2]);
  });
  if (measured.length < 4) return sequenceMistake(product, steps);
  return measured.flatMap(correct => {
    const altered = correct.replace(measurePattern, value => {
      const quantity = Number(value.replace(',', '.'));
      const factor = shuffled([0.5, 1.5, 2])[0];
      return String(Math.round(quantity * factor * 100) / 100).replace('.', ',');
    });
    if (altered === correct || steps.includes(altered)) return [];
    const alternatives = shuffled(measured.filter(text => text !== correct)).slice(0, 3);
    const options = shuffled([altered, ...alternatives]);
    return [{ format: 'mistake' as const, product, prompt: `No ${product}, qual destas etapas está incorreta?`, options,
      solution: [options.indexOf(altered)], explanation: 'Na ficha, a etapa correta é “' + correct + '”.', photo: null }];
  });
}

export function buildPuzzles(raw: QuizSheet[]): Puzzle[] {
  const sheets = usableSheets(raw).filter(sheet => sheet.steps.length >= 4);
  const puzzles: Puzzle[] = [];
  const names = sheets.map(sheet => displayName(sheet.name.replace(/^milkshake\s+|\s+\d+\s*ml$/gi, '')));
  if (sheets.length < 4) return [];
  for (let batch = 0; batch < 12; batch++) {
    const quiz = generateQuiz(sheets, Math.floor(Math.random() * 2 ** 31), Math.min(64, sheets.length * 2));
    for (const question of quiz.questions) {
      const key = quiz.answerKey[question.id];
      const options = question.options.map(option => option.text);
      const correct = question.options.findIndex(option => option.id === key.optionId);
      puzzles.push({
        format: 'quick', product: question.productName,
        prompt: question.type === 'ingredient-quantity' ? 'Desafio das medidas · ' + question.prompt : question.prompt, options,
        solution: [correct], explanation: key.explanation, photo: null,
      });
      if (question.type === 'step-next') {
        const selected = Math.random() < 0.5 ? correct : (correct + 1) % options.length;
        const prompt = question.prompt.replace(/qual é o próximo passo\?$/, 'o próximo passo é') + ' “' + options[selected] + '”.';
        puzzles.push({ format: 'quick', product: question.productName, prompt, options: ['Verdadeiro', 'Falso'],
          solution: [Number(selected !== correct)], explanation: key.explanation, photo: null });
      }
    }
  }
  sheets.forEach(sheet => {
    const product = quizProductName(sheet.name);
    const flavor = displayName(sheet.name.replace(/^milkshake\s+|\s+\d+\s*ml$/gi, ''));
    const alternatives = shuffled(names.filter(name => name !== flavor)).slice(0, 3);
    const photo = photos[flavor];
    if (photo && alternatives.length === 3) puzzles.push(choices(product, 'Qual milkshake apareceu na foto?', [flavor, ...alternatives], product, photo));
    const edible = sheet.ingredients.filter(item => !/copo|tampa|canudo|guardanapo|embalagem/i.test(item.name));
    const intruder = shuffled(sheets.flatMap(other => other.ingredients)).find(item =>
      !/copo|tampa|canudo|guardanapo|embalagem/i.test(item.name) && !sheet.ingredients.some(own => own.name === item.name));
    if (edible.length >= 3 && intruder) {
      puzzles.push(choices(product, 'Qual ingrediente é o intruso em ' + product + '?',
        [intruder, ...edible.slice(0, 3)].map(item => displayName(item.name)),
        displayName(intruder.name) + ' fica fora dessa ficha.'));
    }
    const steps = sheet.steps.map(step => step.text);
    puzzles.push(...mistakePuzzles(product, steps));
    for (let start = 0; start <= steps.length - 4; start++) {
      const ordered = steps.slice(start, start + 4);
      if (new Set(ordered).size !== 4) continue;
      const options = shuffled(ordered);
      if (options.every((text, i) => text === ordered[i])) options.reverse();
      puzzles.push({ format: 'order', product, prompt: `No ${product}, toque nas etapas na ordem da ficha.`, options,
        solution: ordered.map(text => options.indexOf(text)), explanation: ordered.join(' → '), photo: null });
    }
  });
  const unique = [...new Map(shuffled(puzzles).map(puzzle => [puzzleKey(puzzle), puzzle])).values()];
  return [
    ...balancedPool(unique.filter(puzzle => puzzle.format === 'quick'), 80),
    ...balancedPool(unique.filter(puzzle => puzzle.format === 'mistake'), 60),
    ...balancedPool(unique.filter(puzzle => puzzle.format === 'order'), 80),
  ];
}
