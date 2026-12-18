export const formats = {
  quick: { title: 'Pergunta rápida', points: 1 },
  mistake: { title: 'Encontre o erro', points: 2 },
  order: { title: 'Monte o copo', points: 3 },
};
export type Format = keyof typeof formats;
export const challengeFormats = Object.keys(formats) as Format[];

export const cards = {
  remove: ['Tire 2 pontos', 'Escolha um adversário. Ele perde até 2 pontos. Depois, gire para receber sua pergunta.'],
  steal: ['Roubo', 'Escolha um adversário. Até 2 pontos saem do placar dele e entram no seu. Depois, responda à pergunta.'],
  freeze: ['Congelamento', 'Escolha um adversário que ainda pode usar uma carta. Ele fica impedido de usar a carta na próxima vez dele.'],
  spin: ['Gire de novo', 'Use a carta para girar outra vez e responder a uma nova pergunta na sua vez.'],
  swap: ['Troca de desafio', 'Escolha um dos outros tipos de desafio. O quiz abre uma pergunta do tipo escolhido.'],
  bonus: ['Vale +2', 'Use a carta antes de responder. Se acertar, ganhe 2 pontos além do valor da pergunta.'],
  double: ['Dobro ou nada', 'Use a carta antes de responder. Se acertar, ganhe o dobro dos pontos. Se errar, perca 1 ponto, até o saldo chegar a zero.'],
  hint: ['Pista', 'Use a carta para eliminar uma opção errada. Em Monte o copo, a pista marca a primeira etapa.'],
  retry: ['Segunda chance', 'Use a carta antes de responder. Se errar, você recebe outra pergunta do mesmo tipo na sua vez.'],
  help: ['Ajuda do público', 'Escolha uma pessoa da partida. Ela pode conversar com você sobre a resposta. Você confirma a escolha final.'],
  luck: ['Sorte grande', 'Use a carta para ganhar 2 pontos imediatamente. Depois, responda à pergunta.'],
};
export type Card = keyof typeof cards;
export const targeted: Card[] = ['remove', 'steal', 'freeze', 'help'];
export type Entry = { uid: string } | { guest: string };
export type Challenge = {
  format: Format;
  product: string;
  prompt: string;
  options: string[];
  photo: string | null;
};
export type Review = Challenge & {
  seat: number;
  correct: boolean;
  solution: number[];
  answer: number[];
  explanation: string;
  points: number;
  elapsed: number;
  duel: boolean;
};
export type Player = {
  name: string;
  points: number;
  card: Card | null;
  used: Card | null;
  frozen: boolean;
  previous: number;
  climb: number;
  remaining: Format[]; // Kept in saved games for clients from before the wheel opened all formats.
};
export type Arena = {
  continuation?: Arena;
  id: string;
  revision: number;
  players: Player[];
  round: number;
  seat: number;
  phase: 'ready' | 'cards' | 'question' | 'feedback' | 'board' | 'finished';
  offers: Card[];
  freezeTargets?: number[];
  question: Challenge | null;
  hint: number | null;
  effect: Card | null;
  message: string;
  feedback: { correct: boolean; points: number; retry: boolean } | null;
  winners: number[];
  reviews: Review[];
};
export type Move =
  | { type: 'spin' | 'next' | 'resume' }
  | { type: 'pick'; card: Card; target?: number }
  | { type: 'use'; target?: number; format?: Format }
  | { type: 'answer'; answer: number[] };
export const photos: Record<string, string> = {
  'Ninhomaltine': '/images/bio-products/milkshake-ninhomaltine.webp',
  'Nutella': '/images/bio-products/milkshake-nutella.webp',
  'Oreo': '/images/bio-products/milkshake-oreo.webp',
  'Leite Ninho': '/images/bio-products/milkshake-leite-ninho.webp',
};
export function valueOf(format: Format, round: number) {
  return formats[format].points * (round === 5 ? 2 : 1);
}
export function standings(players: Player[]) {
  return players.map((player, seat) => ({ ...player, seat }))
    .sort((a, b) => b.points - a.points)
    .map(player => ({ ...player, rank: 1 + players.filter(other => other.points > player.points).length }));
}
export function sameAnswer(answer: number[], solution: number[]) {
  return solution.length === answer.length && solution.every((value, index) => answer[index] === value);
}
