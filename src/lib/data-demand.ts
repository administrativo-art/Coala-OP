/** Reference-counted demand shared by consumers of a global data provider. */
export function createDataDemand() {
  let consumers = 0;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    getSnapshot: () => consumers > 0,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    acquire() {
      consumers += 1;
      if (consumers === 1) notify();
      let released = false;
      return () => {
        if (released) return;
        released = true;
        consumers -= 1;
        if (consumers === 0) notify();
      };
    },
  };
}

export type DataDemand = ReturnType<typeof createDataDemand>;
