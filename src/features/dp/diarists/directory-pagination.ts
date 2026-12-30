import type { DiaristDirectoryResult } from './types';

const MAX_DIRECTORY_PAGES_PER_ACTION = 5;

export type DiaristDirectoryPosition = {
  cursor: string | null;
  visitedCursors: ReadonlySet<string>;
};

export async function readNextDiaristDirectoryPage(
  position: DiaristDirectoryPosition,
  signal: AbortSignal,
  readPage: (cursor: string | null, signal: AbortSignal) => Promise<DiaristDirectoryResult>,
) {
  const visitedCursors = new Set(position.visitedCursors);
  let cursor = position.cursor;
  let pagesRead = 0;

  while (true) {
    signal.throwIfAborted();
    if (cursor !== null) visitedCursors.add(cursor);
    const { diarists, nextCursor } = await readPage(cursor, signal);
    signal.throwIfAborted();
    pagesRead += 1;

    if (nextCursor !== null && visitedCursors.has(nextCursor)) {
      throw new Error('Não foi possível continuar a leitura.');
    }
    if (diarists.length > 0 || nextCursor === null || pagesRead === MAX_DIRECTORY_PAGES_PER_ACTION) {
      return { diarists, next: { cursor: nextCursor, visitedCursors } };
    }
    cursor = nextCursor;
  }
}
