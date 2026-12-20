# Changelog

One section per version series (`## 1.0` covers 1.0.0, 1.0.1, ...). Releases within a
series are listed under it.

## 0.4

Release candidate of the 1.0 mod API: everything below ships as 0.4 for testing, and
becomes 1.0 unchanged once it has been tried with real mods. Mods declare
`"loader": "^0.4 || ^1.0"` so they keep working across that step.

The first version with a stable, versioned mod API (`types/index.d.ts`).

- Mods declare `"loader": "^1.0"` in mod-info.json and export `register` (synchronous,
  before the game's window exists) and `start` (async, after their dependencies started).
  ES module entry files (`main.mjs`) are supported.
- Patch groups: edits to the game's files that apply together or not at all, with expected
  match counts; failures show in Mod options and are recorded per game build in
  `modloader-compat.json`. Patched files are cached between game starts.
- Named hooks (action, filter, around) with priority and before/after
  ordering, in both processes; `api.patch.hookExpr` calls page hooks from patched code.
- IPC middleware (`api.ipc.wrap`, for handled and listened channels) takes
  priority/before/after; a failing middleware is skipped.
- Main can send to its page script (`api.ipc.send` in main, `api.ipc.on` in the page).
- renderer.js runs as an async function body (top-level `await`); exports are only what
  `start()` or renderer.js return. `api.mods.ready` resolves with null for absent mods.
- Failures in the page are reported to the main process, so `status()` lists them all.
- `requires` takes version ranges and optional dependencies, and data-only mods can be
  required; `loader` ranges are checked.
- Page scripts: `api.files.read`, `api.files.url` and `api.files.import`. Mod files are
  served at a URL next to the game's page, so modules import each other by relative path,
  and images or audio can be loaded directly.
- Conflicts are detected: a group that fails only because another mod's group changed the
  same code names that mod (`conflicts` in the patch status).
- A Mod problems window opens after start when something is wrong, with a copyable report;
  it shows again only when the problems change.
- A failing mod has everything it registered removed; its dependents are skipped.
- The previous session's log is kept as `modloader.prev.log`.
- Fixed: an async entry function made the mod's exports a Promise; requiring a mod without
  code always failed; settings ids from the page could name files outside `mod-config`;
  errors in async ready handlers and settings listeners were not logged.
- Headless test kit (`testkit/`) and `tools/fork-to-mod.mjs`.
- Removed: the 0.x API (mods without `"loader"`); see docs/migrating.md.

## 0.3.0

Mod dependencies, exports, load problems in Mod options.
