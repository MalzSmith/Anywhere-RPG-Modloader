# Moving a 0.x mod to 1.0

Loader 0.3 mods (no `"loader"` field in `mod-info.json`) do not load any more. Add
`"loader": "^0.4 || ^1.0"` and update:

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
| `api.ipc.wrapHandle` / `wrapOn` | `api.ipc.wrap` (middleware registered in `onReady` to run innermost: `{ priority: -100 }`) |
| `api.exports.x = ...` | return `{ x }` from `start` (main) or from `renderer.js` (page) |
| page `api.invoke` / `api.send` / `invokeMod` | page `api.ipc.invoke` / `api.ipc.send`; another mod: its exports |
| page `AnywhereModLoader.ui` | page `api.experimental.ui` |
| `renderer.inject(sharedSource + pageSource)` | `renderer.js` plus `api.files.import('lib/x.mjs')` |
| hook types `first` / `collect` | `filter` / `action` (an action gathers its handlers' results, like `collect` did) |
