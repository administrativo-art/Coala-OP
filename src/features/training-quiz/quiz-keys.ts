export type QuizKeyAction = { kind: 'choose'; index: number } | { kind: 'advance' } | null;

const LETTERS = ['A', 'B', 'C', 'D'];

/**
 * Decide o que uma tecla faz no quiz. Enter só avança quando o foco NÃO está em um controle:
 * em um botão o Enter já gera o clique nativo, e tratar de novo pularia uma pergunta
 * (ou enviaria o quiz duas vezes na última).
 */
export function quizKeyAction(key: string, optionCount: number, focusOnControl: boolean): QuizKeyAction {
  const byLetter = LETTERS.indexOf(key.toUpperCase());
  const byNumber = /^[1-4]$/.test(key) ? Number(key) - 1 : -1;
  const index = key.length === 1 ? (byLetter >= 0 ? byLetter : byNumber) : -1;
  if (index >= 0 && index < optionCount) return { kind: 'choose', index };
  if (key === 'Enter' && !focusOnControl) return { kind: 'advance' };
  return null;
}
