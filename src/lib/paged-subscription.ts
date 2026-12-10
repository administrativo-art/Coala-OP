type Identified = { id: string };
type Partition<T> = {
  after?: T;
  until?: T;
  rows?: T[];
  hasMore: boolean;
  active: boolean;
  stop: () => void;
};

/** Local query caches can contain only part of the first page. */
export function createConfirmedPageReceiver<T>(next: (rows: T[]) => void) {
  let confirmed = false;
  return (rows: T[], fromCache: boolean) => {
    if (!fromCache) confirmed = true;
    if (confirmed) next(rows);
  };
}

/**
 * Live partitions use stable (after, until] cursor ranges and one sentinel.
 * Cursors and row order belong to the SDK; IDs are used only for deduplication.
 * The adapter must honor a provided inclusive upper bound. Independent SDK
 * listeners retain their eventual consistency; the readiness barrier concerns
 * new/replacement ranges, not a transaction across all existing listeners.
 *
 * Initial automatic loading confirms each prefix again after fixing its upper
 * bound (roughly 2N reads plus sentinels). A finite-range overflow then splits
 * only that range at its observed median, leaving distant subscriptions intact.
 * Empty ranges may remain until stop(); there is no suffix rebuild or merging.
 *
 * Manual mode keeps one unbounded first-P window until loadMore() is requested.
 * An insertion may displace its last row into the sentinel, as on a normal page.
 * Once loaded ranges are finite, inserts split locally and preserve that cohort.
 */
export function subscribePagedData<T extends Identified>(options: {
  pageSize: number;
  autoLoad: boolean;
  subscribePage: (
    after: T | undefined,
    size: number,
    next: (rows: T[]) => void,
    error: (error: Error) => void,
    until?: T,
  ) => () => void;
  next: (rows: T[], hasMore: boolean) => void;
  error: (error: Error) => void;
}) {
  if (!Number.isInteger(options.pageSize) || options.pageSize < 1) {
    throw new RangeError('pageSize must be a positive integer.');
  }
  const partitions: Partition<T>[] = [];
  let stopped = false;
  let emitQueued = false;

  function close(partition: Partition<T>) {
    if (!partition.active) return;
    partition.active = false;
    partition.stop();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    partitions.splice(0).forEach(close);
  }

  function fail(error: Error) {
    if (stopped) return;
    stop();
    options.error(error);
  }

  function emitWhenReady() {
    if (stopped || emitQueued) return;
    emitQueued = true;
    queueMicrotask(() => {
      emitQueued = false;
      if (stopped || partitions.some(partition => partition.rows === undefined)) return;
      const seen = new Set<string>();
      const rows = partitions.flatMap(partition => partition.rows ?? []).filter(row => {
        if (seen.has(row.id)) return false;
        seen.add(row.id);
        return true;
      });
      options.next(rows, partitions.at(-1)?.hasMore ?? false);
    });
  }

  function partition(after?: T, until?: T): Partition<T> {
    return { after, until, hasMore: false, active: true, stop: () => undefined };
  }

  function split(current: Partition<T>, pivot: T) {
    const index = partitions.indexOf(current);
    if (stopped || !current.active || index < 0) return;
    const left = partition(current.after, pivot);
    const right = partition(pivot, current.until);
    // Install both pending children before subscribing; synchronous callbacks
    // must never publish a partial replacement or treat a child as the tail.
    partitions.splice(index, 1, left, right);
    close(current);
    // Avoid recursive subscription chains even if an adapter delivers synchronously.
    queueMicrotask(() => { open(left); open(right); });
  }

  function receive(current: Partition<T>, rows: T[]) {
    if (stopped || !current.active) return;
    const window = rows.slice(0, options.pageSize + 1);
    if (window.length > options.pageSize && (current.until !== undefined || options.autoLoad)) {
      const pivotIndex = current.until === undefined
        ? options.pageSize - 1
        : Math.floor(window.length / 2) - 1;
      split(current, window[pivotIndex]);
      return;
    }
    current.rows = current.until === undefined && !options.autoLoad
      ? window.slice(0, options.pageSize)
      : window;
    current.hasMore = current.until === undefined && window.length > options.pageSize;
    emitWhenReady();
  }

  function open(current: Partition<T>) {
    if (stopped || !current.active) return;
    let unsubscribe: () => void;
    try {
      unsubscribe = options.subscribePage(
        current.after,
        options.pageSize + 1,
        rows => receive(current, rows),
        error => { if (!stopped && current.active) fail(error); },
        current.until,
      );
    } catch (error) {
      // An error callback may itself throw after cleanup; preserve that error.
      if (stopped) throw error;
      fail(error instanceof Error ? error : new Error('Paged subscription failed.'));
      return;
    }
    let closed = false;
    current.stop = () => {
      if (closed) return;
      closed = true;
      // One adapter's cleanup must not prevent all other ranges from closing.
      try { unsubscribe(); } catch { /* cleanup is best effort after invalidation */ }
    };
    // A synchronous first snapshot/error can already have replaced/stopped us.
    if (stopped || !current.active) current.stop();
  }

  const first = partition();
  partitions.push(first);
  open(first);

  return {
    stop,
    loadMore() {
      if (stopped || options.autoLoad || partitions.some(item => item.rows === undefined)) return;
      const tail = partitions.at(-1);
      const pivot = tail?.rows?.at(-1);
      if (!tail || !tail.hasMore || !pivot) return;
      split(tail, pivot);
    },
  };
}
