import { AppError } from '@/lib/observability/app-error';
import { cards, sameAnswer, standings, targeted, valueOf, type Arena, type Card, type Format, type Move, type Player, type Review } from './arena';
import { QUIZ_QUESTION_VERSION, shuffled, type Puzzle } from './arena-questions';

export type Match = Arena & {
  questionVersion?: number;
  bank: Puzzle[];
  current: number;
  drawn: number[];
  queue: number[];
  cardRounds: number[];
  duelists?: number[];
  started: number;
  history: Review[];
};

export function invalid(message = 'A vez mudou. Retome a partida para continuar.'): never {
  throw new AppError({ code: 'TRAINING_QUIZ_INVALID_TURN', kind: 'CONFLICT', safeMessage: message });
}

export function newMatch(id: string, names: string[], bank: Puzzle[]): Match {
  for (const format of ['order', 'quick', 'mistake']) {
    if (!bank.some(puzzle => puzzle.format === format)) invalid('Faltam etapas ou medidas para montar os desafios.');
  }
  const players = names.map((name): Player => ({
    name, points: 0, used: null, card: null, frozen: false, previous: 1, climb: 0,
    remaining: ['quick', 'quick', 'mistake', 'order'],
  }));
  return {
    id, revision: 0, questionVersion: QUIZ_QUESTION_VERSION, bank, players, round: 1, seat: 0, phase: 'ready', queue: names.map((_, i) => i),
    cardRounds: names.map(() => shuffled([2, 3, 4])[0]), current: -1, drawn: [], started: 0,
    history: [], feedback: null, message: '', question: null, offers: [], effect: null, hint: null, reviews: [], winners: [],
  };
}

function canFreeze(match: Match, seat: number) {
  const target = match.players[seat];
  return Boolean(target && seat !== match.seat && !target.used && !target.frozen &&
    (match.round < 5 || match.queue.includes(seat)));
}

export function publicMatch(match: Match): Arena {
  const { id, revision, players, round, seat, phase, offers, question, hint, effect, message, feedback, winners } = match;
  return { id, revision, players, round, seat, phase, offers, question, hint, effect, message, feedback, winners,
    ...(phase === 'question' && players[seat].card === 'freeze'
      ? { freezeTargets: players.flatMap((_, index) => canFreeze(match, index) ? [index] : []) }
      : {}),
    reviews: phase === 'finished' ? match.history : [] };
}

function draw(match: Match, format: Format) {
  const candidates = shuffled(match.bank.map((_, index) => index).filter(index => match.bank[index].format === format));
  const previous = match.bank[match.current];
  const unseen = candidates.filter(index => !match.drawn.includes(index));
  const available = unseen.length ? unseen : candidates;
  const index = available.find(i => match.bank[i].product !== previous?.product) ?? available.find(i => i !== match.current) ?? available[0];
  match.current = index;
  match.drawn.push(index);
  const puzzle = match.bank[index];
  match.question = { format, product: puzzle.photo ? '' : puzzle.product,
    options: puzzle.options, prompt: puzzle.prompt, photo: puzzle.photo };
  match.phase = 'question';
  match.started = Date.now();
  match.hint = null;
}

/** Refresh unplayed content from older sessions while retaining the score and answers. */
export function refreshQuestions(match: Match, bank: Puzzle[]) {
  const previousFormat = match.bank[match.current]?.format;
  if (!['quick', 'mistake', 'order'].every(format => bank.some(puzzle => puzzle.format === format))) {
    invalid('As fichas atuais ainda não sustentam todos os desafios.');
  }
  match.bank = bank;
  match.drawn = [];
  match.current = previousFormat ? bank.findIndex(puzzle => puzzle.format === previousFormat) : -1;
  if (match.phase === 'question' && previousFormat) {
    draw(match, previousFormat);
    if (match.effect === 'hint') {
      const answer = bank[match.current].solution[0];
      match.hint = previousFormat === 'order' ? answer : match.question!.options.findIndex((_, index) => index !== answer);
    }
  }
  match.questionVersion = QUIZ_QUESTION_VERSION;
  match.revision++;
}

function spin(match: Match, player: Player) {
  if (match.phase !== 'ready') invalid();
  if (match.round === match.cardRounds[match.seat] && !player.card && !player.used) {
    const pool = (Object.keys(cards) as Card[]).filter(card => {
      if (match.players.length === 1 && targeted.includes(card)) return false;
      if (card === 'swap' && new Set(player.remaining).size < 2) return false;
      return true;
    });
    match.offers = shuffled(pool).slice(0, 2);
    match.phase = 'cards';
    return;
  }
  draw(match, match.round >= 5 ? 'order' : shuffled(player.remaining)[0]);
}

function removePoints(match: Match, target: Player) {
  const amount = Math.min(2, target.points);
  target.points -= amount;
  match.message = target.name + ' perdeu ' + amount + ' ponto(s).';
  return amount;
}

function activateCard(match: Match, player: Player, move: Extract<Move, { type: 'use' }>) {
  const card = player.card;
  if (match.phase !== 'question' || !card || player.frozen || match.round > 5 || !match.question) invalid();
  const format = match.question.format;
  match.message = cards[card][1];
  if (targeted.includes(card)) {
    const target = match.players[move.target ?? -1];
    if (!target || target === player) invalid('Selecione outro jogador.');
    if (card === 'freeze') {
      if (!canFreeze(match, move.target ?? -1)) invalid('Escolha alguém que ainda possa usar uma carta.');
      target.frozen = true;
      match.message = 'Carta de ' + target.name + ' bloqueada por uma vez.';
    } else if (card === 'help') {
      match.message = target.name + ' pode ajudar. Conversem sobre a resposta e confirme sua escolha.';
    } else {
      const amount = removePoints(match, target);
      if (card === 'steal') player.points += amount;
    }
  } else if (card === 'swap' || card === 'spin') {
    const options = player.remaining.filter(item => item !== format);
    const next = card === 'swap' ? move.format : shuffled(options)[0] ?? format;
    if (!next || (card === 'swap' && !options.includes(next) && !(options.length === 0 && next === format))) invalid();
    draw(match, next);
    match.message = 'Novo desafio!';
  } else if (card === 'luck') {
    player.points += 2;
  } else if (card === 'hint') {
    const answer = match.bank[match.current].solution[0];
    if (format === 'order') match.hint = answer;
    else match.hint = shuffled(match.question.options.map((_, i) => i).filter(i => i !== answer))[0];
    match.message = format === 'order' ? 'Primeira etapa indicada.' : 'Uma opção errada foi eliminada.';
  }
  player.used = card;
  player.card = null;
  match.effect = card;
}

function answerTurn(match: Match, player: Player, answer: number[]) {
  if (match.phase !== 'question') invalid();
  const puzzle = match.bank[match.current];
  if (answer.length !== puzzle.solution.length || new Set(answer).size !== answer.length ||
    answer.some(index => !Number.isInteger(index) || index < 0 || index >= puzzle.options.length)) invalid('Resposta incompleta.');
  const correct = sameAnswer(answer, puzzle.solution);
  const base = valueOf(puzzle.format, match.round);
  let points = correct ? base : 0;
  if (match.effect === 'double') points = correct ? base * 2 : -Math.min(player.points, 1);
  if (match.effect === 'bonus' && correct) points += 2;
  const retry = !correct && match.effect === 'retry';
  if (match.round <= 5) player.points += points;
  match.history.push({ ...puzzle, seat: match.seat, correct, answer, points, duel: match.round > 5,
    elapsed: Math.max(0, Date.now() - match.started) });
  match.feedback = { correct, points: match.round > 5 ? 0 : points, retry };
  match.phase = 'feedback';
  match.question = null;
  match.message = '';
  if (retry) return;
  if (match.round < 5) {
    player.remaining.splice(player.remaining.indexOf(puzzle.format), 1);

  }
  player.frozen = false;
}

function advance(match: Match) {
  match.effect = null;
  match.hint = null;
  match.message = '';
  if (match.phase === 'feedback') {
    const retry = match.feedback?.retry;
    match.feedback = null;
    if (retry) {
      draw(match, match.bank[match.current].format);
      return;
    }
    match.queue.shift();
    if (!match.queue.length) {
      const results = standings(match.players);
      for (const item of results) {
        const player = match.players[item.seat];
        player.climb = Math.max(player.climb, player.previous - item.rank);
      }
      if (match.round >= 5) {
        const leaders = results.filter(item => item.rank === 1).map(item => item.seat);
        let finalists = leaders;
        if (match.round > 5) {
          // Older sessions entering their first duel may only have the original leaders.
          const entrants = match.duelists ?? leaders;
          const hits = match.history.slice(-entrants.length).filter(turn => turn.correct).map(turn => turn.seat);
          finalists = hits.length ? hits : entrants;
        }
        if (finalists.length > 1) {
          match.duelists = [...finalists];
          match.queue = [...finalists];
          match.phase = 'board';
          return;
        }
        match.winners = finalists;
        match.phase = 'finished';
        return;
      }
      match.phase = 'board';
      return;
    }
  } else if (match.phase === 'board') {
    for (const item of standings(match.players)) match.players[item.seat].previous = item.rank;
    match.round++;
    if (match.round <= 5) match.queue = match.players.map((_, i) => (i + match.round - 1) % match.players.length);
  } else invalid();
  match.phase = 'ready';
  match.seat = match.queue[0];
}

export function play(match: Match, move: Move): Arena {
  const player = match.players[match.seat];
  switch (move.type) {
    case 'resume': return publicMatch(match);
    case 'spin': spin(match, player); break;
    case 'pick':
      if (match.phase !== 'cards' || !match.offers.includes(move.card)) invalid();
      if (move.target !== undefined) {
        const target = match.players[move.target];
        if (move.card !== 'remove' || !target || target === player || player.used || player.frozen) invalid('Selecione outro jogador.');
        removePoints(match, target);
        player.used = move.card;
        match.effect = move.card;
      } else {
        if (move.card === 'remove' && !player.frozen) invalid('Selecione de quem tirar os pontos.');
        player.card = move.card;
      }
      match.offers = [];
      match.phase = 'ready';
      break;
    case 'use': activateCard(match, player, move); break;
    case 'answer': answerTurn(match, player, move.answer); break;
    case 'next': advance(match); break;
  }
  match.revision++;
  return publicMatch(match);
}
