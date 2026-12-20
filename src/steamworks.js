'use strict';
/*
 * Injector: the only file that knows how the loader gets into the game. Install as a plain
 * FILE at resources/app/dist-electron/node_modules/steamworks.js next to modloader.js.
 * The game's main.js does require("steamworks.js") before it creates any window or IPC
 * handler; Node checks the nearest node_modules first and accepts a file there, so this runs
 * instead of the real package and then hands the real package back. If the game ever stops
 * loading steamworks.js this way, only a new injector is needed: anything that calls
 * require('./modloader.js').init() early enough in the main process will do.
 */

const path = require('path');
const Module = require('module');

const realEntry = require.resolve(path.resolve(__dirname, '..', '..', 'node_modules', 'steamworks.js'));

// main.js locates steam_api64.dll via path.dirname(require.resolve("steamworks.js")), so
// every later lookup must point at the real package, not at this file.
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === 'steamworks.js') return realEntry;
  return originalResolve.call(this, request, ...rest);
};

try {
  require(path.join(__dirname, 'modloader.js')).init({ injector: 'steamworks.js shim' });
} catch (e) {
  // The game must still start when the loader is broken.
  try { console.error('[modloader] failed to start', e); } catch {}
}

module.exports = require(realEntry);
