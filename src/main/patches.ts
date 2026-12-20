import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import type { CallMod } from '../shared/call.ts';
import { errorMessage } from '../shared/format.ts';
import { applyGroup, matchesFile, normalizeGroup, type FileTest, type GroupSpec, type NormalizedGroup } from './patch-engine.ts';
import { VERSION } from '../version.ts';
import type { Logger } from './log.ts';

export type GroupStatus = 'pending' | 'applied' | 'failed' | 'disabled';

export interface GroupRecord {
  kind: 'group';
  owner: string;
  name: string;
  group: NormalizedGroup;
  status: GroupStatus;
  reason?: string;
  files: string[];
  listeners: ((status: GroupStatus, reason?: string) => void)[];
}

interface LegacyRecord {
  kind: 'legacy';
  owner: string;
  test: FileTest;
  transform: (text: string, file: string) => unknown;
  disabled: boolean;
  errors: string[];
}

type PatchRecord = GroupRecord | LegacyRecord;

export interface PatchGroupHandle {
  readonly name: string;
  readonly owner: string;
  readonly status: GroupStatus;
  readonly reason: string | undefined;
  /** Called on every status change, and right away if the group already has a final status. */
  onChange(fn: (status: GroupStatus, reason?: string) => void): void;
}

export interface PatchStatus { owner: string; name: string; status: GroupStatus; reason?: string; files: string[]; provides: string[] }

const MIME: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };

export function createPatchRegistry(opts: {
  electron: any;
  appRoot: string;
  log: Logger;
  callMod: CallMod;
  /** Where patched files are cached between game starts; null disables the cache. */
  cacheDir: string | null;
  /** Changes whenever a mod's code files change, so a cached result is never reused for edited code. */
  stampOf: (owner: string) => string;
  onStatus: (record: GroupRecord) => void;
}) {
  const { electron, appRoot, log, callMod } = opts;
  const records: PatchRecord[] = [];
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
    if (records.some(r => r.kind === 'group' && r.owner === owner && r.name === name)) throw new Error(`patch group "${name}" is already registered`);
    const r: GroupRecord = { kind: 'group', owner, name, group: normalizeGroup(name, spec), status: 'pending', files: [], listeners: [] };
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

  function legacy(owner: string, test: FileTest, transform: (text: string, file: string) => unknown) {
    if (typeof transform !== 'function') throw new TypeError('assets.patch needs a transform function');
    records.push({ kind: 'legacy', owner, test, transform, disabled: false, errors: [] });
    added();
  }

  function added() {
    cache.clear();
    // A patch registered after the page loaded applies from the next page load on.
    if (ready) install();
  }

  function disableOwner(owner: string, reason: string) {
    for (const r of records) {
      if (r.owner !== owner) continue;
      if (r.kind === 'legacy') r.disabled = true;
      else if (r.status === 'pending') setStatus(r, 'disabled', reason);
    }
    cache.clear();
  }

  interface Outcome { owner: string; name: string; ok: boolean; reason?: string }

  function applyOutcome(rel: string, o: Outcome) {
    const r = records.find((x): x is GroupRecord => x.kind === 'group' && x.owner === o.owner && x.name === o.name);
    if (!r) return;
    if (o.ok) {
      if (!r.files.includes(rel)) r.files.push(rel);
      log(r.owner, `patch group "${r.name}" applied to ${rel}`);
      if (r.status !== 'failed') setStatus(r, 'applied');
    } else {
      log.at('warn', r.owner, `patch group "${r.name}" not applied to ${rel}: ${o.reason}`);
      setStatus(r, 'failed', `${rel}: ${o.reason}`);
    }
  }

  /** Applies every matching patch, in registration order, to one file's text. */
  async function transform(rel: string, text: string): Promise<{ text: string; outcomes: Outcome[] }> {
    const outcomes: Outcome[] = [];
    for (const r of records) {
      if (r.kind === 'legacy') {
        if (r.disabled || !matchesFile(r.test, rel)) continue;
        try {
          const current = text;
          const out = await callMod(r.owner, `patch:${rel}`, () => r.transform(current, rel));
          if (typeof out === 'string') text = out;
        } catch (e) {
          r.errors.push(`${rel}: ${errorMessage(e)}`);
          log.at('error', r.owner, `asset patch failed for ${rel}:`, e);
        }
        continue;
      }
      if (r.status === 'disabled' || !matchesFile(r.group.file, rel)) continue;
      const current = text;
      const res = callMod(r.owner, `patch:${r.name}`, () => applyGroup(current, r.group, rel));
      if (res.ok) text = res.text;
      const outcome = res.ok ? { owner: r.owner, name: r.name, ok: true } : { owner: r.owner, name: r.name, ok: false, reason: res.reason };
      outcomes.push(outcome);
      applyOutcome(rel, outcome);
    }
    return { text, outcomes };
  }

  // Applying hundreds of edits to a multi-megabyte bundle takes seconds, so the result is
  // kept on disk. The key covers everything the result depends on: the loader, the original
  // file, every matching group's spec (functions by source) and the code of the mods that
  // registered them. Legacy transforms can do anything, so they turn the cache off.
  function cacheKey(rel: string, original: string): string | null {
    if (!opts.cacheDir) return null;
    if (records.some(r => r.kind === 'legacy' && !r.disabled && matchesFile(r.test, rel))) return null;
    const h = crypto.createHash('sha256').update(`${VERSION}\0${rel}\0`).update(original);
    for (const r of records) {
      if (r.kind !== 'group' || r.status === 'disabled' || !matchesFile(r.group.file, rel)) continue;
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

  const wants = (rel: string) => records.some(r => (r.kind === 'legacy' ? !r.disabled && matchesFile(r.test, rel) : r.status !== 'disabled' && matchesFile(r.group.file, rel)));

  async function patchedText(rel: string, filePath: string): Promise<string> {
    const stat = await fs.promises.stat(filePath);
    const hit = cache.get(rel);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.text;
    const text = await cachedTransform(rel, await fs.promises.readFile(filePath, 'utf8'));
    cache.set(rel, { mtimeMs: stat.mtimeMs, text });
    return text;
  }

  // file:// is only intercepted once some mod asks for a patch: passing every game asset
  // (audio, wasm, workers) through a JS handler is a risk not worth taking otherwise.
  function install() {
    if (installed || !records.length) return;
    const { protocol, net } = electron;
    protocol.handle('file', async (request: Request) => {
      let filePath: string | null;
      try { filePath = url.fileURLToPath(request.url); } catch { filePath = null; }
      const rel = relOf(filePath);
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
    log('loader', `file protocol intercepted for ${records.length} patch(es)`);
  }

  function markReady() {
    ready = true;
    install();
  }

  function statusList(): PatchStatus[] {
    return records.filter((r): r is GroupRecord => r.kind === 'group').map(r => ({ owner: r.owner, name: r.name, status: r.status, reason: r.reason, files: [...r.files], provides: [...r.group.provides] }));
  }

  function legacyErrors(): { owner: string; message: string }[] {
    return records.flatMap(r => (r.kind === 'legacy' ? r.errors.map(message => ({ owner: r.owner, message })) : []));
  }

  return { group, legacy, disableOwner, markReady, statusList, legacyErrors };
}

export type PatchRegistry = ReturnType<typeof createPatchRegistry>;
