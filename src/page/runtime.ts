import { callDirect, type CallMod } from '../shared/call.ts';
import { createHookRegistry, type HookType } from '../shared/hooks.ts';
import { errorMessage, formatArgs, isThenable } from '../shared/format.ts';
import type { PageApi } from '../../types/index';
import { installConfigUi, type ConfigState, type UiHandle } from './ui.js';

interface Script { id: string; label: string; code: string; api: 'v1' | 'legacy'; version?: string; info?: Record<string, unknown> }
interface ModEntry { id: string; title: string; version?: string; status: string; loaded: boolean; error?: string }
interface Problem { id: string; title: string; message: string; kind?: string }
interface Payload {
  version: string;
  game?: { build: string | null; version: string | null };
  scripts: Script[];
  config: Record<string, { schema: any; stored: Record<string, unknown> }>;
  mods: ModEntry[];
  problems: Problem[];
  unavailableHooks?: { name: string; reason: string }[];
  requires: Record<string, string[]>;
}

/** Runs in the page's main world before the game bundle. Built as a separate bundle, shipped as source text. */
export function start(payload: Payload, bridgeKey: string) {
  const w = window as any;
  const bridge = w[bridgeKey];
  if (!bridge || w.AnywhereModLoader) return;
  const problems: Problem[] = [...(payload.problems || [])];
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
        self.ready = bridge.config.define(id, clean).then((n: any) => { if (n) st.schema = n; return n; });
        return self;
      },
      ready: Promise.resolve(st.schema),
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
  const legacyApis: Record<string, unknown> = {};
  const titleOf = (id: string) => (payload.mods || []).find(m => m.id === id)?.title || id;
  for (const s of payload.scripts) pending.set(s.id, (pending.get(s.id) || 0) + 1);
  for (const id of pending.keys()) {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej; });
    promise.catch(() => {});
    readyById.set(id, { promise, resolve, reject });
  }

  const modsApi = Object.freeze({
    get: (id: string) => (failed.has(id) ? null : exportsById.has(id) ? exportsById.get(id) : null),
    ready: (id: string) => readyById.get(id)?.promise ?? Promise.reject(new Error(`mod ${id} has no page script`)),
    has: (id: string) => readyById.has(id) && !failed.has(id),
    list: () => (payload.mods || []).map(m => ({ ...m, loaded: m.loaded && !failed.has(m.id) })),
  });

  let ui: UiHandle | null = null;
  const pageHooks = Object.freeze({
    action: (name: string, ...args: unknown[]) => hooks.call('action', name, args),
    filter: (name: string, ...args: unknown[]) => hooks.call('filter', name, args),
    first: (name: string, ...args: unknown[]) => hooks.call('first', name, args),
    collect: (name: string, ...args: unknown[]) => hooks.call('collect', name, args),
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
    /** @deprecated 0.x; use api.experimental.ui. */
    get ui() { return ui?.helpers; },
    /** @deprecated 0.x. */
    get problems() { return problems; },
    /** @deprecated 0.x. */
    mods: legacyApis,
  });
  Object.defineProperty(w, 'AnywhereModLoader', { value: pageGlobal, writable: false, configurable: false, enumerable: false });

  try {
    ui = installConfigUi({ bridge, version: payload.version, problems: () => problems, state, effective, onChanged: fn => changeHooks.push(fn) });
  } catch (e) {
    console.error('[modloader] options UI failed', e);
    bridge.log('loader', `options UI failed: ${(e as Error)?.stack || e}`, 'error');
  }

  const fail = (id: string, message: string, error?: unknown) => {
    if (failed.has(id)) return;
    failed.add(id);
    hooks.removeOwner(id, `${id} failed in the page`);
    problems.push({ id, title: titleOf(id), message, kind: 'load' });
    bridge.log(id, error ? `${message}: ${(error as Error)?.stack || error}` : message, 'error');
    readyById.get(id)?.reject(new Error(`${id} failed in the page: ${message}`));
  };
  const done = (id: string) => {
    const left = (pending.get(id) || 1) - 1;
    pending.set(id, left);
    if (left === 0 && !failed.has(id)) readyById.get(id)?.resolve(exportsById.get(id));
  };

  const makeLog = (id: string) => {
    const fn: any = (...a: unknown[]) => bridge.log(id, formatArgs(a));
    fn.warn = (...a: unknown[]) => bridge.log(id, formatArgs(a), 'warn');
    fn.error = (...a: unknown[]) => bridge.log(id, formatArgs(a), 'error');
    return Object.freeze(fn);
  };

  // A mod's ES modules are imported from their source text, as Chromium can import a blob URL
  // but not a file outside the game folder. The test kit replaces this, since jsdom cannot import.
  const importSource: (src: string) => Promise<unknown> = w.__anywhereTestkitImport ?? (async (src: string) => {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    try { return await import(/* @vite-ignore */ url); } finally { URL.revokeObjectURL(url); }
  });
  const filesApi = (id: string) => Object.freeze({
    read: (rel: string): Promise<string> => bridge.readFile(id, rel),
    import: async (rel: string): Promise<any> => importSource(`${await bridge.readFile(id, rel)}\n//# sourceURL=anywhere-mods/${id}/${rel}`),
  });

  const apis = new Map<string, any>();
  const apiFor = (s: Script) => {
    let api = apis.get(s.id);
    if (api) return api;
    const id = s.id;
    const invokeMod = (modId: string, name: string, ...args: unknown[]) => bridge.invoke(`mod:${modId}:${name}`, ...args);
    if (s.api === 'legacy') {
      api = {
        id,
        loader: pageGlobal,
        log: (...a: unknown[]) => bridge.log(id, formatArgs(a)),
        invoke: (name: string, ...args: unknown[]) => invokeMod(id, name, ...args),
        send: (name: string, ...args: unknown[]) => bridge.send(`mod:${id}:${name}`, ...args),
        invokeMod,
        config: configApi(id),
        mods: { get: modsApi.get, list: modsApi.list },
        exports: {},
      };
      legacyApis[id] = legacyApis[id] || api;
    } else {
      const v1Api: PageApi = Object.freeze({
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
          invoke: (name: string, ...args: unknown[]) => invokeMod(id, name, ...args),
          send: (name: string, ...args: unknown[]) => bridge.send(`mod:${id}:${name}`, ...args),
          invokeMod,
        }),
        mods: modsApi,
        exports: {},
        experimental: Object.freeze({ get ui() { return ui?.helpers; } }),
      });
      api = v1Api;
    }
    apis.set(id, api);
    exportsById.set(id, api.exports);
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
    let returned: unknown;
    try {
      const run = new Function('api', `${s.code}\n//# sourceURL=anywhere-mods/${s.id}/${s.label}`);
      returned = callMod(s.id, `script:${s.label}`, () => run(api));
    } catch (e) {
      console.error(`[modloader] ${s.id}/${s.label} failed`, e);
      fail(s.id, `${s.label} failed: ${errorMessage(e)}`, e);
      continue;
    }
    if (isThenable(returned)) {
      Promise.resolve(returned).then(
        v => {
          if (v && typeof v === 'object') exportsById.set(s.id, v);
          done(s.id);
        },
        e => fail(s.id, `${s.label} failed: ${errorMessage(e)}`, e),
      );
    } else {
      if (returned && typeof returned === 'object') exportsById.set(s.id, returned);
      else if (s.api === 'legacy') exportsById.set(s.id, api.exports);
      done(s.id);
    }
  }
}
