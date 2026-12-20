import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import type { CallMod } from '../shared/call.ts';
import { applyGroup, matchesFile, normalizeGroup, type GroupSpec, type NormalizedGroup } from './patch-engine.ts';
import { VERSION } from '../version.ts';
import type { Logger } from './log.ts';

export type GroupStatus = 'pending' | 'applied' | 'failed' | 'disabled';

export interface GroupRecord {
  owner: string;
  name: string;
  group: NormalizedGroup;
  status: GroupStatus;
  reason?: string;
  conflicts?: Conflict[];
  files: string[];
  listeners: ((status: GroupStatus, reason?: string) => void)[];
}


export interface PatchGroupHandle {
  readonly name: string;
  readonly owner: string;
  readonly status: GroupStatus;
  readonly reason: string | undefined;
  /** Called on every status change, and right away if the group already has a final status. */
  onChange(fn: (status: GroupStatus, reason?: string) => void): void;
}

export interface Conflict { owner: string; name: string }
export interface PatchStatus { owner: string; name: string; status: GroupStatus; reason?: string; conflicts?: Conflict[]; files: string[]; provides: string[] }

const MIME: Record<string, string> = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.txt': 'text/plain',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.wasm': 'application/wasm', '.woff2': 'font/woff2',
};
const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.json', '.txt', '.svg']);

/** Where mod files are served, relative to the game's root: next to its own page, so a mod's modules can import each other by relative path. */
export const MOD_FILES = 'dist/modloader/';

export function createPatchRegistry(opts: {
  electron: any;
  appRoot: string;
  log: Logger;
  callMod: CallMod;
  /** Where patched files are cached between game starts; null disables the cache. */
  cacheDir: string | null;
  /** The file behind a served mod path ("<id>/<path>"), or null if there is none. */
  modFile: (rel: string) => string | null;
  /** Changes whenever a mod's code files change, so a cached result is never reused for edited code. */
  stampOf: (owner: string) => string;
  onStatus: (record: GroupRecord) => void;
}) {
  const { electron, appRoot, log, callMod } = opts;
  const records: GroupRecord[] = [];
  const cache = new Map<string, { mtimeMs: number; text: string }>();
  let ready = false;
  let installed = false;

  const safe = (owner: string, fn: () => void) => {
    try { fn(); } catch (e) { log.at('error', owner, 'patch listener failed:', e); }
  };

  function setStatus(r: GroupRecord, status: GroupStatus, reason?: string) {
    if (r.status === status && r.reason === reason) return;
    r.status = status;
    r.reason = reason;
    for (const fn of r.listeners) safe(r.owner, () => fn(status, reason));
    opts.onStatus(r);
  }

  function group(owner: string, name: string, spec: GroupSpec): PatchGroupHandle {
    if (typeof name !== 'string' || !/^[\w.:-]{1,100}$/.test(name)) throw new TypeError(`invalid patch group name: ${String(name)}`);
    if (records.some(r => r.owner === owner && r.name === name)) throw new Error(`patch group "${name}" is already registered`);
    const r: GroupRecord = { owner, name, group: normalizeGroup(name, spec), status: 'pending', files: [], listeners: [] };
    records.push(r);
    added();
    return Object.freeze({
      name,
      owner,
      get status() { return r.status; },
      get reason() { return r.reason; },
      onChange(fn: (status: GroupStatus, reason?: string) => void) {
        if (typeof fn !== 'function') throw new TypeError('onChange needs a function');
        r.listeners.push(fn);
        if (r.status !== 'pending') safe(owner, () => fn(r.status, r.reason));
      },
    });
  }

  function added() {
    cache.clear();
    // A patch registered after the page loaded applies from the next page load on.
    if (ready) install(false);
  }

  function disableOwner(owner: string, reason: string) {
    for (const r of records) {
      if (r.owner === owner && r.status === 'pending') setStatus(r, 'disabled', reason);
    }
    cache.clear();
  }

  interface Outcome { owner: string; name: string; ok: boolean; reason?: string; conflicts?: Conflict[] }

  function applyOutcome(rel: string, o: Outcome) {
    const r = records.find(x => x.owner === o.owner && x.name === o.name);
    if (!r) return;
    if (o.ok) {
      if (!r.files.includes(rel)) r.files.push(rel);
      log(r.owner, `patch group "${r.name}" applied to ${rel}`);
      if (r.status !== 'failed') setStatus(r, 'applied');
    } else {
      log.at('warn', r.owner, `patch group "${r.name}" not applied to ${rel}: ${o.reason}`);
      r.conflicts = o.conflicts;
      setStatus(r, 'failed', `${rel}: ${o.reason}`);
    }
  }

  /** Applies every matching patch, in registration order, to one file's text. */
  async function transform(rel: string, text: string): Promise<{ text: string; outcomes: Outcome[] }> {
    const original = text;
    const outcomes: Outcome[] = [];
    const appliedHere: GroupRecord[] = [];
    for (const r of records) {
      if (r.status === 'disabled' || !matchesFile(r.group.file, rel)) continue;
      const current = text;
      const res = callMod(r.owner, `patch:${r.name}`, () => applyGroup(current, r.group, rel));
      if (res.ok) { text = res.text; appliedHere.push(r); }
      const conflicts = res.ok ? [] : conflictsOf(r, original, appliedHere, rel);
      const outcome: Outcome = res.ok ? { owner: r.owner, name: r.name, ok: true }
        : conflicts.length ? { owner: r.owner, name: r.name, ok: false, reason: `${res.reason}; it applies to the unmodified file, so ${conflicts.map(c => `${c.owner} ("${c.name}")`).join(', ')} changed the same code first`, conflicts }
        : { owner: r.owner, name: r.name, ok: false, reason: res.reason };
      outcomes.push(outcome);
      applyOutcome(rel, outcome);
    }
    return { text, outcomes };
  }

  // A group that fails only after other mods' groups ran is a conflict, not a game update.
  // Patching runs once per file and failures are rare, so trying again here is cheap.
  function conflictsOf(r: GroupRecord, original: string, before: GroupRecord[], rel: string): Conflict[] {
    const others = before.filter(g => g.owner !== r.owner);
    const tryOn = (text: string) => callMod(r.owner, `patch:${r.name}`, () => applyGroup(text, r.group, rel)).ok;
    if (!others.length || !tryOn(original)) return [];
    const culprits = others.filter(g => {
      const alone = callMod(g.owner, `patch:${g.name}`, () => applyGroup(original, g.group, rel));
      return alone.ok && !tryOn(alone.text);
    });
    // No single group breaks it, so only their combination does: name them all.
    return (culprits.length ? culprits : others).map(g => ({ owner: g.owner, name: g.name }));
  }

  // Applying hundreds of edits to a multi-megabyte bundle takes seconds, so the result is
  // kept on disk. The key covers everything the result depends on: the loader, the original
  // file, every matching group's spec (functions by source) and the code of the mods that
  // registered them.
  function cacheKey(rel: string, original: string): string | null {
    if (!opts.cacheDir) return null;
    const h = crypto.createHash('sha256').update(`${VERSION}\0${rel}\0`).update(original);
    for (const r of records) {
      if (r.status === 'disabled' || !matchesFile(r.group.file, rel)) continue;
      const g = r.group;
      h.update(JSON.stringify([r.owner, r.name, opts.stampOf(r.owner), String(g.file), g.edits.map(e => [typeof e.find, String(e.find), e.kind, String(e.value), e.count]), String(g.transform ?? '')]));
    }
    return h.digest('hex');
  }

  const cacheFile = (rel: string) => path.join(opts.cacheDir!, `${rel.replace(/[^\w.-]+/g, '_')}.json`);

  async function cachedTransform(rel: string, original: string): Promise<string> {
    const key = cacheKey(rel, original);
    if (key) {
      try {
        const hit = JSON.parse(await fs.promises.readFile(cacheFile(rel), 'utf8'));
        if (hit.key === key && typeof hit.text === 'string') {
          for (const o of hit.outcomes) applyOutcome(rel, o);
          log('loader', `${rel}: patched result reused from cache`);
          return hit.text;
        }
      } catch {}
    }
    const res = await transform(rel, original);
    if (key) {
      try {
        await fs.promises.mkdir(opts.cacheDir!, { recursive: true });
        await fs.promises.writeFile(cacheFile(rel), JSON.stringify({ key, outcomes: res.outcomes, text: res.text }));
      } catch (e) { log.at('warn', 'loader', `could not cache the patched ${rel}:`, e); }
    }
    return res.text;
  }

  const relOf = (filePath: string | null) => {
    if (!filePath) return null;
    const rel = path.relative(appRoot, filePath).split(path.sep).join('/');
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null;
  };

  const wants = (rel: string) => records.some(r => r.status !== 'disabled' && matchesFile(r.group.file, rel));

  async function patchedText(rel: string, filePath: string): Promise<string> {
    const stat = await fs.promises.stat(filePath);
    const hit = cache.get(rel);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.text;
    const text = await cachedTransform(rel, await fs.promises.readFile(filePath, 'utf8'));
    cache.set(rel, { mtimeMs: stat.mtimeMs, text });
    return text;
  }

  async function serveModFile(rel: string): Promise<Response> {
    const file = opts.modFile(rel);
    if (!file) return new Response('not found', { status: 404 });
    try {
      const ext = path.extname(file).toLowerCase();
      const type = (MIME[ext] || 'application/octet-stream') + (TEXT.has(ext) ? '; charset=utf-8' : '');
      return new Response(await fs.promises.readFile(file), { headers: { 'content-type': type } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  }

  // file:// is only intercepted when a mod is loaded: passing every game asset (audio, wasm,
  // workers) through a JS handler is a risk not worth taking for an unmodded game.
  function install(serving: boolean) {
    if (installed || (!records.length && !serving)) return;
    const { protocol, net } = electron;
    protocol.handle('file', async (request: Request) => {
      let filePath: string | null;
      try { filePath = url.fileURLToPath(request.url); } catch { filePath = null; }
      const rel = relOf(filePath);
      if (rel?.startsWith(MOD_FILES)) return serveModFile(rel.slice(MOD_FILES.length));
      if (!rel || !wants(rel)) return net.fetch(request, { bypassCustomProtocolHandlers: true });
      try {
        const text = await patchedText(rel, filePath!);
        const type = MIME[path.extname(filePath!).toLowerCase()] || 'application/octet-stream';
        return new Response(text, { headers: { 'content-type': `${type}; charset=utf-8` } });
      } catch (e) {
        log.at('error', 'loader', `patched read failed for ${rel}, serving the original:`, e);
        return net.fetch(request, { bypassCustomProtocolHandlers: true });
      }
    });
    installed = true;
    log('loader', `file protocol intercepted (${records.length} patch(es))`);
  }

  function markReady(serving: boolean) {
    ready = true;
    install(serving);
  }

  function statusList(): PatchStatus[] {
    return records.map(r => ({ owner: r.owner, name: r.name, status: r.status, reason: r.reason, ...(r.conflicts?.length ? { conflicts: r.conflicts } : {}), files: [...r.files], provides: [...r.group.provides] }));
  }

  return { group, disableOwner, markReady, statusList };
}

export type PatchRegistry = ReturnType<typeof createPatchRegistry>;
