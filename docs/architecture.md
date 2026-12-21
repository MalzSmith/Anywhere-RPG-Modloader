# Architecture

## Files

```
src/steamworks.js      the injector: the only code that knows how the loader gets into the game
src/entry.cts          the built modloader.js: exports init() for the main process, and runs
                       the preload when loaded as one
src/main/              main process
  index.ts             discovery, dependency order, register/start lifecycle, the loader's IPC
  api.ts               the per-mod API object
  ipc.ts               middleware chains around ipcMain.handle/on
  patches.ts           patch groups, the file:// interception and the patched-file cache
  patch-engine.ts      pure: applying a group to text, hookExpr
  config.ts schema.ts  mod settings
  manifest.ts          reading mod-info.json
  resolve.ts           pure: load order and dependency problems
  compat.ts            game build detection, modloader-compat.json
  log.ts
src/preload/           the sandboxed preload: no Node modules, only the bridge to the page
src/page/              the page runtime (built separately and embedded as source text)
  runtime.ts           page hooks, page API, runs renderer scripts
  ui.js                the Mod options window
src/shared/            used by both processes: hooks, middleware chains, ordering, semver
types/index.d.ts       the public API (see versioning.md)
testkit/               the headless test kit
tools/fork-to-mod.mjs  turns a modified bundle into a loader mod
```

## Getting in

`steamworks.js` is a stand-in for the game's `steamworks.js` package: the game requires it
first thing, and it calls `require('./modloader.js').init()` before handing the real package
back. If that route ever closes, a different injector is the only change needed: anything
that calls `init()` in the main process before the game registers its IPC handlers will do.

## Where state lives

All loader state is created inside `initMain()` (main process) and `start()` (page): no
module-level state. Each piece has one owner that mutates it:

| State | Owner | Mutated by |
|---|---|---|
| mod records (status, exports) | `main/index.ts` | the register/start lifecycle and `fail()` |
| hooks (definitions, handlers, availability) | `shared/hooks.ts` | `define`/`on` (mods), `removeOwner`/`setAvailable` (loader) |
| IPC middleware and mods' own channels | `main/ipc.ts` | `wrap`/`own` (mods), `removeOwner` (loader) |
| patch groups and their status | `main/patches.ts` | `group` (mods), file requests, `disableOwner` |
| settings | `main/config.ts` | `set`/`reset` (mods and the options window) |

When a mod fails, `fail()` removes everything it registered (hooks, middleware, its own IPC
channels, settings listeners, pending patch groups) in one place and tells open pages, which
drop the mod's page half the same way. Code of the mod that is still running (a timer, a
`start()` that never finished) cannot be stopped, but every function of its `api` now throws,
so it cannot register anything new. That way a failed mod can never act half-loaded.

## The page

The game's page runs sandboxed with context isolation. The preload exposes a small bridge
(mod channels only), then runs the page runtime in the page's main world through
`contextBridge.executeInMainWorld`, synchronously, so mods' page scripts and hooks exist
before the game's bundle runs. The only global is `window.AnywhereModLoader`, frozen and
non-writable; patched game code reaches page hooks through it.

## Calls into mod code

Every call from the loader into mod code (register, start, hook handlers, middleware, patch
replacers and transforms, settings listeners and actions, ready/quit handlers, page scripts)
goes through one function, `callMod(owner, label, fn)` in `shared/call.ts`. Today it just
calls. It is the seam for cross-cutting tooling, a profiler in particular: what that needs
is already true:

- every call is attributed to the mod that registered it;
- one place to measure, instead of a dozen call sites;
- async work is visible as a returned Promise, so its end can be timed;
- middleware and around-hooks run through one chain (`shared/chain.ts`), where the time a
  handler spends waiting for `next()` can be told apart from its own time;
- page timings can go back to the main process over the existing log channel.

What a profiler would add: a `callMod` that times calls, a place to collect them in each
process, and a view (a tab in the options window, or a file).
