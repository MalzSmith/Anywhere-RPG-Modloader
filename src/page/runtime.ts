import { callDirect, type CallMod } from '../shared/call.ts';
import { createHookRegistry, type HookType } from '../shared/hooks.ts';
import { errorMessage, formatArgs } from '../shared/format.ts';
import { revocable } from '../shared/revoke.ts';
import type { PageApi } from '../../types/index';
import { installConfigUi, type ConfigState, type UiHandle } from './ui.js';

interface Script { id: string; label: string; code: string; version?: string; info?: Record<string, unknown> }
interface ModEntry { id: string; title: string; version?: string; status: string; loaded: boolean; error?: string }
interface Payload {
  version: string;
  game?: { build: string | null; version: string | null };
  modFiles: string;
  scripts: Script[];
  config: Record<string, { schema: any; stored: Record<string, unknown> }>;
  mods: ModEntry[];
  unavailableHooks?: { name: string; reason: string }[];
  requires: Record<string, string[]>;
}

const STARTUP_PROBLEMS_DELAY = 3000;
const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<unknown>;

/** Runs in the page's main world before the game bundle. Built as a separate bundle, shipped as source text. */
export function start(payload: Payload, bridgeKey: string) {
  const w = window as any;
  const bridge = w[bridgeKey];
  if (!bridge || w.AnywhereModLoader) return;
  const callMod: CallMod = callDirect;

  const hooks = createHookRegistry((owner, message, error) => {
    console.error(`[modloader] ${owner}: ${message}`, error);
    bridge.log(owner, error === undefined ? message : `${message} ${formatArgs([error])}`, 'error');
  }, callMod);

  for (const u of payload.unavailableHooks || []) hooks.setAvailable(u.name, false, u.reason);
  bridge.onHookAvailability((name: string, available: boolean, reason?: string) => hooks.setAvailable(name, available, reason));

  const states: Record<string, ConfigState> = {};
  const state = (id: string) => states[id] || (states[id] = { schema: null, stored: {}, listeners: [], actions: new Map() });
  for (const [id, c] of Object.entries(payload.config || {})) Object.assign(state(id), { schema: c.schema, stored: c.stored || {} });
  const effective = (st: ConfigState) => {
    const out: Record<string, unknown> = {};
    if (st.schema) for (const o of st.schema.options) if (o.key && 'default' in o) out[o.key] = o.default;
    return Object.assign(out, st.stored);
  };
  const changeHooks: ((id: string, key: string | null) => void)[] = [];
  bridge.config.onChanged((id: string, key: string | null, stored: Record<string, unknown>) => {
    const st = state(id);
    st.stored = stored || {};
    const values = effective(st);
    for (const fn of st.listeners) {
      try { callMod(id, 'config:onChange', () => fn(key, key == null ? undefined : values[key], values)); } catch (e) { console.error(`[modloader] ${id} config listener failed`, e); }
    }
    for (const fn of changeHooks) { try { fn(id, key); } catch (e) { console.error(e); } }
  });

  const configApi = (id: string) => {
    const st = state(id);
    const self: any = {
      define(schema: any) {
        const list: any[] = Array.isArray(schema) ? schema : (schema && schema.options) || [];
        const strip = (o: any) => {
          const r: any = {};
          for (const k of Object.keys(o || {})) if (typeof o[k] !== 'function') r[k] = o[k];
          return r;
        };
        st.actions = new Map();
        for (const o of list) if (o && o.type === 'action' && typeof o.run === 'function') st.actions.set(o.key, o.run);
        const clean = Array.isArray(schema) ? list.map(strip) : { ...strip(schema), options: list.map(strip) };
        // Provisional so get() has defaults right away; the main process answers with the normalized schema.
        st.schema = { options: list.filter(o => o && o.key && 'default' in o).map(o => ({ key: o.key, default: o.default })) };
        bridge.config.define(id, clean).then((n: any) => { if (n) st.schema = n; }, (e: unknown) => bridge.log(id, `config.define failed: ${errorMessage(e)}`, 'error'));
        return self;
      },
      get: (key: string) => effective(st)[key],
      getAll: () => effective(st),
      set: (key: string, value: unknown) => bridge.config.set(id, key, value),
      reset: () => bridge.config.reset(id),
      onChange(fn: any) {
        if (typeof fn !== 'function') throw new TypeError('config.onChange needs a function');
        st.listeners.push(fn);
        return () => { st.listeners = st.listeners.filter(f => f !== fn); };
      },
    };
    return self;
  };

  const exportsById = new Map<string, unknown>();
  const failed = new Set<string>();
  const pending = new Map<string, number>();
  const readyById = new Map<string, { promise: Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void }>();
  for (const s of payload.scripts) pending.set(s.id, (pending.get(s.id) || 0) + 1);
  for (const id of pending.keys()) {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej; });
    promise.catch(() => {});
    readyById.set(id, { promise, resolve, reject });
  }

  const modsApi = Object.freeze({
    get: (id: string) => (failed.has(id) ? null : exportsById.get(id) ?? null),
    ready: (id: string) => readyById.get(id)?.promise ?? Promise.resolve(null),
    has: (id: string) => readyById.has(id) && !failed.has(id),
    list: () => (payload.mods || []).map(m => ({ ...m, loaded: m.loaded && !failed.has(m.id) })),
  });

  let ui: UiHandle | null = null;
  const pageHooks = Object.freeze({
    action: (name: string, ...args: unknown[]) => hooks.call('action', name, args),
    filter: (name: string, ...args: unknown[]) => hooks.call('filter', name, args),
    around: (name: string, ...args: unknown[]) => hooks.call('around', name, args),
    status: (name: string) => hooks.status(name),
  } satisfies Record<HookType | 'status', unknown>);

  // The one global patched game code may rely on; it can be neither replaced nor changed.
  const pageGlobal = Object.freeze({
    version: payload.version,
    game: Object.freeze({ ...(payload.game || { build: null, version: null }) }),
    hooks: pageHooks,
    openModOptions: (id?: string) => ui?.open(id),
    closeModOptions: () => ui?.close(),
  });
  Object.defineProperty(w, 'AnywhereModLoader', { value: pageGlobal, writable: false, configurable: false, enumerable: false });

  try {
    ui = installConfigUi({ bridge, version: payload.version, state, effective, onChanged: fn => changeHooks.push(fn) });
    // Patches apply while the page loads and mods may start late, so problems are only
    // complete a little after load.
    const later = () => setTimeout(() => ui?.showStartupProblems().catch(e => console.error('[modloader] problem popup failed', e)), w.__anywhereTestkitProblemsDelay ?? STARTUP_PROBLEMS_DELAY);
    if (document.readyState === 'complete') later();
    else window.addEventListener('load', later, { once: true });
  } catch (e) {
    console.error('[modloader] options UI failed', e);
    bridge.log('loader', `options UI failed: ${(e as Error)?.stack || e}`, 'error');
  }

  // fromMain: the main process already reported and logged it.
  const fail = (id: string, message: string, error?: unknown, fromMain = false) => {
    if (failed.has(id)) return;
    failed.add(id);
    hooks.removeOwner(id, `${id} failed`);
    Object.assign(state(id), { listeners: [], actions: new Map() });
    if (!fromMain) {
      bridge.problem(id, message);
      bridge.log(id, error ? `${message}: ${(error as Error)?.stack || error}` : message, 'error');
    }
    readyById.get(id)?.reject(new Error(`${id} failed in the page: ${message}`));
    // Scripts run before their dependencies finish, so a dependency failing later takes its dependents down too.
    for (const [dep, reqs] of Object.entries(payload.requires)) if (reqs.includes(id)) fail(dep, `needs: ${id} (failed to load)`);
  };
  bridge.onModFailed((id: string, message: string) => fail(id, message, undefined, true));

  const done = (id: string) => {
    const left = (pending.get(id) || 1) - 1;
    pending.set(id, left);
    if (left === 0 && !failed.has(id)) readyById.get(id)?.resolve(exportsById.get(id) ?? null);
  };

  const makeLog = (id: string) => {
    const fn: any = (...a: unknown[]) => bridge.log(id, formatArgs(a));
    fn.warn = (...a: unknown[]) => bridge.log(id, formatArgs(a), 'warn');
    fn.error = (...a: unknown[]) => bridge.log(id, formatArgs(a), 'error');
    return Object.freeze(fn);
  };

  // The test kit replaces this, since jsdom cannot import modules.
  const importUrl: (url: string) => Promise<unknown> = w.__anywhereTestkitImport ?? ((url: string) => import(/* @vite-ignore */ url));
  const fileUrl = (id: string, rel: string) => {
    const parts = String(rel).replace(/\\/g, '/').split('/').filter(p => p && p !== '.');
    if (!parts.length || parts.includes('..')) throw new Error(`${rel} is not a path inside the mod folder`);
    return payload.modFiles + [id, ...parts].map(encodeURIComponent).join('/');
  };
  const filesApi = (id: string) => Object.freeze({
    read: (rel: string): Promise<string> => bridge.readFile(id, rel),
    url: (rel: string): string => fileUrl(id, rel),
    import: (rel: string): Promise<any> => importUrl(fileUrl(id, rel)),
  });

  const apis = new Map<string, any>();
  const apiFor = (s: Script) => {
    let api = apis.get(s.id);
    if (api) return api;
    const id = s.id;
    const channel = (name: string) => {
      if (typeof name !== 'string' || !name) throw new TypeError('ipc: channel name must be a non-empty string');
      return `mod:${id}:${name}`;
    };
    api = Object.freeze({
      id,
      version: s.version,
      info: Object.freeze({ ...(s.info || {}) }),
      loaderVersion: payload.version,
      game: pageGlobal.game,
      log: makeLog(id),
      config: configApi(id),
      hooks: hooks.forOwner(id),
      files: filesApi(id),
      ipc: Object.freeze({
        invoke: (name: string, ...args: unknown[]) => bridge.invoke(channel(name), ...args),
        send: (name: string, ...args: unknown[]) => bridge.send(channel(name), ...args),
        on: (name: string, fn: (...args: any[]) => void) => {
          if (typeof fn !== 'function') throw new TypeError('ipc.on needs a function');
          return bridge.on(channel(name), (...args: unknown[]) => {
            if (failed.has(id)) return;
            try { callMod(id, `ipc:${name}`, () => fn(...args)); } catch (e) { bridge.log(id, `ipc listener "${name}" failed: ${errorMessage(e)}`, 'error'); }
          });
        },
      }),
      mods: modsApi,
      experimental: Object.freeze({ get ui() { return ui?.helpers; } }),
    } satisfies PageApi);
    api = revocable(api, () => { if (failed.has(id)) throw new Error(`${id} failed to load, so its api no longer works`); });
    apis.set(id, api);
    return api;
  };

  for (const s of payload.scripts) {
    if (failed.has(s.id)) continue;
    const brokenDep = (payload.requires[s.id] || []).find(d => failed.has(d));
    if (brokenDep) {
      fail(s.id, `needs: ${brokenDep} (failed to load)`);
      continue;
    }
    const api = apiFor(s);
    // An async body lets a script await at the top, and its result is the mod's exports.
    let run: (api: PageApi) => Promise<unknown>;
    try {
      run = new AsyncFunction('api', `${s.code}\n//# sourceURL=anywhere-mods/${s.id}/${s.label}`) as typeof run;
    } catch (e) {
      console.error(`[modloader] ${s.id}/${s.label} failed`, e);
      fail(s.id, `${s.label} failed: ${errorMessage(e)}`, e);
      continue;
    }
    callMod(s.id, `script:${s.label}`, () => run(api)).then(
      v => {
        if (v && typeof v === 'object') exportsById.set(s.id, v);
        done(s.id);
      },
      e => {
        console.error(`[modloader] ${s.id}/${s.label} failed`, e);
        fail(s.id, `${s.label} failed: ${errorMessage(e)}`, e);
      },
    );
  }
}
