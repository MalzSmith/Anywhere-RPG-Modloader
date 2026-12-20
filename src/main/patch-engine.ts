import { BUNDLE_FILE } from '../constants.ts';
import { errorMessage } from '../shared/format.ts';
import { HOOK_TYPES, validateHookName, type HookType } from '../shared/hooks.ts';

export type FileTest = string | RegExp | ((file: string) => boolean);
export type Count = number | '+' | 'any';
export type Replacer = (match: string, ...groups: any[]) => string;

export interface EditSpec {
  find: string | RegExp;
  replace?: string | Replacer;
  before?: string;
  after?: string;
  count?: Count;
}

export interface GroupSpec {
  file?: FileTest;
  edits?: EditSpec[];
  transform?: (text: string, file: string) => string;
  provides?: string[];
}

export interface NormalizedGroup {
  file: FileTest;
  edits: NormalizedEdit[];
  transform?: (text: string, file: string) => string;
  provides: string[];
}

export interface NormalizedEdit { find: string | RegExp; kind: 'replace' | 'before' | 'after'; value: string | Replacer; count: Count }

export type ApplyResult = { ok: true; text: string } | { ok: false; reason: string };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function matchesFile(test: FileTest, file: string): boolean {
  if (typeof test === 'function') return !!test(file);
  if (test instanceof RegExp) {
    test.lastIndex = 0;
    return test.test(file);
  }
  return test === file;
}

/** Throws on a malformed group, so the mistake surfaces when the mod registers it, not on a player's machine later. */
export function normalizeGroup(name: string, spec: GroupSpec): NormalizedGroup {
  const where = `patch group "${name}"`;
  if (!spec || typeof spec !== 'object') throw new TypeError(`${where}: expected an object`);
  const file = spec.file ?? BUNDLE_FILE;
  if (!(typeof file === 'string' || file instanceof RegExp || typeof file === 'function')) throw new TypeError(`${where}: file must be a string, RegExp or function`);
  const rawEdits = spec.edits ?? [];
  if (!Array.isArray(rawEdits)) throw new TypeError(`${where}: edits must be an array`);
  if (spec.transform !== undefined && typeof spec.transform !== 'function') throw new TypeError(`${where}: transform must be a function`);
  if (!rawEdits.length && !spec.transform) throw new TypeError(`${where}: needs edits or a transform`);
  const edits = rawEdits.map((e, i): NormalizedEdit => {
    const at = `${where}, edit ${i + 1}`;
    if (!e || !(typeof e.find === 'string' || e.find instanceof RegExp)) throw new TypeError(`${at}: find must be a string or RegExp`);
    if (e.find === '') throw new TypeError(`${at}: find must not be empty`);
    const kinds = (['replace', 'before', 'after'] as const).filter(k => e[k] !== undefined);
    if (kinds.length !== 1) throw new TypeError(`${at}: give exactly one of replace, before, after`);
    const kind = kinds[0];
    const value = e[kind]!;
    if (kind === 'replace' ? !(typeof value === 'string' || typeof value === 'function') : typeof value !== 'string') {
      throw new TypeError(`${at}: ${kind} must be a string${kind === 'replace' ? ' or function' : ''}`);
    }
    const count = e.count ?? 1;
    if (!(count === '+' || count === 'any' || (Number.isInteger(count) && (count as number) >= 0))) throw new TypeError(`${at}: count must be a whole number, '+' or 'any'`);
    return { find: e.find, kind, value, count };
  });
  const provides = (spec.provides ?? []).map(n => validateHookName(n));
  return { file, edits, transform: spec.transform, provides };
}

function globalRe(find: string | RegExp): RegExp {
  if (typeof find === 'string') return new RegExp(escapeRe(find), 'g');
  return new RegExp(find.source, find.flags.includes('g') ? find.flags : find.flags + 'g');
}

const describe = (find: string | RegExp) => {
  const s = typeof find === 'string' ? JSON.stringify(find) : String(find);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
};

const countOk = (want: Count, got: number) => (want === 'any' ? true : want === '+' ? got >= 1 : got === want);
const countText = (want: Count) => (want === '+' ? 'at least 1' : String(want));

function findAll(text: string, find: string | RegExp): RegExpMatchArray[] {
  if (typeof find !== 'string') return [...text.matchAll(globalRe(find))];
  const out: RegExpMatchArray[] = [];
  for (let at = text.indexOf(find); at !== -1; at = text.indexOf(find, at + find.length)) {
    out.push(Object.assign([find], { index: at, input: text }) as RegExpMatchArray);
  }
  return out;
}

// String.prototype.replace's $-patterns, applied to one match found earlier, so each edit
// scans the bundle once instead of once to count and once more to replace.
function substitute(template: string, m: RegExpMatchArray, text: string): string {
  return template.replace(/\$(\$|&|`|'|\d{1,2}|<([^>]*)>)/g, (all, tok: string, name: string | undefined) => {
    if (tok === '$') return '$';
    if (tok === '&') return m[0];
    if (tok === '`') return text.slice(0, m.index);
    if (tok === "'") return text.slice(m.index! + m[0].length);
    if (name !== undefined) return m.groups ? m.groups[name] ?? '' : all;
    const n = Number(tok);
    if (n >= 1 && n < m.length) return m[n] ?? '';
    if (tok.length === 2 && Number(tok[0]) >= 1 && Number(tok[0]) < m.length) return (m[Number(tok[0])] ?? '') + tok[1];
    return all;
  });
}

function replacement(e: NormalizedEdit, m: RegExpMatchArray, text: string): string {
  const v = e.value;
  if (e.kind === 'before') return (v as string) + m[0];
  if (e.kind === 'after') return m[0] + (v as string);
  if (typeof v === 'function') return String(v(m[0], ...m.slice(1), m.index, text, ...(m.groups ? [m.groups] : [])));
  return typeof e.find === 'string' ? v : substitute(v, m, text);
}

/** All edits apply to a working copy; the first one that does not match as expected discards them all. */
export function applyGroup(text: string, group: NormalizedGroup, file: string): ApplyResult {
  let work = text;
  for (const [i, e] of group.edits.entries()) {
    const matches = findAll(work, e.find);
    if (!countOk(e.count, matches.length)) {
      const n = matches.length;
      return { ok: false, reason: `edit ${i + 1} (${describe(e.find)}) found ${n} match${n === 1 ? '' : 'es'}, expected ${countText(e.count)}` };
    }
    if (!matches.length) continue;
    try {
      const parts: string[] = [];
      let last = 0;
      for (const m of matches) {
        parts.push(work.slice(last, m.index), replacement(e, m, work));
        last = m.index! + m[0].length;
      }
      parts.push(work.slice(last));
      work = parts.join('');
    } catch (err) {
      return { ok: false, reason: `edit ${i + 1} (${describe(e.find)}) threw: ${errorMessage(err)}` };
    }
  }
  if (group.transform) {
    let out: unknown;
    try { out = group.transform(work, file); } catch (err) { return { ok: false, reason: `transform threw: ${errorMessage(err)}` }; }
    if (typeof out !== 'string') return { ok: false, reason: 'transform did not return a string' };
    work = out;
  }
  return { ok: true, text: work };
}

const FALLBACK: Record<HookType, (args: string[]) => string> = {
  action: () => 'undefined',
  filter: args => args[0] ?? 'undefined',
  first: () => 'undefined',
  collect: () => '[]',
  around: args => `(${args[0]})(${args.slice(1).join(',')})`,
};

/**
 * JavaScript source for calling a page hook from patched game code. When the loader's page
 * runtime is missing the expression behaves as if the hook had no handlers, so a broken
 * loader can never take the game down with it.
 */
export function hookExpr(type: HookType, name: string, ...args: string[]): string {
  if (!HOOK_TYPES.includes(type)) throw new TypeError(`hookExpr: unknown hook type ${String(type)}`);
  validateHookName(name);
  if (type === 'around' && !args.length) throw new TypeError('hookExpr: an around hook needs the original function expression as its first argument');
  if (args.some(a => typeof a !== 'string')) throw new TypeError('hookExpr: arguments are JavaScript expressions and must be strings');
  const g = 'globalThis.AnywhereModLoader';
  const call = `${g}.hooks.${type}(${[JSON.stringify(name), ...args].join(',')})`;
  return `(${g}&&${g}.hooks?${call}:${FALLBACK[type](args)})`;
}
