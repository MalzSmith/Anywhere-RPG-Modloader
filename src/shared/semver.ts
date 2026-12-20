export interface Version { major: number; minor: number; patch: number; pre: (string | number)[] }

type Op = '<' | '<=' | '>' | '>=' | '=';
interface Comparator { op: Op; v: Version }

const VERSION_RE = /^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\s*$/;
const PART = '(?:x|X|\\*|\\d+)';
const PARTIAL_RE = new RegExp(`^v?(${PART})(?:\\.(${PART}))?(?:\\.(${PART}))?(?:-([0-9A-Za-z.-]+))?(?:\\+[0-9A-Za-z.-]+)?$`);

const splitPre = (s: string | undefined) => (s ? s.split('.').map(p => (/^\d+$/.test(p) ? Number(p) : p)) : []);

// Missing minor/patch count as 0, because mod authors write "1.2" as often as "1.2.0".
export function parseVersion(text: unknown): Version | null {
  if (typeof text !== 'string') return null;
  const m = VERSION_RE.exec(text);
  if (!m) return null;
  return { major: Number(m[1]), minor: m[2] ? Number(m[2]) : 0, patch: m[3] ? Number(m[3]) : 0, pre: splitPre(m[4]) };
}

export function compareVersions(a: Version, b: Version): number {
  for (const k of ['major', 'minor', 'patch'] as const) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  if (!a.pre.length || !b.pre.length) return a.pre.length ? -1 : b.pre.length ? 1 : 0;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    if (typeof x === 'number') return -1;
    if (typeof y === 'number') return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

function parseComparator(token: string): Comparator[] | null {
  const m = /^(\^|~|>=|<=|>|<|=)?(.*)$/.exec(token)!;
  const op = m[1] || '';
  const p = PARTIAL_RE.exec(m[2]);
  if (!p) return null;
  const wild = (s: string | undefined) => s === undefined || s === 'x' || s === 'X' || s === '*';
  const parts = [p[1], p[2], p[3]];
  let known = 0;
  while (known < 3 && !wild(parts[known])) known++;
  const [M, mi, pa] = parts.map((s, i) => (i < known ? Number(s) : 0));
  const v = (major: number, minor: number, patch: number, pre: (string | number)[] = []): Version => ({ major, minor, patch, pre });
  const lower = v(M, mi, pa, known === 3 ? splitPre(p[4]) : []);
  const bump = (k: number) => (k === 1 ? v(M + 1, 0, 0) : k === 2 ? v(M, mi + 1, 0) : v(M, mi, pa + 1));
  if (known === 0) return op === '<' || op === '>' ? [{ op: '<', v: v(0, 0, 0) }] : [];
  switch (op) {
    case '':
    case '=':
      return known === 3 ? [{ op: '=', v: lower }] : [{ op: '>=', v: lower }, { op: '<', v: bump(known) }];
    case '^': {
      const k = M > 0 || known === 1 ? 1 : mi > 0 || known === 2 ? 2 : 3;
      return [{ op: '>=', v: lower }, { op: '<', v: bump(k) }];
    }
    case '~':
      return [{ op: '>=', v: lower }, { op: '<', v: bump(known === 1 ? 1 : 2) }];
    case '>=': return [{ op: '>=', v: lower }];
    case '<': return [{ op: '<', v: lower }];
    case '>': return known === 3 ? [{ op: '>', v: lower }] : [{ op: '>=', v: bump(known) }];
    case '<=': return known === 3 ? [{ op: '<=', v: lower }] : [{ op: '<', v: bump(known) }];
  }
  return null;
}

/** Supports what mod authors actually write: 1.2.3, 1.2, 1.x, *, ^, ~, >=, <, >, <=, =, spaces (AND) and ||. */
export function parseRange(text: unknown): Comparator[][] | null {
  if (typeof text !== 'string') return null;
  const sets: Comparator[][] = [];
  for (const alt of text.split('||')) {
    const tokens = alt.trim().replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1').split(/\s+/).filter(Boolean);
    const set: Comparator[] = [];
    for (const t of tokens) {
      const c = parseComparator(t);
      if (!c) return null;
      set.push(...c);
    }
    sets.push(set);
  }
  return sets;
}

export function validRange(text: unknown): boolean {
  return parseRange(text) !== null;
}

function test(c: Comparator, v: Version): boolean {
  const r = compareVersions(v, c.v);
  switch (c.op) {
    case '<': return r < 0;
    case '<=': return r <= 0;
    case '>': return r > 0;
    case '>=': return r >= 0;
    default: return r === 0;
  }
}

// As in npm: a prerelease only satisfies a range that names a prerelease of the same
// x.y.z, so a 2.0.0-beta loader never claims to satisfy "^1.0".
export function satisfies(version: unknown, range: unknown): boolean {
  const v = typeof version === 'string' ? parseVersion(version) : null;
  const r = parseRange(range);
  if (!v || !r) return false;
  return r.some(set => {
    if (!set.every(c => test(c, v))) return false;
    if (!v.pre.length) return true;
    return set.some(c => c.v.pre.length && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch);
  });
}
