// SPDX-License-Identifier: MIT
/**
 * Anywhere RPG mod loader: the public mod API.
 *
 * This file is the contract: within a version series, releases only fix or add to it (see
 * docs/versioning.md). Anything not declared here (and everything under `unsafe` and
 * `experimental`) is not covered.
 *
 * Use it from plain JavaScript with a JSDoc type:
 *   /** @param {import('anywhere-rpg-modloader').MainApi} api *\/
 */

// ---------------------------------------------------------------------------------------
// mod-info.json
// ---------------------------------------------------------------------------------------

/** A mod's mod-info.json. The game reads title and description; the loader reads the rest. */
export interface ModInfo {
  title?: string;
  description?: string;
  /** The mod's own version, e.g. "1.4.0". Other mods can require a range of it. */
  version?: string;
  /** The loader versions this mod works with, e.g. "^0.4". The mod is skipped, with a problem shown, on other versions. */
  loader?: string;
  /** Mods that must load first. A plain id, or an object with a version range; optional ones only affect order. */
  requires?: (string | { id: string; version?: string; optional?: boolean })[];
  /** Main-process entry file. Default: main.js, main.mjs or main.cjs. */
  main?: string;
  /** Page entry file. Default: renderer.js. */
  renderer?: string;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------------------
// Shared between the main process and the page
// ---------------------------------------------------------------------------------------

export interface Log {
  (...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

export interface GameInfo {
  /** The content hash of the game's bundle, which changes with every game build. null if not found. */
  readonly build: string | null;
  /** The version in the game's package.json. */
  readonly version: string | null;
}

/**
 * How a hook combines its handlers:
 * - action:  every handler is called; their results are returned as one array (a handler may return an item,
 *            a list of items, or nothing: undefined, null and false are left out).
 * - filter:  the first argument is passed through every handler; a handler returns the new value (undefined keeps it).
 * - around:  each handler gets (next, ...args) and decides whether and how to call the original.
 */
export type HookType = 'action' | 'filter' | 'around';

export interface HandlerOptions {
  /** Higher runs first (outermost for around/middleware). Default 0. */
  priority?: number;
  /** Run before the handlers of these mods. Wins over priority. */
  before?: string | string[];
  /** Run after the handlers of these mods. Wins over priority. */
  after?: string | string[];
}

export interface HookStatus {
  name: string;
  defined: boolean;
  owner?: string;
  type?: HookType;
  description?: string;
  /** Mod ids of the handlers, in the order they run. */
  handlers: string[];
  /** Defined, and its provider has not marked it unavailable (for example because its patch failed). */
  available: boolean;
  reason?: string;
}

export interface Hook {
  readonly name: string;
  readonly type: HookType;
  /** Runs the handlers synchronously. For an around hook pass the original function first. */
  run(...args: any[]): any;
  /** Awaits each handler in turn. */
  runAsync(...args: any[]): Promise<any>;
  setAvailable(available: boolean, reason?: string): void;
}

/**
 * Named hooks: one mod defines a hook and runs it, any number of mods add handlers. A
 * handler that throws is logged and skipped. Handlers may be added before the hook is
 * defined, or for a hook whose provider is not installed; they then simply never run.
 * Hooks are per process: a hook defined in the page is not visible in main, and vice versa.
 */
export interface Hooks {
  define(name: string, options: { type: HookType; description?: string }): Hook;
  on(name: string, handler: (...args: any[]) => any, options?: HandlerOptions): () => void;
  status(name: string): HookStatus;
  list(): HookStatus[];
}

export interface OptionBase { key?: string; label?: string; tooltip?: string; description?: string }
export type ConfigOption =
  | (OptionBase & { type: 'boolean'; key: string; default?: boolean; restart?: boolean })
  | (OptionBase & { type: 'number'; key: string; default?: number; min?: number; max?: number; step?: number; integer?: boolean; slider?: boolean; unit?: string; restart?: boolean })
  | (OptionBase & { type: 'string'; key: string; default?: string; placeholder?: string; multiline?: boolean; restart?: boolean })
  | (OptionBase & { type: 'select'; key: string; default?: string | number | boolean; choices: (string | number | boolean | { value: string | number | boolean; label?: string; tooltip?: string })[]; restart?: boolean })
  | (OptionBase & { type: 'color'; key: string; default?: string; restart?: boolean })
  | (OptionBase & { type: 'header' })
  | (OptionBase & { type: 'note' })
  | (OptionBase & { type: 'action'; key: string; confirm?: string; danger?: boolean; run: () => unknown });

export interface ConfigSchema { title?: string; description?: string; options: ConfigOption[] }

/** Per-mod settings, shown in the Mod options window. The main process owns the values; both halves of a mod see the same ones. */
export interface Config {
  define(schema: ConfigSchema | ConfigOption[]): Config;
  get(key: string): any;
  getAll(): Record<string, any>;
  /** In the main process returns the stored (coerced) value; in the page a Promise of it. */
  set(key: string, value: unknown): unknown;
  reset(): unknown;
  /** key is null after reset(). */
  onChange(fn: (key: string | null, value: unknown, all: Record<string, any>) => void): () => void;
}

export interface ModSummary { id: string; title: string; version?: string; status: string; loaded: boolean; error?: string }

export interface Mods {
  /** Another mod's exports once it has started; null if it is not loaded, has not started yet, failed, or exports nothing. */
  get(id: string): any;
  /** Resolves with a mod's exports once it has started, or with null if it is not loaded (absent, disabled, or without code in this process) or exports nothing; rejects if it failed. */
  ready(id: string): Promise<any>;
  /** True if the mod is loaded and has not failed, even before it has started, so register() can check for optional mods. */
  has(id: string): boolean;
  list(): ModSummary[];
}

// ---------------------------------------------------------------------------------------
// Main process
// ---------------------------------------------------------------------------------------

export type GroupStatus = 'pending' | 'applied' | 'failed' | 'disabled';

export interface PatchEdit {
  /** A literal string or a RegExp. */
  find: string | RegExp;
  /** Exactly one of replace, before, after. A string replace is literal for a string find and supports $1 for a RegExp find. */
  replace?: string | ((match: string, ...groups: any[]) => string);
  before?: string;
  after?: string;
  /** How many matches are expected: a number (default 1), '+' (at least one) or 'any'. */
  count?: number | '+' | 'any';
}

export interface PatchGroupSpec {
  /** Which game file, relative to the game's resources/app folder. Default: the main bundle (dist/assets/index-*.js). */
  file?: string | RegExp | ((file: string) => boolean);
  edits?: PatchEdit[];
  /** Runs after the edits, for changes edits cannot express. Must return the new text. */
  transform?: (text: string, file: string) => string;
  /** Hooks this group's edits call into; they are marked unavailable when the group fails. */
  provides?: string[];
}

export interface PatchGroup {
  readonly name: string;
  readonly status: GroupStatus;
  readonly reason: string | undefined;
  /** Called on every status change, and right away if the status is already final. */
  onChange(fn: (status: GroupStatus, reason?: string) => void): void;
}

export interface PatchStatus {
  owner: string;
  name: string;
  status: GroupStatus;
  reason?: string;
  /** Set when the group applies to the unmodified file but not after these groups of other mods: they change the same code. */
  conflicts?: { owner: string; name: string }[];
  files: string[];
  provides: string[];
}

/**
 * Patches to the game's own files, applied in memory as the game loads them. A group is
 * atomic: if any edit does not match exactly as expected, none of its edits are applied.
 * Register groups in register(); a group added later applies from the next page load.
 */
export interface Patch {
  group(name: string, spec: PatchGroupSpec): PatchGroup;
  /**
   * JavaScript source that calls a page hook from patched code, e.g.
   * replace: 'return ' + api.patch.hookExpr('filter', 'my.lines', '[]', 'item').
   * The arguments are expressions as source text. Without the loader's page runtime the
   * expression acts as if the hook had no handlers.
   */
  hookExpr(type: HookType, name: string, ...argExpressions: string[]): string;
  status(name?: string): PatchStatus[];
}

export type IpcMiddleware = (event: any, args: any[], next: (args?: any[]) => any) => any;

/** Messages between the two halves of a mod use the mod's own channels; the game's channels can only be wrapped. */
export interface MainIpc {
  /** Answers api.ipc.invoke(name) from the mod's page script. */
  handle(name: string, fn: (event: any, ...args: any[]) => any): () => void;
  /** Receives api.ipc.send(name) from the mod's page script. */
  on(name: string, fn: (event: any, ...args: any[]) => void): () => void;
  /** Sends to the mod's page script in every game page (api.ipc.on(name) there). */
  send(name: string, ...args: unknown[]): void;
  /**
   * Middleware around one of the game's channels (ipcMain.handle or ipcMain.on). Call
   * next(args) to continue, or return a reply without calling it. A middleware that throws
   * is logged and skipped; if it threw after next(), the game's result is kept and next is
   * never run twice. The highest priority is outermost: it sees what the page receives.
   */
  wrap(channel: string, middleware: IpcMiddleware, options?: HandlerOptions): () => void;
}

export interface MainApi {
  readonly id: string;
  readonly version: string | undefined;
  /** The mod's folder. */
  readonly dir: string;
  readonly info: Readonly<ModInfo>;
  readonly loaderVersion: string;
  readonly game: GameInfo & { readonly root: string };
  readonly paths: {
    readonly userData: string;
    readonly mods: string;
    /** A folder for this mod's own files (not created until the mod creates it). */
    readonly data: string;
  };
  readonly log: Log;
  readonly config: Config;
  readonly hooks: Hooks;
  readonly patch: Patch;
  readonly ipc: MainIpc;
  readonly renderer: {
    /** Adds a page script, run like renderer.js. Call it in register(). */
    inject(code: string, label?: string): void;
  };
  readonly mods: Mods;
  /** 'ready': Electron's app is ready (runs at once if it already is). 'quit': the app is quitting. */
  on(event: 'ready' | 'quit', fn: () => unknown): void;
  /** Raw Electron. Not covered by any compatibility promise. */
  readonly unsafe: { readonly electron: any };
  /** Features being tried out; may change in any minor version. */
  readonly experimental: Readonly<Record<string, never>>;
}

/**
 * What a main.js (or main.mjs) exports: `module.exports = { register, start }`,
 * `export default { register, start }`, named exports, or one function (treated as register).
 */
export interface MainMod {
  /** Runs synchronously, in dependency order, before the game creates its window: register patches, hooks and IPC here. */
  register?(api: MainApi): void;
  /** Runs after every register, once the mods this one requires have started. May be async; must finish within 10 s. The object it returns is what other mods get from api.mods. */
  start?(api: MainApi): unknown;
}

// ---------------------------------------------------------------------------------------
// Page (renderer.js runs as the body of an async function with `api` in scope: it may use
// await, and the object it returns is what other mods get from api.mods)
// ---------------------------------------------------------------------------------------

export interface PageIpc {
  /** Calls the mod's own api.ipc.handle(name) in the main process. */
  invoke(name: string, ...args: unknown[]): Promise<any>;
  /** Sends to the mod's own api.ipc.on(name) in the main process. */
  send(name: string, ...args: unknown[]): void;
  /** Receives api.ipc.send(name) from the mod's main process half. */
  on(name: string, fn: (...args: any[]) => void): () => void;
}

export interface PageApi {
  readonly id: string;
  readonly version: string | undefined;
  readonly info: Readonly<ModInfo>;
  readonly loaderVersion: string;
  readonly game: GameInfo;
  readonly log: Log;
  readonly config: Config;
  readonly hooks: Hooks;
  /** The mod's own files. Paths are relative to the mod folder and cannot leave it. */
  readonly files: {
    read(path: string): Promise<string>;
    /**
     * A URL the game page can load the file from: for an image, audio, a stylesheet, or a module
     * the game's own code imports. Files are served while the mod is loaded, so modules can
     * import each other by relative path.
     */
    url(path: string): string;
    /** Imports one of the mod's ES modules, the same as `import(api.files.url(path))`. */
    import(path: string): Promise<any>;
  };
  readonly ipc: PageIpc;
  readonly mods: Mods;
  readonly experimental: {
    /** DOM helpers of the Mod options window: h, withTip, openModal, closeModal, ensureStyle, isOpen. */
    readonly ui: Readonly<Record<string, (...args: any[]) => any>> | undefined;
  };
}

/** window.AnywhereModLoader: the one global that patched game code may use. */
export interface PageGlobal {
  readonly version: string;
  readonly game: GameInfo;
  /** Patched game code calls hooks through code made by api.patch.hookExpr, not directly. */
  readonly hooks: { status(name: string): HookStatus };
  openModOptions(modId?: string): void;
  closeModOptions(): void;
}
