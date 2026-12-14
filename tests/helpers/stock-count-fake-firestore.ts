import { FieldValue, type Firestore } from 'firebase-admin/firestore';

type Data = Record<string, unknown>;
const clone = <T>(value: T): T => structuredClone(value);
const field = (data: Data, path: string) => path.split('.').reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Data)[key] : undefined, data);

class Snapshot {
  constructor(public ref: Doc, private value: Data | undefined) {}
  get id() { return this.ref.id; }
  get exists() { return this.value !== undefined; }
  data() { return this.value && clone(this.value); }
  get(path: string) { return this.value && field(this.value, path); }
}

class Doc {
  constructor(public database: StockCountFakeFirestore, public path: string) {}
  get id() { return this.path.split('/').at(-1)!; }
  async get() { this.database.reads.push(this.path); return new Snapshot(this, this.database.read(this.path)); }
}

class Query {
  constructor(public database: StockCountFakeFirestore, public name: string, private filters: [string, string, unknown][] = [], private ceiling?: number) {}
  where(path: string, op: string, value: unknown) { return new Query(this.database, this.name, [...this.filters, [path, op, value]], this.ceiling); }
  limit(value: number) { return new Query(this.database, this.name, this.filters, value); }
  doc(id?: string) { return new Doc(this.database, `${this.name}/${id ?? `auto_${++this.database.sequence}`}`); }
  async get() {
    if (!this.ceiling) throw new Error('Unbounded query in stock-count test');
    const docs = this.database.entries(this.name).filter(([, data]) => this.filters.every(([path, op, value]) => op === '==' && field(data, path) === value))
      .sort(([a], [b]) => a.localeCompare(b)).slice(0, this.ceiling).map(([path, data]) => new Snapshot(new Doc(this.database, path), data));
    this.database.queries.push({ collection: this.name, limit: this.ceiling, filters: this.filters });
    return { docs, size: docs.length };
  }
}

export class StockCountFakeFirestore {
  private records: Map<string, Data>;
  private serial: Promise<unknown> = Promise.resolve();
  sequence = 0;
  reads: string[] = [];
  queries: { collection: string; limit: number; filters: [string, string, unknown][] }[] = [];
  constructor(initial: Record<string, Data>) { this.records = new Map(Object.entries(clone(initial))); }
  get db() { return this as unknown as Firestore; }
  read(path: string) { const value = this.records.get(path); return value && clone(value); }
  entries(collection: string) { return [...this.records.entries()].filter(([path]) => path.startsWith(`${collection}/`) && path.split('/').length === 2).map(([path, data]) => [path, clone(data)] as const); }
  change(path: string, patch: Data) { this.records.set(path, { ...this.records.get(path), ...clone(patch) }); }
  collection(name: string) { return new Query(this, name); }
  async getAll(...references: Doc[]) { return Promise.all(references.map(reference => reference.get())); }
  runTransaction<T>(operation: (transaction: { get: (ref: Doc | Query) => Promise<Snapshot | { docs: Snapshot[]; size: number }>; update: (ref: Doc, data: Data) => void; set: (ref: Doc, data: Data) => void; create: (ref: Doc, data: Data) => void; delete: (ref: Doc) => void }) => Promise<T>): Promise<T> {
    const running = this.serial.then(async () => {
      const writes: { ref: Doc; data: Data; create?: boolean; replace?: boolean; remove?: boolean }[] = [];
      const result = await operation({ get: ref => ref.get(),
        update: (ref, data) => { writes.push({ ref, data }); }, set: (ref, data) => { writes.push({ ref, data, replace: true }); },
        create: (ref, data) => { writes.push({ ref, data, create: true, replace: true }); },
        delete: ref => { writes.push({ ref, data: {}, remove: true }); } });
      const next = new Map(this.records);
      for (const { ref, data, create, replace, remove } of writes) {
        if (remove) { next.delete(ref.path); continue; }
        if (create && next.has(ref.path)) throw new Error('Already exists');
        const current = replace ? {} : clone(next.get(ref.path) ?? {});
        for (const [key, value] of Object.entries(data)) {
          if (value instanceof FieldValue) {
            const operand = (value as unknown as { operand?: number }).operand;
            if (typeof operand !== 'number') throw new Error('Unsupported transform');
            current[key] = Number(current[key] ?? 0) + operand;
          } else current[key] = clone(value);
        }
        next.set(ref.path, current);
      }
      this.records = next;
      return result;
    });
    this.serial = running.then(() => undefined, () => undefined);
    return running;
  }
}
