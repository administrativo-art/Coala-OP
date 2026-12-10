export type DemandedDataState<T> = {
  status: "idle" | "loading" | "ready" | "error" | "denied";
  data: T;
  error: string | null;
};

export const reportReadDenied = "Você não tem permissão para consultar estes relatórios.";

/** Loading policy belongs here; the paged adapter owns completeness and cursors. */
export function observeDemandedData<T>(options: {
  enabled: boolean;
  canRead: boolean;
  empty: T;
  subscribe: (next: (data: T) => void, fail: (error: { code?: string }) => void) => () => void;
  change: (state: DemandedDataState<T>) => void;
}) {
  let active = true;
  let unsubscribe: (() => void) | undefined;
  const stop = () => { active = false; const close = unsubscribe; unsubscribe = undefined; close?.(); };
  const publish = (status: DemandedDataState<T>["status"], data = options.empty, error: string | null = null) => {
    if (active) options.change({ status, data, error });
  };
  if (!options.enabled) {
    publish("idle");
  } else if (!options.canRead) {
    publish("denied", options.empty, reportReadDenied);
  } else {
    publish("loading");
    const fail = (error: { code?: string }) => {
      if (!active) return;
      publish("error", options.empty, error.code === "permission-denied" ? reportReadDenied
        : "Não foi possível carregar os relatórios. Atualize a página para tentar novamente.");
      stop();
    };
    try {
      unsubscribe = options.subscribe(data => publish("ready", data), fail);
      // An adapter may fail before returning its cleanup.
      if (!active) { const close = unsubscribe; unsubscribe = undefined; close(); }
    } catch { fail({}); }
  }
  return stop;
}
