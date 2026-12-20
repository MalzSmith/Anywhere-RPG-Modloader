import type { CallMod } from '../shared/call.ts';
import { runAround } from '../shared/chain.ts';
import { orderEntries, toOwnerList, type Orderable } from '../shared/order.ts';
import type { HandlerOptions } from '../shared/hooks.ts';
import type { Logger } from './log.ts';

export type Middleware = (event: unknown, args: unknown[], next: (args?: unknown[]) => unknown) => unknown;
type Kind = 'handle' | 'on';
interface Entry extends Orderable { fn: Middleware }
type Fn = (...args: any[]) => any;

/**
 * ipcMain is patched before the game registers anything, so every handler and listener
 * the game installs runs through a middleware chain that mods can extend at any time.
 */
export function patchIpcMain(ipcMain: any, log: Logger, callMod: CallMod) {
  const wraps: Record<Kind, Map<string, Entry[]>> = { handle: new Map(), on: new Map() };
  const sorted: Record<Kind, Map<string, Entry[]>> = { handle: new Map(), on: new Map() };
  let seq = 0;

  const original = {
    handle: ipcMain.handle.bind(ipcMain) as (channel: string, fn: Fn) => void,
    handleOnce: typeof ipcMain.handleOnce === 'function' ? (ipcMain.handleOnce.bind(ipcMain) as (channel: string, fn: Fn) => void) : null,
    on: ipcMain.on.bind(ipcMain) as (channel: string, fn: Fn) => unknown,
    removeListener: ipcMain.removeListener.bind(ipcMain) as (channel: string, fn: Fn) => unknown,
    removeHandler: ipcMain.removeHandler.bind(ipcMain) as (channel: string) => void,
  };

  const chainOf = (kind: Kind, channel: string) => {
    let s = sorted[kind].get(channel);
    if (!s) {
      s = orderEntries(wraps[kind].get(channel) || []);
      sorted[kind].set(channel, s);
    }
    return s;
  };

  const run = (kind: Kind, channel: string, event: unknown, args: unknown[], final: Fn) => {
    const list = chainOf(kind, channel);
    if (!list.length) return final(event, ...args);
    return runAround(
      list,
      (e, next, a) => callMod(e.owner, `ipc:${channel}`, () => e.fn(event, a, (na = a) => next(Array.isArray(na) ? na : [na]))),
      a => final(event, ...a),
      args,
      (e, err) => log.at('error', e.owner, `ipc middleware for "${channel}" failed:`, err),
    );
  };

  ipcMain.handle = (channel: string, fn: Fn) => original.handle(channel, (event: unknown, ...args: unknown[]) => run('handle', channel, event, args, fn));
  if (original.handleOnce) {
    ipcMain.handleOnce = (channel: string, fn: Fn) => original.handleOnce!(channel, (event: unknown, ...args: unknown[]) => run('handle', channel, event, args, fn));
  }

  // once() is left alone: EventEmitter implements it through this.on, which is wrapped here.
  const listenerMap = new WeakMap<Fn, Map<string, Fn>>();
  ipcMain.on = ipcMain.addListener = function (channel: string, fn: Fn) {
    const wrapped = (event: unknown, ...args: unknown[]) => run('on', channel, event, args, fn);
    if (!listenerMap.has(fn)) listenerMap.set(fn, new Map());
    listenerMap.get(fn)!.set(channel, wrapped);
    original.on(channel, wrapped);
    return ipcMain;
  };
  ipcMain.removeListener = ipcMain.off = function (channel: string, fn: Fn) {
    original.removeListener(channel, listenerMap.get(fn)?.get(channel) || fn);
    return ipcMain;
  };

  function wrap(kind: Kind, owner: string, channel: string, fn: Middleware, options: HandlerOptions = {}): () => void {
    if (typeof channel !== 'string' || !channel) throw new TypeError('ipc: channel must be a non-empty string');
    if (typeof fn !== 'function') throw new TypeError(`ipc: middleware for "${channel}" must be a function`);
    const priority = typeof options.priority === 'number' && Number.isFinite(options.priority) ? options.priority : 0;
    const entry: Entry = { owner, fn, priority, before: toOwnerList(options.before), after: toOwnerList(options.after), seq: seq++ };
    wraps[kind].set(channel, [...(wraps[kind].get(channel) || []), entry]);
    sorted[kind].delete(channel);
    return () => {
      wraps[kind].set(channel, (wraps[kind].get(channel) || []).filter(e => e !== entry));
      sorted[kind].delete(channel);
    };
  }

  function removeOwner(owner: string) {
    for (const kind of ['handle', 'on'] as const) {
      for (const [channel, list] of wraps[kind]) {
        if (!list.some(e => e.owner === owner)) continue;
        wraps[kind].set(channel, list.filter(e => e.owner !== owner));
        sorted[kind].delete(channel);
      }
    }
  }

  return { original, wrap, removeOwner };
}

export type IpcPatch = ReturnType<typeof patchIpcMain>;
