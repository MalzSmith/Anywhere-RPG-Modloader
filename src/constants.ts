export const CH = {
  payload: 'modloader:payload',
  log: 'modloader:log',
  status: 'modloader:status',
  configList: 'modloader:config:list',
  configDefine: 'modloader:config:define',
  configSet: 'modloader:config:set',
  configReset: 'modloader:config:reset',
  configAction: 'modloader:config:action',
  configChanged: 'modloader:config:changed',
  hookAvailability: 'modloader:hook-availability',
  readFile: 'modloader:read-file',
  pageProblem: 'modloader:page-problem',
  modFailed: 'modloader:mod-failed',
} as const;

export const MOD_CHANNEL_PREFIX = 'mod:';
export const PRELOAD_ID = 'anywhere-modloader';
export const BRIDGE_KEY = '__anywhereModLoaderBridge';
export const PAGE_GLOBAL = 'AnywhereModLoader';
export const BUNDLE_FILE = /^dist\/assets\/index-[^/]+\.js$/;
export const DEFAULT_START_TIMEOUT = 10_000;
