# Migrating from the 0.x API

Mods without a `"loader"` field in `mod-info.json` get the 0.x API unchanged; it is
deprecated and will be removed in 2.0. To switch, add `"loader": "^0.4 || ^1.0"` and update:

| 0.x | 1.x |
|---|---|
| `module.exports = function (api) {...}` | the same works (it is `register`); better `{ register, start }` |
| `api.assets.patch(test, text => ...)` | `api.patch.group(name, { file, edits })` (atomic, checked, cached) or `{ file, transform }` |
| `window.__myGlobal` called from patched code | `api.patch.hookExpr(type, name, ...)` and `api.hooks` |
| `api.onReady(fn)` | `api.on('ready', fn)` |
| `api.userData`, `api.modsDir` | `api.paths.userData`, `api.paths.mods`; own files: `api.paths.data` |
| `api.appRoot` | `api.game.root` |
| `api.electron` | `api.unsafe.electron` |
| `api.loader` | `api.loaderVersion`, `api.mods`, `api.game` |
| `api.ipc.wrapHandle(ch, mw)` registered in `onReady` to run innermost | `api.ipc.wrapHandle(ch, mw, { priority: -100 })` |
| page `api.invoke` / `api.send` | page `api.ipc.invoke` / `api.ipc.send` |
| page `AnywhereModLoader.ui` | page `api.experimental.ui` |
| `renderer.inject(sharedSource + pageSource)` | `renderer.js` plus `api.files.import('lib/x.mjs')` |
