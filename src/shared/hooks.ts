import { callDirect, type CallMod } from './call.ts';
import { runAround } from './chain.ts';
import { isThenable } from './format.ts';
import { orderEntries, toOwnerList, type Orderable } from './order.ts';

export type HookType = 'action' | 'filter' | 'first' | 'collect' | 'around';
export const HOOK_TYPES: readonly HookType[] = ['action', 'filter', 'first', 'collect', 'around'];

type AnyFn = (...args: any[]) => any;

export interface HandlerOptions { priority?: number; before?: string | string[]; after?: string | string[] }

export interface HookStatus {
  name: string;
  defined: boolean;
  owner?: string;
  type?: HookType;
  description?: string;
  handlers: string[];
  available: boolean;
  reason?: string;
}

export type HookLog = (owner: string, message: string, error?: unknown) => void;

interface Def { name: string; owner: string; type: HookType; description?: string }
interface Entry extends Orderable { fn: AnyFn }

const NAME_RE = /^[A-Za-z0-9_$][\w$.:/-]{0,199}$/;

export function validateHookName(name: unknown): string {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new TypeError(`invalid hook name: ${String(name)}`);
  return name;
}

/**
 * How each hook type folds handler results: `step` gets the running value and one
 * handler's result and says whether to stop. Shared by the sync and async runners.
 */
const FOLDS: Record<Exclude<HookType, 'around'>, {
  init: (args: unknown[]) => unknown;
  args: (acc: unknown, args: unknown[]) => unknown[];
  step: (acc: unknown, result: unknown) => { acc: unknown; stop?: boolean };
}> = {
  action: { init: () => undefined, args: (_, a) => a, step: acc => ({ acc }) },
  filter: { init: a => a[0], args: (acc, a) => [acc, ...a.slice(1)], step: (acc, r) => ({ acc: r === undefined ? acc : r }) },
  first: { init: () => undefined, args: (_, a) => a, step: (acc, r) => (r == null ? { acc } : { acc: r, stop: true }) },
  collect: {
    init: () => [],
    args: (_, a) => a,
    step: (acc, r) => ({ acc: r === undefined ? acc : (acc as unknown[]).concat(Array.isArray(r) ? r : [r]) }),
  },
};

/**
 * Named hooks. State: definitions, handlers and availability, all mutated only through
 * the functions returned here. A handler that throws is reported and skipped; the value
 * it was given carries on.
 */
export function createHookRegistry(log: HookLog, callMod: CallMod = callDirect) {
  const defs = new Map<string, Def>();
  const entries = new Map<string, Entry[]>();
  const unavailable = new Map<string, string>();
  let seq = 0;

  const handlersOf = (name: string) => orderEntries(entries.get(name) || []);

  function define(owner: string, name: string, options: { type: HookType; description?: string }): Def {
    validateHookName(name);
    if (!options || !HOOK_TYPES.includes(options.type)) throw new TypeError(`hook "${name}": type must be one of ${HOOK_TYPES.join(', ')}`);
    const existing = defs.get(name);
    if (existing) throw new Error(`hook "${name}" is already defined by ${existing.owner}`);
    const def = { name, owner, type: options.type, description: typeof options.description === 'string' ? options.description : undefined };
    defs.set(name, def);
    return def;
  }

  function on(owner: string, name: string, fn: AnyFn, options: HandlerOptions = {}): () => void {
    validateHookName(name);
    if (typeof fn !== 'function') throw new TypeError(`hook "${name}": handler must be a function`);
    const priority = Number.isFinite(options.priority) ? options.priority! : 0;
    const entry: Entry = { owner, fn, priority, before: toOwnerList(options.before), after: toOwnerList(options.after), seq: seq++ };
    entries.set(name, [...(entries.get(name) || []), entry]);
    return () => entries.set(name, (entries.get(name) || []).filter(e => e !== entry));
  }

  function removeOwner(owner: string, reason: string) {
    for (const [name, list] of entries) entries.set(name, list.filter(e => e.owner !== owner));
    for (const def of defs.values()) if (def.owner === owner) unavailable.set(def.name, reason);
  }

  function setAvailable(name: string, available: boolean, reason?: string) {
    if (available) unavailable.delete(name);
    else unavailable.set(name, reason || 'unavailable');
  }

  function status(name: string): HookStatus {
    const def = defs.get(name);
    return {
      name,
      defined: !!def,
      owner: def?.owner,
      type: def?.type,
      description: def?.description,
      handlers: handlersOf(name).map(e => e.owner),
      available: !!def && !unavailable.has(name),
      reason: def ? unavailable.get(name) : 'not defined (is the mod that provides it installed and enabled?)',
    };
  }

  const names = () => [...new Set([...defs.keys(), ...entries.keys()])].sort();

  function around(name: string, args: unknown[]) {
    const final = args[0];
    if (typeof final !== 'function') throw new TypeError(`hook ${name}: an around hook needs the original function as its first argument`);
    return runAround(
      handlersOf(name),
      (e, next, a) => callMod(e.owner, `hook:${name}`, () => e.fn((...na: unknown[]) => next(na.length ? na : a), ...a)),
      a => final(...a),
      args.slice(1),
      (e, err) => log(e.owner, `hook ${name}: handler failed`, err),
    );
  }

  /** Runs synchronously, for call sites in game code that cannot wait. A handler's Promise is reported and ignored. */
  function call(type: HookType, name: string, args: unknown[]): unknown {
    if (type === 'around') return around(name, args);
    const fold = FOLDS[type];
    let acc = fold.init(args);
    for (const e of handlersOf(name)) {
      let r: unknown;
      try { r = callMod(e.owner, `hook:${name}`, () => e.fn(...fold.args(acc, args))); } catch (err) { log(e.owner, `hook ${name}: handler failed`, err); continue; }
      if (isThenable(r)) {
        Promise.resolve(r).catch(err => log(e.owner, `hook ${name}: handler failed`, err));
        if (type !== 'action') log(e.owner, `hook ${name}: handler returned a Promise, but this hook runs synchronously; result ignored`);
        continue;
      }
      const s = fold.step(acc, r);
      acc = s.acc;
      if (s.stop) break;
    }
    return acc;
  }

  /** Awaits each handler in turn. */
  async function callAsync(type: HookType, name: string, args: unknown[]): Promise<unknown> {
    if (type === 'around') return around(name, args);
    const fold = FOLDS[type];
    let acc = fold.init(args);
    for (const e of handlersOf(name)) {
      let r: unknown;
      try { r = await callMod(e.owner, `hook:${name}`, () => e.fn(...fold.args(acc, args))); } catch (err) { log(e.owner, `hook ${name}: handler failed`, err); continue; }
      const s = fold.step(acc, r);
      acc = s.acc;
      if (s.stop) break;
    }
    return acc;
  }

  /** The hooks API as one mod sees it: everything it registers is owned by that mod. */
  function forOwner(owner: string) {
    return Object.freeze({
      define(name: string, options: { type: HookType; description?: string }) {
        const def = define(owner, name, options);
        return Object.freeze({
          name: def.name,
          type: def.type,
          run: (...args: unknown[]) => call(def.type, def.name, args),
          runAsync: (...args: unknown[]) => callAsync(def.type, def.name, args),
          setAvailable: (available: boolean, reason?: string) => setAvailable(def.name, available, reason),
        });
      },
      on: (name: string, fn: AnyFn, options?: HandlerOptions) => on(owner, name, fn, options),
      status: (name: string) => status(validateHookName(name)),
      list: () => names().map(status),
    });
  }

  return { on, removeOwner, setAvailable, status, names, call, forOwner };
}

export type HookRegistry = ReturnType<typeof createHookRegistry>;
