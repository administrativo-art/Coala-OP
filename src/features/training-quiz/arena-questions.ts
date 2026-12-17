import { displayName, generateQuiz, usableSheets, type QuizSheet } from './quiz-generator';
import { photos, type Challenge } from './arena';

export type Puzzle = Challenge & { solution: number[]; explanation: string };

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

export function buildPuzzles(raw: QuizSheet[]): Puzzle[] {
  const sheets = usableSheets(raw).filter(sheet => sheet.steps.length >= 4);
  const puzzles: Puzzle[] = [];
  const names = sheets.map(sheet => displayName(sheet.name.replace(/^milkshake\s+|\s+\d+\s*ml$/gi, '')));
  if (sheets.length < 4) return [];
  const quiz = generateQuiz(sheets, Math.floor(Math.random() * 2 ** 31), Math.min(24, sheets.length * 2));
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
  sheets.forEach((sheet, index) => {
    const product = displayName(sheet.name);
    const alternatives = shuffled(names.filter(name => name !== names[index])).slice(0, 3);
    const photo = photos[names[index]];
    if (photo) puzzles.push(choices(product, 'Qual milkshake apareceu na foto?', [names[index], ...alternatives], product, photo));
    const edible = sheet.ingredients.filter(item => !/copo|tampa|canudo|guardanapo|embalagem/i.test(item.name));
    const unique = edible.find(item => sheets.filter(other => other.ingredients.some(ingredient => ingredient.name === item.name)).length === 1);
    if (unique) puzzles.push(choices(product, 'Qual sabor leva ' + displayName(unique.name) + '?',
      [names[index], ...alternatives], product + ' leva ' + displayName(unique.name) + '.'));
    const intruder = shuffled(sheets.flatMap(other => other.ingredients)).find(item =>
      !/copo|tampa|canudo|guardanapo|embalagem/i.test(item.name) && !sheet.ingredients.some(own => own.name === item.name));
    if (edible.length >= 2 && intruder) {
      puzzles.push(choices(product, 'Qual ingrediente é o intruso em ' + product + '?',
        [intruder, ...edible.slice(0, 3)].map(item => displayName(item.name)),
        displayName(intruder.name) + ' fica fora dessa ficha.'));
    }
    const steps = sheet.steps.map(step => step.text);
    for (let start = 0; start <= steps.length - 4; start++) {
      const ordered = steps.slice(start, start + 4);
      if (new Set(ordered).size !== 4) continue;
      const options = shuffled(ordered);
      if (options.every((text, i) => text === ordered[i])) options.reverse();
      puzzles.push({ format: 'order', product, prompt: 'Toque nas etapas na ordem da ficha.', options,
        solution: ordered.map(text => options.indexOf(text)), explanation: ordered.join(' → '), photo: null });
      const wrong = ordered.findIndex(text => /\b[1-9]\d*\s*(?:segundos?|ml|g|voltas?)\b/i.test(text));
      if (wrong < 0) continue;
      const altered = ordered[wrong].replace(/\b[1-9]\d*(?=\s*(?:segundos?|ml|g|voltas?)\b)/i, value => String(Number(value) + 2));
      if (steps.includes(altered)) continue;
      const mixed = shuffled(ordered.map((text, i) => i === wrong ? altered : text));
      puzzles.push({ format: 'mistake', product, prompt: 'Qual etapa tem uma medida diferente da ficha?', options: mixed,
        solution: [mixed.indexOf(altered)], explanation: 'Na ficha, a etapa correta é “' + ordered[wrong] + '”.', photo: null });
    }
  });
  return puzzles;
}
