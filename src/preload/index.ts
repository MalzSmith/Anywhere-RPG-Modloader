import { BRIDGE_KEY, CH, MOD_CHANNEL_PREFIX } from '../constants.ts';

declare const __PAGE_RUNTIME__: string | undefined;

export interface PreloadDeps {
  electron?: any;
  location?: { protocol: string };
  isMainFrame?: boolean;
  /** The page runtime source. The build embeds it; the test kit may pass its own. */
  pageRuntime?: string;
}

// The game's renderer is sandboxed, so nothing here may require a Node module: only
// 'electron' is available to a sandboxed preload.
export function initPreload(deps: PreloadDeps = {}): boolean {
  const electron = deps.electron ?? require('electron');
  const { contextBridge, ipcRenderer, webFrame } = electron;
  const loc = deps.location ?? (globalThis as { location?: { protocol: string } }).location;
  if (!loc || loc.protocol !== 'file:') return false;
  const proc = (globalThis as { process?: { isMainFrame?: boolean } }).process;
  const isMainFrame = deps.isMainFrame ?? proc?.isMainFrame !== false;
  if (!isMainFrame) return false;

  let payload: unknown;
  try { payload = ipcRenderer.sendSync(CH.payload); } catch { return false; }
  if (!payload) return false;

  const guard = (ch: unknown) => {
    if (typeof ch !== 'string' || !ch.startsWith(MOD_CHANNEL_PREFIX)) throw new Error(`modloader: channel not allowed: ${String(ch)}`);
    return ch;
  };
  contextBridge.exposeInMainWorld(BRIDGE_KEY, {
    invoke: (ch: string, ...args: unknown[]) => ipcRenderer.invoke(guard(ch), ...args),
    send: (ch: string, ...args: unknown[]) => ipcRenderer.send(guard(ch), ...args),
    on: (ch: string, cb: (...args: unknown[]) => void) => {
      const listener = (_e: unknown, ...args: unknown[]) => cb(...args);
      ipcRenderer.on(guard(ch), listener);
      return () => { ipcRenderer.removeListener(ch, listener); };
    },
    log: (id: string, text: string, level?: string) => ipcRenderer.send(CH.log, String(id), String(text), level === 'warn' || level === 'error' ? level : 'info'),
    status: () => ipcRenderer.invoke(CH.status),
    problem: (id: string, message: string) => ipcRenderer.send(CH.pageProblem, String(id), String(message)),
    readFile: (id: string, rel: string) => ipcRenderer.invoke(CH.readFile, String(id), String(rel)),
    onHookAvailability: (cb: (name: string, available: boolean, reason?: string) => void) => {
      ipcRenderer.on(CH.hookAvailability, (_e: unknown, name: string, available: boolean, reason?: string) => cb(name, available, reason));
    },
    onModFailed: (cb: (id: string, message: string) => void) => {
      ipcRenderer.on(CH.modFailed, (_e: unknown, id: string, message: string) => cb(id, message));
    },
    config: {
      list: () => ipcRenderer.invoke(CH.configList),
      define: (id: string, schema: unknown) => ipcRenderer.invoke(CH.configDefine, String(id), schema),
      set: (id: string, key: string, value: unknown) => ipcRenderer.invoke(CH.configSet, String(id), String(key), value),
      reset: (id: string) => ipcRenderer.invoke(CH.configReset, String(id)),
      action: (id: string, key: string) => ipcRenderer.invoke(CH.configAction, String(id), String(key)),
      onChanged: (cb: (id: string, key: string | null, stored: unknown) => void) => {
        ipcRenderer.on(CH.configChanged, (_e: unknown, id: string, key: string | null, stored: unknown) => cb(id, key, stored));
      },
    },
  });

  const source = deps.pageRuntime ?? (typeof __PAGE_RUNTIME__ === 'string' ? __PAGE_RUNTIME__ : '');
  if (!source) return false;
  // Runs in the page's main world, which only gets a copy of this function's source text.
  const boot = (src: string, data: unknown, key: string) => { new Function('payload', 'bridgeKey', src)(data, key); };

  // executeInMainWorld is synchronous, so mod code runs before the game bundle;
  // the webFrame fallback is async and only exists for older Electron builds.
  if (typeof contextBridge.executeInMainWorld === 'function') {
    contextBridge.executeInMainWorld({ func: boot, args: [source, payload, BRIDGE_KEY] });
  } else {
    webFrame.executeJavaScript(`(${boot.toString()})(${JSON.stringify(source)}, ${JSON.stringify(payload)}, ${JSON.stringify(BRIDGE_KEY)})`);
  }
  return true;
}
