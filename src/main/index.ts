import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CH, DEFAULT_START_TIMEOUT, PRELOAD_ID } from '../constants.ts';
import { callDirect, type CallMod } from '../shared/call.ts';
import { errorMessage, isThenable } from '../shared/format.ts';
import { createHookRegistry } from '../shared/hooks.ts';
import { VERSION } from '../version.ts';
import { makeApi, makeLegacyApi, type LoaderContext } from './api.ts';
import { createCompatReport, detectGame, type GameInfo } from './compat.ts';
import { createConfigStore } from './config.ts';
import { patchIpcMain } from './ipc.ts';
import { createLogger } from './log.ts';
import { isInstalled, readManifest, type Manifest } from './manifest.ts';
import { createPatchRegistry } from './patches.ts';
import { resolveLoadOrder, type Problem } from './resolve.ts';

export interface InitOptions {
  /** Shown in the log: how the loader was started. */
  injector?: string;
  userData?: string;
  modsDir?: string;
  /** The game's resources/app folder. Defaults to two levels above this file. */
  appRoot?: string;
  /** The electron module. Only the test kit passes one. */
  electron?: any;
  /** How long a mod's start() may take before it counts as failed, in ms. */
  startTimeout?: number;
}

export type ModStatus = 'registered' | 'starting' | 'started' | 'failed';

export interface ModRecord {
  manifest: Manifest;
  id: string;
  status: ModStatus;
  error?: string;
  exports: unknown;
  api?: any;
  register?: (api: any) => unknown;
  start?: (api: any) => unknown;
  pendingRegister?: PromiseLike<unknown>;
  started: Promise<void>;
  ready: Promise<unknown>;
  resolveReady: (v: unknown) => void;
  rejectReady: (e: unknown) => void;
}

const MARK = Symbol.for('anywhere-modloader');

class DependencyFailed extends Error {
  dep: string;
  constructor(dep: string) {
    super(`needs: ${dep} (failed to load)`);
    this.dep = dep;
  }
}

function enabledModIds(userData: string): string[] {
  let order: unknown = [];
  try {
    const kv = JSON.parse(fs.readFileSync(path.join(userData, 'kv.json'), 'utf8'));
    order = JSON.parse(kv && kv.modOrder ? kv.modOrder : '[]');
  } catch {}
  if (!Array.isArray(order)) return [];
  return order.filter(m => m && m.enabled && typeof m.id === 'string').map(m => m.id);
}

const stamps = new Map<string, string>();
/** A hash of a mod's code and data files: changes whenever its code does. */
function codeStamp(dir: string | undefined): string {
  if (!dir) return '';
  let stamp = stamps.get(dir);
  if (stamp !== undefined) return stamp;
  const hash = crypto.createHash('sha256');
  const walk = (d: string, depth: number) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch {}
    for (const e of entries.sort((x, y) => x.name.localeCompare(y.name))) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (depth < 4 && e.name !== 'node_modules') walk(full, depth + 1); }
      else if (/\.(m?js|cjs|json)$/.test(e.name)) {
        try { hash.update(path.relative(dir, full)).update('\0').update(fs.readFileSync(full)); } catch {}
      }
    }
  };
  walk(dir, 0);
  stamp = hash.digest('hex');
  stamps.set(dir, stamp);
  return stamp;
}

function withTimeout<T>(p: PromiseLike<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} did not finish within ${ms / 1000} s`)), ms);
    (t as { unref?: () => void }).unref?.();
    Promise.resolve(p).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

/** Accepts module.exports = fn | { register, start }, and ES modules with a default or named exports. */
function entryPoints(loaded: any): { register?: (api: any) => unknown; start?: (api: any) => unknown } {
  const def = loaded && typeof loaded === 'object' && 'default' in loaded && loaded.default != null ? loaded.default : loaded;
  if (typeof def === 'function') return { register: def };
  if (def && typeof def === 'object') {
    return {
      register: typeof def.register === 'function' ? def.register : undefined,
      start: typeof def.start === 'function' ? def.start : undefined,
    };
  }
  return {};
}

export function initMain(options: InitOptions = {}) {
  const electron = options.electron ?? require('electron');
  const { app, ipcMain } = electron;
  if (ipcMain[MARK]) return ipcMain[MARK];

  const userData: string = options.userData || app.getPath('userData');
  const modsDir = options.modsDir || path.join(userData, 'mods');
  const appRoot = options.appRoot || path.resolve(__dirname, '..', '..');
  const startTimeout = options.startTimeout ?? DEFAULT_START_TIMEOUT;
  const log = createLogger(path.join(userData, 'modloader.log'));
  const injector = options.injector || 'unknown';
  log('loader', `v${VERSION} starting (injector: ${injector}, electron ${process.versions.electron || 'none'})`);

  const callMod: CallMod = callDirect;
  const ipc = patchIpcMain(ipcMain, log, callMod);
  const hooks = createHookRegistry((owner, message, error) => log.at('error', owner, message, ...(error === undefined ? [] : [error])), callMod);
  const problems: (Problem & { kind?: string })[] = [];
  const records = new Map<string, ModRecord>();
  const loaded: ModRecord[] = [];
  const rendererScripts: { id: string; label: string; code: string; api: 'v1' | 'legacy' }[] = [];
  const readyCallbacks: [string, () => unknown][] = [];
  const quitCallbacks: [string, () => unknown][] = [];
  let isReady = false;
  const game: GameInfo = { root: appRoot, build: null, bundle: null, version: null };
  Object.assign(game, detectGame(appRoot));
  const compat = createCompatReport(path.join(userData, 'modloader-compat.json'), VERSION, log);

  const patches = createPatchRegistry({
    electron,
    appRoot,
    log,
    callMod,
    cacheDir: path.join(userData, 'modloader-cache'),
    stampOf: id => codeStamp(records.get(id)?.manifest.dir),
    onStatus: r => {
      const rec = records.get(r.owner);
      // Hooks live per process and the hook a group provides is usually defined in the page,
      // so its availability is set here and sent to every page.
      const available = r.status === 'applied';
      const reason = available ? undefined : `patch group "${r.name}" ${r.status}: ${r.reason}`;
      if (r.status !== 'pending') {
        for (const name of r.group.provides) {
          hooks.setAvailable(name, available, reason);
          for (const wc of electron.webContents.getAllWebContents()) {
            try { wc.send(CH.hookAvailability, name, available, reason); } catch {}
          }
        }
      }
      compat.record(game.build, r.owner, rec?.manifest.version, r.name, r.status, r.reason);
    },
  });

  const config = createConfigStore({
    userData,
    log,
    electron,
    isKnown: id => records.has(id),
    titleOf: id => records.get(id)?.manifest.title || id,
    callMod,
  });

  const callSafe = (owner: string, what: string, fn: () => unknown) => {
    try {
      const r = callMod(owner, what, fn);
      if (isThenable(r)) Promise.resolve(r).catch(e => log.at('error', owner, `${what} failed:`, e));
    } catch (e) { log.at('error', owner, `${what} failed:`, e); }
  };

  function fail(rec: ModRecord, message: string, error?: unknown) {
    if (rec.status === 'failed') return;
    rec.status = 'failed';
    rec.error = message;
    problems.push({ id: rec.id, title: rec.manifest.title, message, kind: 'load' });
    log.at('error', rec.id, message, ...(error && !(error instanceof DependencyFailed) ? [error] : []));
    // Whatever a failed mod hooked into is taken out again, so it cannot act half-loaded.
    hooks.removeOwner(rec.id, `${rec.id} failed to load`);
    ipc.removeOwner(rec.id);
    patches.disableOwner(rec.id, `${rec.id} failed to load`);
    rec.rejectReady(new Error(`${rec.id} failed to load: ${message}`));
  }

  function modList() {
    const out: { id: string; title: string; version?: string; info: Record<string, unknown>; status: string; loaded: boolean; error?: string }[] = [];
    for (const rec of records.values()) {
      out.push({ id: rec.id, title: rec.manifest.title, version: rec.manifest.version, info: rec.manifest.info, status: rec.status, loaded: rec.status !== 'failed', error: rec.error });
    }
    for (const p of problems) {
      if (records.has(p.id) || out.some(m => m.id === p.id)) continue;
      const m = manifests.get(p.id);
      out.push({ id: p.id, title: p.title, version: m?.version, info: m?.info || {}, status: 'skipped', loaded: false, error: p.message });
    }
    return out;
  }

  const modsApi = Object.freeze({
    get: (id: string) => {
      const rec = records.get(id);
      return rec && rec.status !== 'failed' ? rec.exports : null;
    },
    ready: (id: string) => {
      const rec = records.get(id);
      return rec ? rec.ready : Promise.reject(new Error(`mod ${id} is not loaded`));
    },
    has: (id: string) => {
      const rec = records.get(id);
      return !!rec && rec.status !== 'failed';
    },
    list: () => modList().map(({ id, title, version, status, loaded, error }) => ({ id, title, version, status, loaded, error })),
  });

  const legacyLoader = {
    version: VERSION,
    injector,
    userData,
    modsDir,
    mods: loaded,
    problems,
    log: (...a: unknown[]) => log('loader', ...a),
    exports: new Map<string, unknown>(),
  };

  const ctx: LoaderContext = {
    electron,
    log,
    userData,
    modsDir,
    appRoot,
    game,
    hooks,
    ipc,
    patches,
    config,
    mods: modsApi,
    legacyLoader,
    injectRenderer: (id, code, label, api) => rendererScripts.push({ id, label, code: String(code), api }),
    on: (owner, event, fn) => {
      if (typeof fn !== 'function') throw new TypeError(`api.on("${event}") needs a function`);
      if (event === 'ready') {
        if (isReady) callSafe(owner, 'ready handler', fn);
        else readyCallbacks.push([owner, fn]);
      } else if (event === 'quit') quitCallbacks.push([owner, fn]);
      else throw new TypeError(`api.on: unknown event "${String(event)}" (known: ready, quit)`);
    },
  };

  let enabled: string[] = [];
  try { enabled = enabledModIds(userData); } catch (e) { log.at('error', 'loader', 'could not read enabled mods:', e); }
  const manifests = new Map<string, Manifest>();
  for (const id of enabled) {
    const m = readManifest(modsDir, id);
    if (m) manifests.set(id, m);
  }
  const resolved = resolveLoadOrder({ enabled, manifests, isInstalled: id => isInstalled(modsDir, id), loaderVersion: VERSION });
  for (const p of resolved.problems) {
    problems.push({ ...p, kind: 'load' });
    log.at('warn', 'loader', `skipped ${p.id}: ${p.message}`);
  }

  // Registration is synchronous so every patch and hook exists before the game creates its window.
  for (const m of resolved.ordered) {
    if (!m.mainFile && !m.rendererFile) continue;
    let resolveReady!: (v: unknown) => void;
    let rejectReady!: (e: unknown) => void;
    const ready = new Promise<unknown>((res, rej) => { resolveReady = res; rejectReady = rej; });
    ready.catch(() => {});
    const rec: ModRecord = { manifest: m, id: m.id, status: 'registered', exports: {}, started: Promise.resolve(), ready, resolveReady, rejectReady };
    records.set(m.id, rec);
    loaded.push(rec);

    const brokenDep = m.requires.find(r => !r.optional && records.get(r.id)?.status === 'failed');
    if (brokenDep) {
      fail(rec, `needs: ${brokenDep.id} (failed to load)`);
      continue;
    }
    rec.api = m.api === 'legacy' ? makeLegacyApi(ctx, rec) : makeApi(ctx, rec);
    rec.exports = rec.api.exports;
    if (m.api === 'legacy') {
      log.at('warn', m.id, 'uses the 0.x mod API (mod-info.json has no "loader" field). It keeps working until loader 2.0; see docs/migrating.md.');
    }

    if (m.rendererFile) {
      try { ctx.injectRenderer(m.id, fs.readFileSync(m.rendererFile, 'utf8'), path.basename(m.rendererFile), m.api); }
      catch (e) { fail(rec, `renderer script unreadable: ${errorMessage(e)}`, e); continue; }
    }
    if (m.mainFile) {
      try {
        let mod: unknown;
        try {
          mod = callMod(m.id, 'load', () => require(m.mainFile!));
        } catch (e) {
          if ((e as { code?: string }).code === 'ERR_REQUIRE_ASYNC_MODULE') {
            throw new Error(`${path.basename(m.mainFile)} uses top-level await, which the main process cannot wait for; move that code into start()`);
          }
          throw e;
        }
        const { register, start } = entryPoints(mod);
        rec.register = register;
        rec.start = start;
        if (!register && !start) log.at('warn', m.id, `${path.basename(m.mainFile)} exports neither a function nor register/start; it ran, but got no api`);
        const out = register ? callMod(m.id, 'register', () => register(rec.api)) : undefined;
        // An async function passed as the entry point registers nothing synchronously; its
        // result is waited for in the start phase, and its value becomes the exports.
        if (isThenable(out)) rec.pendingRegister = out;
        else if (out && typeof out === 'object') rec.exports = out;
        else rec.exports = rec.api.exports;
      } catch (e) {
        fail(rec, `${path.basename(m.mainFile)} failed: ${errorMessage(e)}`, e);
        continue;
      }
    }
    legacyLoader.exports.set(m.id, rec.exports);
    log('loader', `registered ${m.id}${m.version ? ` ${m.version}` : ''} (main: ${!!m.mainFile}, renderer: ${!!m.rendererFile}, api: ${m.api})`);
  }

  // Each start waits only for the mods it requires, so one slow mod does not hold up unrelated ones.
  const tasks: Promise<void>[] = [];
  for (const rec of loaded) {
    if (rec.status === 'failed') continue;
    rec.started = (async () => {
      for (const req of rec.manifest.requires) {
        const dep = records.get(req.id);
        if (!dep) continue;
        await dep.started;
        if (dep.status === 'failed' && !req.optional) throw new DependencyFailed(req.id);
      }
      if (rec.status === 'failed') return;
      rec.status = 'starting';
      let out: unknown;
      if (rec.pendingRegister) out = await withTimeout(rec.pendingRegister, startTimeout, 'the async entry point');
      if (out && typeof out === 'object') rec.exports = out;
      if (rec.start) {
        out = await withTimeout(Promise.resolve().then(() => callMod(rec.id, 'start', () => rec.start!(rec.api))), startTimeout, 'start()');
        if (out && typeof out === 'object') rec.exports = out;
      }
      if (rec.status !== 'starting') return;
      rec.status = 'started';
      legacyLoader.exports.set(rec.id, rec.exports);
      rec.resolveReady(rec.exports);
    })().catch(e => {
      if (e instanceof DependencyFailed) fail(rec, e.message, e);
      else fail(rec, `start failed: ${errorMessage(e)}`, e);
    });
    tasks.push(rec.started);
  }
  const settled = Promise.all(tasks).then(() => {
    const ok = loaded.filter(r => r.status !== 'failed').length;
    log('loader', `${ok} of ${loaded.length} code mod(s) started, ${enabled.length} mod(s) enabled`);
  });

  // The loader's own channels bypass the middleware chain, so no mod can intercept them.
  function allProblems() {
    const out: { id: string; title: string; message: string; kind: string }[] = problems.map(p => ({ id: p.id, title: p.title, message: p.message, kind: p.kind || 'load' }));
    for (const s of patches.statusList()) {
      if (s.status !== 'failed') continue;
      const title = records.get(s.owner)?.manifest.title || s.owner;
      out.push({ id: s.owner, title, message: `patch "${s.name}" did not apply (${s.reason}); the game build may have changed`, kind: 'patch' });
    }
    for (const e of patches.legacyErrors()) {
      out.push({ id: e.owner, title: records.get(e.owner)?.manifest.title || e.owner, message: `asset patch failed: ${e.message}`, kind: 'patch' });
    }
    return out;
  }

  function status() {
    return { version: VERSION, game: { build: game.build, version: game.version }, problems: allProblems(), patches: patches.statusList(), mods: modList(), hooks: hooks.names().map(hooks.status) };
  }

  ipc.original.handle(CH.status, () => status());
  // Page scripts read their own mod's files through this; paths cannot leave the mod folder.
  ipc.original.handle(CH.readFile, (_e: unknown, id: string, rel: string) => {
    const rec = records.get(String(id));
    if (!rec || rec.status === 'failed') throw new Error(`unknown mod: ${String(id)}`);
    const file = path.resolve(rec.manifest.dir, String(rel));
    const inside = path.relative(rec.manifest.dir, file);
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw new Error(`${String(rel)} is outside the mod folder`);
    return fs.readFileSync(file, 'utf8');
  });
  ipc.original.handle(CH.configList, () => config.list(loaded.map(r => r.id)).map(e => ({ ...e, version: records.get(e.id)?.manifest.version })));
  ipc.original.handle(CH.configDefine, (_e: unknown, id: string, raw: unknown) => config.define(String(id), raw));
  ipc.original.handle(CH.configSet, (_e: unknown, id: string, key: string, value: unknown) => config.set(String(id), String(key), value));
  ipc.original.handle(CH.configReset, (_e: unknown, id: string) => config.reset(String(id)));
  ipc.original.handle(CH.configAction, (_e: unknown, id: string, key: string) => config.action(String(id), String(key)));

  ipc.original.on(CH.payload, (event: { returnValue: unknown }) => {
    const live = loaded.filter(r => r.status !== 'failed');
    const liveIds = new Set(live.map(r => r.id));
    event.returnValue = {
      version: VERSION,
      game: { build: game.build, version: game.version },
      scripts: rendererScripts.filter(s => liveIds.has(s.id)).map(s => {
        const m = records.get(s.id)!.manifest;
        return { ...s, version: m.version, info: m.info };
      }),
      config: config.snapshot(live.map(r => r.id)),
      mods: modList(),
      problems: allProblems(),
      unavailableHooks: patches.statusList().filter(s => s.status === 'failed' || s.status === 'disabled')
        .flatMap(s => s.provides.map(name => ({ name, reason: `patch group "${s.name}" ${s.status}: ${s.reason}` }))),
      requires: Object.fromEntries(live.map(r => [r.id, r.manifest.requires.filter(q => !q.optional).map(q => q.id)])),
    };
  });
  ipc.original.on(CH.log, (_event: unknown, id: unknown, text: unknown, level: unknown) => {
    log.at(level === 'warn' || level === 'error' ? level : 'info', `${String(id)}:renderer`, String(text));
  });

  let preloadRegistered = false;
  function registerPreload(ses: any) {
    if (preloadRegistered || !ses) return;
    try {
      if (typeof ses.registerPreloadScript === 'function') ses.registerPreloadScript({ type: 'frame', id: PRELOAD_ID, filePath: __filename });
      else ses.setPreloads([...ses.getPreloads(), __filename]);
      preloadRegistered = true;
      log('loader', 'renderer preload registered');
    } catch (e) { log.at('error', 'loader', 'preload registration failed:', e); }
  }

  // The game creates its window in app.whenReady().then(...); a plain 'ready' listener
  // added now fires synchronously before that promise callback, so the preload and the
  // protocol handler are in place before the first page load.
  const onReady = () => {
    isReady = true;
    registerPreload(electron.session.defaultSession);
    try { patches.markReady(); } catch (e) { log.at('error', 'loader', 'file protocol install failed:', e); }
    log('loader', `game build ${game.build || 'unknown'}${game.version ? ` (version ${game.version})` : ''}`);
    for (const [id, fn] of readyCallbacks.splice(0)) callSafe(id, 'ready handler', fn);
  };
  if (app.isReady()) onReady();
  else app.once('ready', onReady);
  app.on('will-quit', () => {
    for (const [id, fn] of quitCallbacks.splice(0)) callSafe(id, 'quit handler', fn);
  });

  const loader = { version: VERSION, injector, userData, modsDir, appRoot, game, settled, status, log: legacyLoader.log };
  Object.defineProperty(ipcMain, MARK, { value: loader });
  return loader;
}
