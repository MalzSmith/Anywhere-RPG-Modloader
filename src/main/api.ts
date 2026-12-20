import path from 'node:path';
import { MOD_CHANNEL_PREFIX } from '../constants.ts';
import type { HookRegistry } from '../shared/hooks.ts';
import { VERSION } from '../version.ts';
import type { GameInfo } from './compat.ts';
import type { ConfigStore } from './config.ts';
import type { IpcPatch, Middleware } from './ipc.ts';
import { modLogger, type Logger } from './log.ts';
import type { ModRecord } from './index.ts';
import { hookExpr, type FileTest, type GroupSpec } from './patch-engine.ts';
import type { PatchRegistry } from './patches.ts';
import type { MainApi, Mods } from '../../types/index';

export interface LoaderContext {
  electron: any;
  log: Logger;
  userData: string;
  modsDir: string;
  appRoot: string;
  game: GameInfo;
  hooks: HookRegistry;
  ipc: IpcPatch;
  patches: PatchRegistry;
  config: ConfigStore;
  mods: Mods;
  legacyLoader: Record<string, unknown>;
  injectRenderer(id: string, code: string, label: string, api: 'v1' | 'legacy'): void;
  on(owner: string, event: string, fn: () => unknown): void;
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? {}));

function ownChannel(owner: string, name: unknown): string {
  if (typeof name !== 'string' || !name) throw new TypeError('ipc: channel name must be a non-empty string');
  return `${MOD_CHANNEL_PREFIX}${owner}:${name}`;
}

/** The 1.x API. Everything reachable from here is covered by semver; see types/index.d.ts. */
export function makeApi(ctx: LoaderContext, rec: ModRecord): MainApi {
  const owner = rec.id;
  const m = rec.manifest;
  const game = Object.freeze({
    get root() { return ctx.game.root; },
    get build() { return ctx.game.build; },
    get version() { return ctx.game.version; },
  });
  return Object.freeze({
    id: owner,
    version: m.version,
    dir: m.dir,
    info: deepFreeze(clone(m.info)),
    loaderVersion: VERSION,
    game,
    paths: Object.freeze({ userData: ctx.userData, mods: ctx.modsDir, data: path.join(ctx.userData, 'mod-data', owner) }),
    log: modLogger(ctx.log, owner),
    config: ctx.config.apiFor(owner),
    hooks: ctx.hooks.forOwner(owner),
    patch: Object.freeze({
      group: (name: string, spec: GroupSpec) => ctx.patches.group(owner, name, spec),
      hookExpr,
      status: (name?: string) => ctx.patches.statusList().filter(s => s.owner === owner && (name === undefined || s.name === name)),
    }),
    ipc: Object.freeze({
      handle(name: string, fn: (event: unknown, ...args: any[]) => unknown) {
        const ch = ownChannel(owner, name);
        ctx.ipc.original.handle(ch, fn);
        return () => ctx.ipc.original.removeHandler(ch);
      },
      on(name: string, fn: (event: unknown, ...args: any[]) => void) {
        const ch = ownChannel(owner, name);
        ctx.ipc.original.on(ch, fn);
        return () => { ctx.ipc.original.removeListener(ch, fn); };
      },
      wrapHandle: (channel: string, mw: Middleware, options?: object) => ctx.ipc.wrap('handle', owner, channel, mw, options),
      wrapOn: (channel: string, mw: Middleware, options?: object) => ctx.ipc.wrap('on', owner, channel, mw, options),
    }),
    renderer: Object.freeze({
      inject(code: string, label = 'injected') {
        if (typeof code !== 'string') throw new TypeError('renderer.inject needs the script source as a string');
        ctx.injectRenderer(owner, code, String(label), 'v1');
      },
    }),
    mods: ctx.mods,
    on: (event: 'ready' | 'quit', fn: () => unknown) => ctx.on(owner, event, fn),
    exports: {} as Record<string, unknown>,
    unsafe: Object.freeze({ electron: ctx.electron }),
    experimental: Object.freeze({}),
  });
}

/**
 * The 0.x API, unchanged in shape, for mods whose mod-info.json has no "loader" field.
 * Deprecated: kept working through 1.x and removed in 2.0.
 */
export function makeLegacyApi(ctx: LoaderContext, rec: ModRecord) {
  const owner = rec.id;
  const m = rec.manifest;
  return {
    id: owner,
    dir: m.dir,
    info: m.info,
    modsDir: ctx.modsDir,
    userData: ctx.userData,
    appRoot: ctx.appRoot,
    electron: ctx.electron,
    loader: ctx.legacyLoader,
    log: (...a: unknown[]) => ctx.log(owner, ...a),
    ipc: {
      wrapHandle(channel: string, mw: Middleware) { ctx.ipc.wrap('handle', owner, channel, mw); },
      wrapOn(channel: string, mw: Middleware) { ctx.ipc.wrap('on', owner, channel, mw); },
      handle(name: string, fn: (event: unknown, ...args: any[]) => unknown) { ctx.ipc.original.handle(ownChannel(owner, name), fn); },
      on(name: string, fn: (event: unknown, ...args: any[]) => void) { ctx.ipc.original.on(ownChannel(owner, name), fn); },
    },
    renderer: {
      inject(code: string, label = 'injected') { ctx.injectRenderer(owner, String(code), String(label), 'legacy'); },
    },
    assets: {
      patch(test: FileTest, transform: (text: string, file: string) => unknown) { ctx.patches.legacy(owner, test, transform); },
    },
    onReady(fn: () => unknown) { ctx.on(owner, 'ready', fn); },
    config: ctx.config.apiFor(owner),
    mods: { get: ctx.mods.get, list: ctx.mods.list },
    exports: {} as Record<string, unknown>,
  };
}
