/** Least-recently-used store with a size limit. */
export class Lru<V> {
  private m = new Map<string, { v: V; size: number }>();
  bytes = 0;
  constructor(readonly cap: number) {}
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    this.m.delete(k);
    this.m.set(k, e);
    return e.v;
  }
  clear() {
    this.m.clear();
    this.bytes = 0;
  }
  set(k: string, v: V, size: number) {
    const had = this.m.get(k);
    if (had) {
      this.bytes -= had.size;
      this.m.delete(k);
    }
    this.m.set(k, { v, size });
    this.bytes += size;
    for (const [old, e] of this.m) {
      if (this.bytes <= this.cap || old === k) break;
      this.m.delete(old);
      this.bytes -= e.size;
    }
  }
}
