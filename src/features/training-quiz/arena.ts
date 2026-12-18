export const formats = {
  quick: { title: 'Pergunta rápida', points: 1 },
  mistake: { title: 'Encontre o erro', points: 2 },
  order: { title: 'Monte o copo', points: 3 },
};
export type Format = keyof typeof formats;

export const cards = {
  remove: ['Tire 2 pontos', 'Retire até 2 pontos de outro jogador.'],
  steal: ['Roubo', 'Transfira até 2 pontos de outro jogador para você.'],
  freeze: ['Congelamento', 'Bloqueie a carta de um adversário na próxima vez dele.'],
  spin: ['Gire de novo', 'Sorteie outra pergunta na mesma vez.'],
  swap: ['Troca de desafio', 'Escolha um dos formatos restantes desta partida.'],
  bonus: ['Vale +2', 'Acertou? Ganhe mais 2 pontos.'],
  double: ['Dobro ou nada', 'Dobre o valor do acerto ou perca 1 ponto se errar.'],
  hint: ['Pista', 'Revele o primeiro passo ou elimine uma opção errada.'],
  retry: ['Segunda chance', 'Se errar, tente outra questão do mesmo valor.'],
  help: ['Ajuda do público', 'Chame alguém da turma para ajudar na resposta.'],
  luck: ['Sorte grande', 'Ganhe 2 pontos agora.'],
};
export type Card = keyof typeof cards;
export const targeted: Card[] = ['remove', 'steal', 'freeze'];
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
  remaining: Format[];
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
