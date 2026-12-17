/**
 * Geração e correção do quiz de treinamento a partir das fichas técnicas.
 *
 * Funções puras: não acessam banco. A geração é determinística para uma mesma
 * semente, o que permite testar e reproduzir uma sessão. O gabarito nunca
 * faz parte do DTO enviado ao cliente (`PublicQuizQuestion`).
 */

export const QUIZ_LINE_ID = 'Rj8fwTZMWyTFB9OatpJk'; // linha "Milkshake" em productSimulationCategories
export const QUIZ_QUESTION_COUNT = 10;
export const QUIZ_OPTION_COUNT = 4;
const MIN_SHEETS_TO_QUIZ = 4;

export type QuizSheetIngredient = { name: string; quantity: number; unit: string };
export type QuizSheetStep = { text: string; phaseName: string };
export type QuizSheet = {
  id: string;
  name: string;
  ingredients: QuizSheetIngredient[];
  steps: QuizSheetStep[];
};

export type QuizQuestionType = 'ingredient-which' | 'ingredient-quantity' | 'step-next' | 'step-number';

export type PublicQuizQuestion = {
  id: string;
  type: QuizQuestionType;
  productName: string;
  prompt: string;
  options: { id: string; text: string }[];
};

export type QuizAnswerKey = Record<string, { optionId: string; optionText: string; explanation: string }>;

export type GeneratedQuiz = {
  questions: PublicQuizQuestion[];
  answerKey: QuizAnswerKey;
};

export type QuizGrade = {
  score: number;
  total: number;
  percent: number;
  details: { questionId: string; correct: boolean; selectedOptionId: string | null; correctOptionText: string; explanation: string }[];
};

// ─── Aleatoriedade determinística ────────────────────────────────────────────

export function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rng = () => number;

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)];
}

// ─── Texto ───────────────────────────────────────────────────────────────────

function normalize(text: string) {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function cleanStep(text: string) {
  return text.replace(/\s+/g, ' ').trim();
}

function formatQuantity(quantity: number, unit: string) {
  const n = Number.isInteger(quantity) ? String(quantity) : String(Math.round(quantity * 100) / 100).replace('.', ',');
  return `${n} ${unit}`;
}

const LOWER_WORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com']);

/** Cadastros vêm em CAIXA ALTA; exibe em Título. Nomes já em caixa mista ficam como estão. */
export function displayName(name: string) {
  const letters = name.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (letters.length === 0 || letters.replace(/[^A-ZÀ-Ý]/g, '').length / letters.length < 0.8) return name;
  return name
    .toLowerCase()
    .replace(/(^|[\s(/-])([a-zà-ÿ])/g, (match, lead: string, char: string, offset: number) =>
      offset > 0 && LOWER_WORDS.has(name.toLowerCase().slice(offset + lead.length).split(/[\s)/-]/)[0]) ? match : `${lead}${char.toUpperCase()}`,
    );
}

function shortProductName(name: string) {
  return quizProductName(name.replace(/\s+\d+\s*ml\s*$/i, '').trim());
}

export function quizProductName(name: string) {
  const title = displayName(name);
  return /^milkshake\b/i.test(title) ? title.replace(/^milkshake\b/i, 'Milkshake') : 'Milkshake ' + title;
}

/** Avoid ingredient questions whose answer is already written in the product name. */
export function hasAnswerClue(prompt: string, answer: string) {
  const generic = new Set(['milkshake', 'shake', 'sabor', 'bebida', 'lactea', 'base', 'creme', 'sorvete']);
  const words = normalize(answer).split(/[^a-z0-9]+/).filter(word => word.length >= 4 && !generic.has(word));
  const text = normalize(prompt);
  return words.some(word => text.includes(word));
}

export function hasProductMeasureClue(name: string, raw: string, unit: string) {
  return [...name.matchAll(/(\d+(?:[.,]\d+)?)\s*(ml|g|segundos?|voltas?)\b/gi)].some(match =>
    Number(match[1].replace(',', '.')) === Number(raw.replace(',', '.')) && unitKey(match[2]) === unitKey(unit));
}

const DISCRETE_UNITS = new Set(['un', 'und', 'unid', 'unidade', 'unidades']);

// ─── Preparação das fichas ───────────────────────────────────────────────────

/** Mantém só o que sustenta perguntas confiáveis: sem duplicatas e sem insumo não resolvido. */
export function usableSheets(sheets: readonly QuizSheet[]): QuizSheet[] {
  return sheets
    .map((sheet) => {
      const seen = new Set<string>();
      const ingredients = sheet.ingredients.filter((item) => {
        const key = normalize(item.name);
        if (!key || key === 'insumo nao encontrado' || !(item.quantity > 0) || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const steps = sheet.steps
        .map((step) => ({ ...step, text: cleanStep(step.text) }))
        .filter((step) => step.text.length >= 8);
      return { ...sheet, ingredients, steps };
    })
    .filter((sheet) => sheet.ingredients.length >= 2 || sheet.steps.length >= 4);
}

export function canGenerateQuiz(sheets: readonly QuizSheet[]) {
  return usableSheets(sheets).length >= MIN_SHEETS_TO_QUIZ;
}

// ─── Construtores de pergunta ────────────────────────────────────────────────

type Draft = {
  type: QuizQuestionType;
  productName: string;
  prompt: string;
  correct: string;
  distractors: string[];
  explanation: string;
  /** Impede a mesma pergunta duas vezes no mesmo quiz. */
  dedupeKey: string;
};

function ingredientFrequency(all: readonly QuizSheet[]) {
  const frequency = new Map<string, number>();
  for (const sheet of all) {
    for (const key of new Set(sheet.ingredients.map((item) => normalize(item.name)))) {
      frequency.set(key, (frequency.get(key) ?? 0) + 1);
    }
  }
  return frequency;
}

function ingredientWhich(sheet: QuizSheet, all: QuizSheet[], rng: Rng): Draft | null {
  // Copo, tampa, canudo e guardanapo estão em todo milkshake: como resposta certa seriam
  // acerto por eliminação. A certa é sempre um insumo que identifica poucos produtos.
  const frequency = ingredientFrequency(all);
  const limit = Math.max(2, Math.floor(all.length / 3));
  const distinctive = sheet.ingredients.filter((item) => (frequency.get(normalize(item.name)) ?? 0) <= limit
    && !/copo|tampa|canudo|guardanapo|embalagem|colher/i.test(item.name)
    && !hasAnswerClue(sheet.name, item.name));
  if (distinctive.length === 0) return null;
  const own = new Set(sheet.ingredients.map((item) => normalize(item.name)));
  const foreign = new Map<string, string>();
  for (const other of all) {
    if (other.id === sheet.id) continue;
    for (const item of other.ingredients) {
      const key = normalize(item.name);
      if (!own.has(key) && !foreign.has(key)) foreign.set(key, item.name);
    }
  }
  if (foreign.size < QUIZ_OPTION_COUNT - 1) return null;
  const correct = pick(distinctive, rng);
  return {
    type: 'ingredient-which',
    productName: sheet.name,
    prompt: `Qual destes insumos faz parte do ${shortProductName(sheet.name)}?`,
    correct: displayName(correct.name),
    distractors: shuffle([...foreign.values()], rng).slice(0, QUIZ_OPTION_COUNT - 1).map(displayName),
    explanation: `${displayName(correct.name)} entra na ficha do ${shortProductName(sheet.name)} (${formatQuantity(correct.quantity, correct.unit)}).`,
    // O enunciado não cita o insumo, então só uma pergunta deste tipo por produto.
    dedupeKey: `iw:${sheet.id}`,
  };
}

function ingredientQuantity(sheet: QuizSheet, all: QuizSheet[], rng: Rng): Draft | null {
  // "1 un de tampa" não ensina nada e as variações (0,5 un, 1,5 un) não fazem sentido.
  const measurable = sheet.ingredients.filter((item) => !DISCRETE_UNITS.has(item.unit.trim().toLowerCase()));
  if (measurable.length === 0) return null;
  const item = pick(measurable, rng);
  const key = normalize(item.name);
  const correct = formatQuantity(item.quantity, item.unit);
  const pool = new Set<string>();
  for (const other of all) {
    if (other.id === sheet.id) continue;
    for (const candidate of other.ingredients) {
      if (normalize(candidate.name) !== key) continue;
      const text = formatQuantity(candidate.quantity, candidate.unit);
      if (text !== correct) pool.add(text);
    }
  }
  // Complementa com variações plausíveis da quantidade correta, na mesma unidade.
  for (const factor of [0.5, 1.5, 2, 3]) {
    const scaled = Math.round(item.quantity * factor * 100) / 100;
    if (scaled > 0 && scaled !== item.quantity) pool.add(formatQuantity(scaled, item.unit));
  }
  const distractors = shuffle([...pool], rng).slice(0, QUIZ_OPTION_COUNT - 1);
  if (distractors.length < QUIZ_OPTION_COUNT - 1) return null;
  return {
    type: 'ingredient-quantity',
    productName: sheet.name,
    prompt: `Quanto de ${displayName(item.name)} vai no ${shortProductName(sheet.name)}?`,
    correct,
    distractors,
    explanation: `A ficha do ${shortProductName(sheet.name)} leva ${correct} de ${displayName(item.name)}.`,
    // Uma pergunta de quantidade por insumo no quiz inteiro (o mesmo insumo base repete em vários shakes).
    dedupeKey: `iq:${key}`,
  };
}

function stepNext(sheet: QuizSheet, rng: Rng): Draft | null {
  if (sheet.steps.length < QUIZ_OPTION_COUNT + 1) return null;
  const indices = sheet.steps.slice(0, -1).flatMap((step, index) =>
    sheet.steps.filter(other => normalize(other.text) === normalize(step.text)).length === 1 ? [index] : []);
  if (!indices.length) return null;
  const index = pick(indices, rng);
  const current = sheet.steps[index];
  const next = sheet.steps[index + 1];
  const others = sheet.steps.filter((_, i) => i !== index + 1 && i !== index);
  const distinct = [...new Map(others.filter((step) => normalize(step.text) !== normalize(next.text))
    .map(step => [normalize(step.text), step])).values()];
  if (distinct.length < QUIZ_OPTION_COUNT - 1) return null;
  return {
    type: 'step-next',
    productName: sheet.name,
    prompt: `No ${shortProductName(sheet.name)}, depois de "${current.text}", qual é o próximo passo?`,
    correct: next.text,
    distractors: shuffle(distinct, rng).slice(0, QUIZ_OPTION_COUNT - 1).map((step) => step.text),
    explanation: `Na ficha, o passo seguinte é: "${next.text}".`,
    dedupeKey: `sn:${sheet.id}:${index}`,
  };
}

// Número com unidade, fora de fração ("1⁄2") e de decimais já em andamento.
const NUMBER_WITH_UNIT = /(?<![\d⁄/.,])(\d+(?:[.,]\d+)?)(\s*)(g|ml|segundos?|voltas?)\b/gi;

function unitKey(unit: string) {
  return unit.toLowerCase().replace(/s$/, '');
}

function numericValue(raw: string) {
  const value = Number(raw.replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function formatNumber(value: number) {
  return String(Math.round(value * 100) / 100).replace('.', ',');
}

function countToken(text: string, raw: string) {
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...text.matchAll(new RegExp(`(?<![\\d⁄/.,])${escaped}(?![\\d⁄/.,])`, 'g'))].length;
}

function stepNumber(sheet: QuizSheet, all: QuizSheet[], rng: Rng): Draft | null {
  const candidates = sheet.steps.flatMap((step, index) =>
    [...step.text.matchAll(NUMBER_WITH_UNIT)]
      .filter((match) => numericValue(match[1]) !== null && countToken(step.text, match[1]) === 1
        && !hasProductMeasureClue(sheet.name, match[1], match[3]))
      .map((match) => ({ step, index, match })),
  );
  // Se o mesmo número aparece duas vezes no passo, a resposta ficaria visível: só passos sem repetição.
  if (candidates.length === 0) return null;
  const { step, index, match } = pick(candidates, rng);
  const raw = match[1];
  const value = numericValue(raw) as number;
  const unit = unitKey(match[3]);
  const correct = formatNumber(value);
  const pool = new Set<string>();
  for (const other of all) {
    for (const otherStep of other.steps) {
      for (const found of otherStep.text.matchAll(NUMBER_WITH_UNIT)) {
        const candidate = numericValue(found[1]);
        if (candidate !== null && unitKey(found[3]) === unit && formatNumber(candidate) !== correct) pool.add(formatNumber(candidate));
      }
    }
  }
  for (const factor of [0.5, 1.5, 2]) {
    const scaled = Math.round(value * factor);
    if (scaled > 0 && formatNumber(scaled) !== correct) pool.add(formatNumber(scaled));
  }
  const distractors = shuffle([...pool], rng).slice(0, QUIZ_OPTION_COUNT - 1);
  if (distractors.length < QUIZ_OPTION_COUNT - 1) return null;
  const at = match.index as number;
  // A lacuna troca só o número; a unidade fica no enunciado e as alternativas são números limpos (sem "03").
  const blank = `${step.text.slice(0, at)}_____${step.text.slice(at + raw.length)}`;
  return {
    type: 'step-number',
    productName: sheet.name,
    prompt: `Complete o passo do ${shortProductName(sheet.name)}: "${blank}"`,
    correct,
    distractors,
    explanation: `O passo correto é: "${step.text}".`,
    dedupeKey: `nu:${sheet.id}:${index}`,
  };
}

// ─── Geração ─────────────────────────────────────────────────────────────────

export function generateQuiz(
  rawSheets: readonly QuizSheet[],
  seed: number,
  count: number = QUIZ_QUESTION_COUNT,
): GeneratedQuiz {
  const sheets = usableSheets(rawSheets);
  if (sheets.length < MIN_SHEETS_TO_QUIZ) {
    throw new Error('Fichas insuficientes para gerar o quiz.');
  }
  const rng = createRng(seed);
  const builders: ((sheet: QuizSheet) => Draft | null)[] = [
    (sheet) => ingredientWhich(sheet, sheets, rng),
    (sheet) => ingredientQuantity(sheet, sheets, rng),
    (sheet) => stepNext(sheet, rng),
    (sheet) => stepNumber(sheet, sheets, rng),
  ];

  const drafts: Draft[] = [];
  const used = new Set<string>();
  const perProduct = new Map<string, number>();
  let attempts = 0;
  // Rotaciona os tipos para o quiz não ficar só de ingredientes ou só de passos.
  while (drafts.length < count && attempts < count * 60) {
    const sheet = pick(sheets, rng);
    const builder = builders[attempts % builders.length];
    attempts += 1;
    if ((perProduct.get(sheet.id) ?? 0) >= 2) continue;
    const draft = builder(sheet);
    if (!draft || used.has(draft.dedupeKey)) continue;
    used.add(draft.dedupeKey);
    perProduct.set(sheet.id, (perProduct.get(sheet.id) ?? 0) + 1);
    drafts.push(draft);
  }
  if (drafts.length < Math.min(count, 5)) {
    throw new Error('Não foi possível gerar perguntas suficientes com as fichas atuais.');
  }

  const questions: PublicQuizQuestion[] = [];
  const answerKey: QuizAnswerKey = {};
  shuffle(drafts, rng).forEach((draft, index) => {
    const id = `q${index + 1}`;
    const optionTexts = shuffle([draft.correct, ...draft.distractors], rng);
    const options = optionTexts.map((text, i) => ({ id: String.fromCharCode(97 + i), text }));
    const correctOption = options.find((option) => option.text === draft.correct);
    if (!correctOption) throw new Error('Alternativa correta ausente.');
    questions.push({ id, type: draft.type, productName: displayName(draft.productName), prompt: draft.prompt, options });
    answerKey[id] = { optionId: correctOption.id, optionText: draft.correct, explanation: draft.explanation };
  });
  return { questions, answerKey };
}

// ─── Correção ────────────────────────────────────────────────────────────────

/** Corrige no servidor. Resposta ausente ou de pergunta inexistente vale zero. */
export function gradeQuiz(answerKey: QuizAnswerKey, answers: Record<string, string>): QuizGrade {
  const ids = Object.keys(answerKey);
  const details = ids.map((questionId) => {
    const key = answerKey[questionId];
    const selected = Object.prototype.hasOwnProperty.call(answers, questionId) ? answers[questionId] : null;
    return {
      questionId,
      correct: selected === key.optionId,
      selectedOptionId: selected,
      correctOptionText: key.optionText,
      explanation: key.explanation,
    };
  });
  const score = details.filter((detail) => detail.correct).length;
  const total = ids.length;
  return { score, total, percent: total === 0 ? 0 : Math.round((score / total) * 100), details };
}
