// SPDX-License-Identifier: MIT
// Headless test kit: runs the built loader and real mods against a fake Electron, a
// temporary userData folder and a game folder (synthetic, or a real install read-only),
// with game pages simulated in jsdom. Nothing here starts the game or reaches the network.
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_LOADER = path.join(here, '..', 'dist', 'modloader.js');
export const DEFAULT_BUNDLE = 'dist/assets/index-test.js';

const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const clone = v => (v === undefined ? v : structuredClone(v));

// Mods may require('electron') or import it; both resolve to the newest harness's fake.
let currentElectron = null;
const FAKE_URL = 'file:///anywhere-modloader-testkit/electron.cjs';
module.registerHooks({
  resolve: (specifier, context, next) => (specifier === 'electron' ? { url: FAKE_URL, format: 'commonjs', shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url === FAKE_URL
    ? { format: 'commonjs', source: 'module.exports = globalThis.__anywhereTestkitElectron();', shortCircuit: true }
    : next(url, context)),
});
globalThis.__anywhereTestkitElectron = () => {
  if (!currentElectron) throw new Error('testkit: no harness is active');
  return currentElectron;
};

function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files || {})) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content, null, 2));
  }
}

function fakeMainElectron({ userData, pages }) {
  const app = new EventEmitter();
  let ready = false;
  Object.assign(app, {
    isReady: () => ready,
    whenReady: () => (ready ? Promise.resolve() : new Promise(r => app.once('ready', r))),
    getPath: () => userData,
    quit: () => app.emit('will-quit'),
    _setReady: () => { ready = true; app.emit('ready'); },
  });
  const handlers = new Map();
  const ipcMain = new EventEmitter();
  Object.assign(ipcMain, {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`);
      handlers.set(channel, fn);
    },
    handleOnce(channel, fn) {
      ipcMain.handle(channel, (...a) => { handlers.delete(channel); return fn(...a); });
    },
    removeHandler: channel => handlers.delete(channel),
    _handlers: handlers,
  });
  const protocolHandlers = new Map();
  const readFile = async input => {
    const file = fileURLToPath(typeof input === 'string' ? input : input.url);
    const ext = path.extname(file).toLowerCase();
    try {
      return new Response(await fs.promises.readFile(file), { headers: { 'content-type': MIME[ext] || 'application/octet-stream' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  };
  const preloads = [];
  return {
    app,
    ipcMain,
    protocol: {
      handle: (scheme, fn) => protocolHandlers.set(scheme, fn),
      unhandle: scheme => protocolHandlers.delete(scheme),
      isProtocolHandled: scheme => protocolHandlers.has(scheme),
      _handlers: protocolHandlers,
    },
    net: { fetch: readFile },
    session: { defaultSession: { registerPreloadScript: o => preloads.push(o), getPreloads: () => preloads.map(p => p.filePath), setPreloads: () => {}, _preloads: preloads } },
    webContents: { getAllWebContents: () => pages.filter(p => !p.closed).map(p => p.wc) },
  };
}

/**
 * @param {import('./index.d.ts').HarnessOptions} [options]
 * @returns {Promise<import('./index.d.ts').Harness>}
 */
export async function createHarness(options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'anywhere-modloader-'));
  const userData = path.join(root, 'userData');
  const modsDir = path.join(userData, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });

  let appRoot = options.gameDir;
  if (!appRoot) {
    appRoot = path.join(root, 'game');
    writeFiles(appRoot, {
      'package.json': { name: 'anywhere-rpg', version: '0.0.0-test' },
      'dist/index.html': `<!doctype html><html><head><script type="module" crossorigin src="./${DEFAULT_BUNDLE.slice(5)}"></script></head><body><div id="root"></div></body></html>`,
      [DEFAULT_BUNDLE]: options.bundle ?? '',
      ...options.gameFiles,
    });
  }

  const ids = [];
  for (const [id, files] of Object.entries(options.mods || {})) {
    writeFiles(path.join(modsDir, id), { 'mod-info.json': {}, ...files });
    ids.push(id);
  }
  for (const id of options.copyMods?.ids || []) {
    fs.cpSync(path.join(options.copyMods.from, id), path.join(modsDir, id), { recursive: true, preserveTimestamps: true });
    ids.push(id);
  }
  const enabled = options.enabled ?? ids;
  writeFiles(userData, { 'kv.json': { modOrder: JSON.stringify(enabled.map(id => ({ id, enabled: true }))) }, ...options.userDataFiles });

  const pages = [];
  const electron = fakeMainElectron({ userData, pages });
  currentElectron = electron;
  const loaderPath = options.loader || DEFAULT_LOADER;
  if (!fs.existsSync(loaderPath)) throw new Error(`testkit: ${loaderPath} not found; run npm run build first`);
  const ml = require(loaderPath);
  const loader = ml.init({ electron, userData, appRoot, injector: 'testkit', startTimeout: options.startTimeout ?? 2000 });

  const mainEvent = sender => ({ sender, frameId: 1, returnValue: undefined, reply: (ch, ...a) => sender?.send(ch, ...a) });

  async function invoke(channel, ...args) {
    const fn = electron.ipcMain._handlers.get(channel);
    if (!fn) throw new Error(`No handler registered for '${channel}'`);
    // Real IPC structured-clones both ways, so a function or class instance fails here as it would in the game.
    return clone(await fn(mainEvent(invoke.sender), ...clone(args)));
  }
  invoke.sender = null;

  const harness = {
    paths: { root, userData, mods: modsDir, appRoot },
    electron,
    loader,
    async ready() {
      electron.app._setReady();
      await loader.settled;
    },
    settled: () => loader.settled,
    game: {
      handle: (channel, fn) => electron.ipcMain.handle(channel, fn),
      on: (channel, fn) => electron.ipcMain.on(channel, fn),
    },
    invoke,
    send(channel, ...args) { electron.ipcMain.emit(channel, mainEvent(null), ...clone(args)); },
    sendSync(channel, ...args) {
      const event = mainEvent(null);
      electron.ipcMain.emit(channel, event, ...clone(args));
      return clone(event.returnValue);
    },
    async fetch(rel) {
      const href = pathToFileURL(path.join(appRoot, rel)).href;
      const handler = electron.protocol._handlers.get('file');
      const res = handler ? await handler(new Request(href)) : await electron.net.fetch(href);
      return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
    },
    openPage: (pageOptions = {}) => openPage(harness, ml, pages, pageOptions),
    log: () => fs.readFileSync(path.join(userData, 'modloader.log'), 'utf8'),
    status: () => loader.status(),
    exports: id => loader.mods.get(id),
    setConfig: (id, key, value) => invoke('modloader:config:set', id, key, value),
    runAction: (id, key) => invoke('modloader:config:action', id, key),
    quit: () => electron.app.quit(),
    close() {
      for (const p of pages) p.close();
      electron.app.quit();
      if (currentElectron === electron) currentElectron = null;
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    },
  };
  return harness;
}

async function openPage(harness, ml, pages, o) {
  const href = pathToFileURL(path.join(harness.paths.appRoot, 'dist', 'index.html')).href;
  const html = o.html ?? `<!doctype html><html><head></head><body><div id="root"></div>${o.menu ? '<div class="menu-buttons"><button class="primary">New game</button><button>Options</button><button>Quit</button></div>' : ''}</body></html>`;
  const dom = new JSDOM(html, { url: href, runScripts: 'outside-only', pretendToBeVisual: true });
  const window = dom.window;
  const listeners = new EventEmitter();
  const page = { closed: false, close() { if (!page.closed) { page.closed = true; window.close(); } } };
  const wc = {
    id: pages.length + 1,
    send: (ch, ...a) => listeners.emit(ch, { sender: wc }, ...clone(a)),
    getURL: () => href,
    isDestroyed: () => page.closed,
    executeJavaScript: async code => clone(window.eval(code)),
  };
  page.wc = wc;
  pages.push(page);

  const rendererElectron = {
    ipcRenderer: {
      sendSync: (ch, ...a) => harness.sendSync(ch, ...a),
      invoke: (ch, ...a) => { harness.invoke.sender = wc; return harness.invoke(ch, ...a); },
      send: (ch, ...a) => harness.electron.ipcMain.emit(ch, { sender: wc, frameId: 1 }, ...clone(a)),
      on: (ch, fn) => listeners.on(ch, fn),
      removeListener: (ch, fn) => listeners.off(ch, fn),
    },
    contextBridge: {
      exposeInMainWorld: (key, value) => { window[key] = value; },
      // Electron only sends the function's source text to the main world, so this does the same.
      executeInMainWorld: ({ func, args }) => window.eval(`(${func.toString()})`)(...clone(args || [])),
    },
    webFrame: { executeJavaScript: async code => window.eval(code) },
  };
  // jsdom cannot import ES modules, so api.files.import runs them in Node instead, from the
  // mod's own folder: relative imports work, but modules see Node's globals, not the window.
  window.__anywhereTestkitImport = async href => {
    const rel = path.relative(harness.paths.appRoot, fileURLToPath(href)).split(path.sep).join('/');
    if ((await harness.fetch(rel)).status !== 200) throw new Error(`cannot import ${href}`);
    return import(pathToFileURL(path.join(harness.paths.mods, rel.replace(/^dist\/modloader\//, ''))).href);
  };
  if (o.problemsDelay !== undefined) window.__anywhereTestkitProblemsDelay = o.problemsDelay;
  ml.initPreload({ electron: rendererElectron, location: window.location, isMainFrame: true });

  if (o.runBundle) {
    const bundle = harness.loader.game.bundle;
    if (!bundle) throw new Error('testkit: the game has no bundle to run');
    const { text } = await harness.fetch(bundle);
    window.eval(text);
  }
  return {
    window,
    document: window.document,
    get loader() { return window.AnywhereModLoader; },
    eval: code => window.eval(code),
    tick: (ms = 0) => new Promise(r => setTimeout(r, ms)),
    close: () => page.close(),
  };
}

/** Syntax-checks JavaScript with `node --check`, without running it. */
export function checkSyntax(code, { module: isModule = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anywhere-check-'));
  const file = path.join(dir, isModule ? 'code.mjs' : 'code.cjs');
  try {
    fs.writeFileSync(file, code);
    const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    return r.status === 0 ? { ok: true } : { ok: false, error: (r.stderr || '').trim() };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The game install folder (resources/app), from ANYWHERE_GAME_DIR or the default Steam location, or null. */
export function findGameDir() {
  const candidates = [
    process.env.ANYWHERE_GAME_DIR,
    'C:/Program Files (x86)/Steam/steamapps/common/Anywhere RPG/resources/app',
    path.join(os.homedir(), '.steam/steam/steamapps/common/Anywhere RPG/resources/app'),
  ].filter(Boolean);
  return candidates.find(d => fs.existsSync(path.join(d, 'dist', 'index.html'))) || null;
}
