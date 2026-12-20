/*
 * One file, two places:
 *   - Electron main process: an injector (see steamworks.js) calls init().
 *   - Renderer preload: init() registers this same file as a session preload.
 * Both halves are required lazily: the sandboxed preload cannot load Node modules, so the
 * main-process code must never be evaluated there.
 */
import type { InitOptions } from './main/index.ts';
import type { PreloadDeps } from './preload/index.ts';

const loader = {
  VERSION: require('./version.ts').VERSION as string,
  init: (options?: InitOptions) => require('./main/index.ts').initMain(options),
  initPreload: (deps?: PreloadDeps) => require('./preload/index.ts').initPreload(deps),
};
module.exports = loader;

const processType = typeof process !== 'undefined' ? (process as { type?: string }).type : undefined;
if (processType !== 'browser' && typeof (globalThis as { window?: unknown }).window !== 'undefined') {
  try { loader.initPreload(); } catch (e) { try { console.error('[modloader] preload failed', e); } catch {} }
}
