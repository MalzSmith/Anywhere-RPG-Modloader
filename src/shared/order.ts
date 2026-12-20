export interface Orderable {
  owner: string;
  priority: number;
  before: string[];
  after: string[];
  seq: number;
}

/**
 * Higher priority first, then registration order; before/after name owners (mod ids)
 * and win over priority. A cycle cannot be honoured, so the entries in it keep their
 * base order instead of being dropped.
 */
export function orderEntries<T extends Orderable>(list: readonly T[]): T[] {
  const base = [...list].sort((a, b) => b.priority - a.priority || a.seq - b.seq);
  if (!base.some(e => e.before.length || e.after.length)) return base;
  const rank = new Map(base.map((e, i) => [e, i]));
  const out = new Map<T, Set<T>>(base.map(e => [e, new Set<T>()]));
  const indeg = new Map<T, number>(base.map(e => [e, 0]));
  const edge = (from: T, to: T) => {
    if (from === to || out.get(from)!.has(to)) return;
    out.get(from)!.add(to);
    indeg.set(to, indeg.get(to)! + 1);
  };
  for (const a of base) {
    for (const b of base) {
      if (a.before.includes(b.owner) && a.owner !== b.owner) edge(a, b);
      if (a.after.includes(b.owner) && a.owner !== b.owner) edge(b, a);
    }
  }
  const result: T[] = [];
  const ready = base.filter(e => indeg.get(e) === 0);
  while (ready.length) {
    ready.sort((a, b) => rank.get(a)! - rank.get(b)!);
    const e = ready.shift()!;
    result.push(e);
    for (const t of out.get(e)!) {
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) ready.push(t);
    }
  }
  if (result.length < base.length) for (const e of base) if (!result.includes(e)) result.push(e);
  return result;
}

export function toOwnerList(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
