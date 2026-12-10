export class IncompleteDirectoryError extends Error {
  constructor() { super("Não foi possível carregar o diretório completo de pessoas."); this.name = "IncompleteDirectoryError"; }
}

/** A directory is published atomically only after every authorized page succeeds. */
export function createCompleteDataResource<T>(now: () => number = Date.now) {
  let current: { key: string; state: "pending" | "ready" | "error"; promise: Promise<void>; value?: T; error?: Error; at: number } | undefined;
  return {
    read(key: string, load: () => Promise<T>): T {
      if (!current || current.key !== key || (current.state === "ready" && now() - current.at >= 300_000)) {
        const entry: NonNullable<typeof current> = { key, state: "pending", promise: Promise.resolve(), at: now() };
        current = entry;
        entry.promise = Promise.resolve().then(load).then((value) => {
          entry.value = value; entry.state = "ready"; entry.at = now();
        }, () => {
          entry.error = new IncompleteDirectoryError(); entry.state = "error";
          throw entry.error;
        });
      }
      if (current.state === "pending") throw current.promise;
      if (current.state === "error") throw current.error;
      return current.value as T;
    },
    isStale() { return !!current && current.state === "ready" && now() - current.at >= 300_000; },
    invalidate() { current = undefined; },
  };
}
