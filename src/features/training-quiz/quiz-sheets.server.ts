import 'server-only';

import { dbAdmin } from '@/lib/firebase-admin';
import { QUIZ_LINE_ID, type QuizSheet } from './quiz-generator';

const CACHE_TTL_MS = 5 * 60 * 1000;
const IN_QUERY_LIMIT = 30;

let cache: { at: number; sheets: QuizSheet[] } | null = null;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type PhaseDoc = { name?: unknown; etapas?: { text?: unknown }[] };

/**
 * Fichas da linha Milkshake para o quiz. A consulta é filtrada por `lineId`
 * (nunca varre a coleção inteira) e o resultado fica em memória por 5 minutos,
 * então iniciar vários quizzes seguidos não repete as leituras.
 *
 * Custo por carga: ~15 fichas + ~90 itens + ~60 insumos ≈ 170 leituras.
 */
export async function loadMilkshakeSheets(now: number = Date.now()): Promise<QuizSheet[]> {
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.sheets;

  // Projeção: só o que o quiz usa. Autor, editores e histórico da ficha não são lidos.
  const simSnap = await dbAdmin
    .collection('productSimulations')
    .where('lineId', '==', QUIZ_LINE_ID)
    .select('name', 'isArchived', 'ppo.assemblyInstructions')
    .get();
  const sims = simSnap.docs.filter((doc) => doc.get('isArchived') !== true);
  if (sims.length === 0) {
    cache = { at: now, sheets: [] };
    return [];
  }

  const itemDocs = (
    await Promise.all(
      chunk(sims.map((doc) => doc.id), IN_QUERY_LIMIT).map((ids) =>
        dbAdmin
          .collection('productSimulationItems')
          .where('simulationId', 'in', ids)
          .select('simulationId', 'baseProductId', 'quantity', 'overrideUnit')
          .get(),
      ),
    )
  ).flatMap((snap) => snap.docs);

  const baseIds = [...new Set(itemDocs.map((doc) => String(doc.get('baseProductId') ?? '')).filter(Boolean))];
  const baseRefs = baseIds.map((id) => dbAdmin.collection('baseProducts').doc(id));
  const baseSnaps = baseRefs.length > 0 ? await dbAdmin.getAll(...baseRefs, { fieldMask: ['name', 'unit'] }) : [];
  const baseById = new Map(baseSnaps.map((snap) => [snap.id, snap]));

  const sheets: QuizSheet[] = sims.map((doc) => {
    const ingredients = itemDocs
      .filter((item) => item.get('simulationId') === doc.id)
      .map((item) => {
        const base = baseById.get(String(item.get('baseProductId')));
        return {
          name: String(base?.get('name') ?? 'Insumo não encontrado'),
          quantity: Number(item.get('quantity')) || 0,
          unit: String(item.get('overrideUnit') ?? base?.get('unit') ?? 'un'),
        };
      });
    const phases = (doc.get('ppo.assemblyInstructions') ?? []) as PhaseDoc[];
    const steps = phases.flatMap((phase) =>
      (phase.etapas ?? []).map((etapa) => ({
        text: typeof etapa.text === 'string' ? etapa.text : '',
        phaseName: typeof phase.name === 'string' ? phase.name : '',
      })),
    );
    return { id: doc.id, name: String(doc.get('name') ?? ''), ingredients, steps };
  });

  cache = { at: now, sheets };
  return sheets;
}

/** Só para testes. */
export function resetQuizSheetsCache() {
  cache = null;
}
