// SPDX-License-Identifier: MIT
/** Files of a mod or game folder: path relative to the folder -> text, Buffer, or a value written as JSON. */
export type Files = Record<string, string | Buffer | object>;

export interface HarnessOptions {
  /** Mods to create: id -> files. mod-info.json defaults to {}. */
  mods?: Record<string, Files>;
  /** Mod folders to copy in (copies, so the originals are never touched). */
  copyMods?: { from: string; ids: string[] };
  /** Mod ids enabled in kv.json, in load order. Default: every mod given. */
  enabled?: string[];
  /** A real game's resources/app folder, read-only. Default: a synthetic game. */
  gameDir?: string;
  /** Text of the synthetic game's bundle (dist/assets/index-test.js). */
  bundle?: string;
  /** More files for the synthetic game. */
  gameFiles?: Files;
  /** More files for userData (kv.json is written for you). */
  userDataFiles?: Files;
  /** ms a mod's start() may take. Default 2000. */
  startTimeout?: number;
  /** The loader to test. Default: this repo's dist/modloader.js. */
  loader?: string;
}

export interface FetchResult { status: number; type: string | null; text: string }

export interface Page {
  window: any;
  document: Document;
  /** window.AnywhereModLoader */
  readonly loader: import('../types/index').PageGlobal & { problems: { id: string; title: string; message: string }[] };
  eval(code: string): any;
  /** Waits for timers and promises: tick() or tick(ms). */
  tick(ms?: number): Promise<void>;
  close(): void;
}

export interface Harness {
  paths: { root: string; userData: string; mods: string; appRoot: string };
  electron: any;
  loader: { version: string; game: { root: string; build: string | null; bundle: string | null; version: string | null }; settled: Promise<void>; status(): any };
  /** Emits Electron's ready event and waits until every mod has started or failed. */
  ready(): Promise<void>;
  settled(): Promise<void>;
  /** Registers IPC the way the game's main.js does, so mod middleware applies. */
  game: { handle(channel: string, fn: (event: any, ...args: any[]) => any): void; on(channel: string, fn: (event: any, ...args: any[]) => void): void };
  /** Invokes a channel as the page would, with structured cloning both ways. */
  invoke(channel: string, ...args: unknown[]): Promise<any>;
  send(channel: string, ...args: unknown[]): void;
  sendSync(channel: string, ...args: unknown[]): any;
  /** Requests a game file as the page would, through any patches. path is relative to the game folder. */
  fetch(path: string): Promise<FetchResult>;
  /**
   * Opens a game page in jsdom with the loader's preload. runBundle evaluates the (patched) bundle;
   * menu adds a main menu; problemsDelay sets when the "Mod problems" popup checks (ms after load, default 3000).
   */
  openPage(options?: { html?: string; menu?: boolean; runBundle?: boolean; problemsDelay?: number }): Promise<Page>;
  log(): string;
  status(): { version: string; game: object; problems: { id: string; title: string; message: string; kind: string }[]; patches: import('../types/index').PatchStatus[]; mods: object[]; hooks: import('../types/index').HookStatus[] };
  /** A mod's main-process exports (what its start() returned), or null. */
  exports(id: string): any;
  /** Changes a setting as the Mod options window does; resolves with the stored value. */
  setConfig(id: string, key: string, value: unknown): Promise<unknown>;
  /** Presses an action button as the Mod options window does; resolves with { ok, message }. */
  runAction(id: string, key: string): Promise<{ ok: boolean; message?: string }>;
  quit(): void;
  close(): void;
}

export const DEFAULT_LOADER: string;
export const DEFAULT_BUNDLE: string;
export function createHarness(options?: HarnessOptions): Promise<Harness>;
export function checkSyntax(code: string, options?: { module?: boolean }): { ok: true } | { ok: false; error: string };
export function findGameDir(): string | null;
