import fs from 'node:fs';
import path from 'node:path';
import { CH } from '../constants.ts';
import type { CallMod } from '../shared/call.ts';
import { isThenable } from '../shared/format.ts';
import { VALUE_TYPES, coerceOption, normalizeSchema, sameValue, type Schema } from './schema.ts';
import type { Logger } from './log.ts';

type Listener = (key: string | null, value: unknown, all: Record<string, unknown>) => void;
interface State { schema: Schema | null; stored: Record<string, unknown>; listeners: Listener[]; actions: Map<string, () => unknown> }

export interface ConfigApi {
  define(schema: unknown): ConfigApi;
  get(key: string): unknown;
  getAll(): Record<string, unknown>;
  set(key: string, value: unknown): unknown;
  reset(): void;
  onChange(fn: Listener): () => void;
}

/**
 * The main process owns every value, so main.js and renderer.js of a mod always agree.
 * Stored outside the mods folder because the game loads every .json file in there.
 */
export function createConfigStore(opts: {
  userData: string;
  log: Logger;
  electron: any;
  isKnown: (id: string) => boolean;
  titleOf: (id: string) => string;
  callMod: CallMod;
}) {
  const { log, electron, callMod } = opts;
  const dir = path.join(opts.userData, 'mod-config');
  const states = new Map<string, State>();

  // Ids arrive from the page too; only ids of mods that actually loaded may name a file.
  function checkId(id: unknown): string {
    if (typeof id !== 'string' || !opts.isKnown(id) || id !== path.basename(id) || id === '.' || id === '..') {
      throw new Error(`unknown mod: ${String(id)}`);
    }
    return id;
  }

  function stateOf(id: string): State {
    let s = states.get(id);
    if (!s) {
      let stored: unknown = null;
      try { stored = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')); } catch {}
      s = { schema: null, stored: stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, unknown> : {}, listeners: [], actions: new Map() };
      states.set(id, s);
    }
    return s;
  }

  function effective(s: State): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (s.schema) for (const o of s.schema.options) if (VALUE_TYPES.has(o.type) && o.key) out[o.key] = o.default;
    return Object.assign(out, s.stored);
  }

  function persist(id: string, s: State) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(s.stored, null, 2));
    } catch (e) { log.at('error', id, 'config save failed:', e); }
  }

  function emit(id: string, s: State, key: string | null) {
    const values = effective(s);
    for (const fn of s.listeners) {
      try {
        const r = callMod(id, 'config:onChange', () => fn(key, key == null ? undefined : values[key], values)) as unknown;
        if (isThenable(r)) Promise.resolve(r).catch(e => log.at('error', id, 'config listener failed:', e));
      } catch (e) { log.at('error', id, 'config listener failed:', e); }
    }
    for (const wc of electron.webContents.getAllWebContents()) {
      try { wc.send(CH.configChanged, id, key, s.stored); } catch {}
    }
  }

  function define(id: string, raw: unknown): Schema | null {
    checkId(id);
    const s = stateOf(id);
    s.schema = normalizeSchema(raw, opts.titleOf(id));
    s.actions = new Map();
    const list = raw && (Array.isArray(raw) ? raw : (raw as { options?: unknown }).options);
    if (Array.isArray(list)) for (const o of list) if (o && o.type === 'action' && typeof o.run === 'function') s.actions.set(o.key, o.run);
    return s.schema;
  }

  function set(id: string, key: string, value: unknown): unknown {
    checkId(id);
    const s = stateOf(id);
    const opt = s.schema && s.schema.options.find(o => o.key === key && VALUE_TYPES.has(o.type));
    const v = opt ? coerceOption(opt, value) : value;
    if (opt && sameValue(v, opt.default)) delete s.stored[key];
    else s.stored[key] = v;
    persist(id, s);
    emit(id, s, key);
    return v;
  }

  function reset(id: string) {
    checkId(id);
    const s = stateOf(id);
    s.stored = {};
    persist(id, s);
    emit(id, s, null);
  }

  async function action(id: string, key: string) {
    checkId(id);
    const fn = stateOf(id).actions.get(key);
    if (!fn) return { missing: true };
    try {
      const result = await callMod(id, `config:action:${key}`, fn);
      return { ok: true, message: typeof result === 'string' ? result : undefined };
    } catch (err) {
      log.at('error', id, `config action ${key} failed:`, err);
      return { ok: false, message: String((err && (err as Error).message) || err) };
    }
  }

  function apiFor(id: string): ConfigApi {
    const s = stateOf(id);
    const self: ConfigApi = {
      define(schema) { define(id, schema); return self; },
      get: key => effective(s)[key],
      getAll: () => effective(s),
      set: (key, value) => set(id, key, value),
      reset: () => reset(id),
      onChange(fn) {
        if (typeof fn !== 'function') throw new TypeError('config.onChange needs a function');
        s.listeners.push(fn);
        return () => { s.listeners = s.listeners.filter(f => f !== fn); };
      },
    };
    return Object.freeze(self);
  }

  /** Mods with a schema, in the given order, for the options window. */
  function list(order: string[]) {
    return [...new Set([...order, ...states.keys()])].filter(id => states.get(id)?.schema).map(id => {
      const s = states.get(id)!;
      return { id, title: s.schema!.title, description: s.schema!.description, schema: s.schema, stored: s.stored };
    });
  }

  function snapshot(ids: string[]) {
    return Object.fromEntries(ids.map(id => {
      const s = stateOf(id);
      return [id, { schema: s.schema, stored: s.stored }];
    }));
  }

  function removeOwner(id: string) {
    const s = states.get(id);
    if (s) s.listeners = [];
  }

  return { define, set, reset, action, apiFor, list, snapshot, removeOwner };
}

export type ConfigStore = ReturnType<typeof createConfigStore>;
