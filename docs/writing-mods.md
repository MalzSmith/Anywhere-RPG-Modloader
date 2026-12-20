# Writing mods

New to the game's internals? Read [background.md](background.md) first; it explains the
main process, the page, IPC and the bundle.

A mod is a folder in `%APPDATA%\Anywhere RPG\mods\`. The folder name is the mod's id.

```
my-mod/
  mod-info.json    the game's own file, plus a few fields for the loader
  main.js          optional: runs in Electron's main process (Node)
  renderer.js      optional: runs in the game page, before the game's code
```

## Editor support (optional)

The API is described in `types/index.d.ts`. To get completion and type checks in an editor
that reads TypeScript types while writing plain JavaScript, add the loader to your mod project's
development dependencies (from a clone of this repository, or its git URL):

```
npm install --save-dev <path or git URL of the mod loader repository>
```

and annotate with JSDoc comments, as in the examples below. This is only for the editor;
players never need it.

## mod-info.json

```json
{
  "$schema": "../../schema/mod-info.schema.json",
  "title": "My mod",
  "description": "Shown in the game's mod list.",
  "version": "1.0.0",
  "loader": "^0.4 || ^1.0",
  "requires": ["some-lib", { "id": "tooltip-hooks", "version": "^2.1" }, { "id": "nice-to-have", "optional": true }]
}
```

- `loader` is the range of loader versions the mod works with. Loader 0.4 is the release
  candidate of the 1.0 API described here, so declare `"^0.4 || ^1.0"` until 1.0 is out,
  then `"^1.0"`.
- `requires` lists mods that must be enabled and load first, by id, optionally with a
  version range. Optional ones only affect order. Data-only mods can be required too.
- `main` / `renderer` override the entry file names (default `main.js`/`main.mjs`/`main.cjs`
  and `renderer.js`).

If something is missing, disabled, the wrong version, or the loader is too old, the mod is
skipped and the reason is shown in Mod options.

## main.js

```js
/** @type {import('anywhere-rpg-modloader').MainMod} */
module.exports = {
  register(api) {
    // Synchronous, before the game creates its window: patches, hooks, IPC.
  },
  async start(api) {
    // Afterwards, once every mod this one requires has started. May be async.
    return { someFunction };   // what other mods get from api.mods.get / api.mods.ready
  },
};
```

Other mods reach a mod's exports with `api.mods.get(id)` (null if not there yet) or
`await api.mods.ready(id)`, which resolves with null when the mod is not loaded, so optional
dependencies need no special handling. `api.mods.has(id)` tells whether it is loaded.

ES modules work too (`main.mjs` with `export default { register, start }` or named
exports), except for top-level `await`. A plain `module.exports = function (api) {}` is
treated as `register`. `register` must be synchronous: anything it waited for would finish
after the game's window exists.

If `register` throws, or `start` throws or takes longer than 10 seconds, the mod counts as
failed: everything it registered is removed again and mods that require it are skipped.

## Patching the game's code

The game's code is one minified file (`dist/assets/index-<hash>.js`). A **patch group** is
a set of edits to it that apply together or not at all:

```js
const tooltip = api.patch.group('tooltip-lines', {
  edits: [
    // Invented examples: real anchors come from the bundle of the game build you target.
    { find: /function (\w+)\((\w+)\)\{return\["tooltip:"/, after: '/* reached the tooltip */' },
    { find: 'separator:" · "', replace: 'separator:" | "' },
  ],
  provides: ['tooltip.lines'],
});
tooltip.onChange((status, reason) => { if (status === 'failed') api.log.warn(reason); });
```

- `find` is a literal string or a RegExp; exactly one of `replace`, `before`, `after`.
- Each edit must match exactly once (`count` changes that: a number, `'+'` or `'any'`).
  If any edit does not, the whole group is skipped, shown in Mod options, and recorded in
  `modloader-compat.json` for that game build.
- Groups apply in load order, each to the result of the ones before. When a group fails but
  would apply to the unmodified file, the loader reports a conflict naming the mod whose
  group changed that code first (`status().conflicts`), so mods need not declare which
  others they are incompatible with. Two mods that need the same spot should share a hook
  instead: one mod patches the spot once and both add to the hook.
- Minified names change with every game build. Anchor on things the minifier keeps
  (strings, property names, class names) and capture names with RegExp groups.
- `file` targets another game file (relative to `resources/app`).
- Register groups in `register()`. They apply when the game first loads the file, so their
  status is `pending` until then (in tests: `await h.fetch(h.loader.game.bundle)`). The result
  is cached between game starts, so the edits must depend only on the group's spec, not on
  settings: put behaviour behind a hook.
- Real anchors capture minified names with a RegExp; build the replacement with a function
  so the captured names can go into the hook call:

  ```js
  { find: /return (\w+)\.lines;/, replace: (m, item) => `return ${api.patch.hookExpr('filter', 'tooltip.lines', `${item}.lines`, item)};` }
  ```

## Hooks

Patched code should call a **named hook** instead of a global function of your own. Then
other mods can join in, and the game keeps working when your mod is off:

```js
// main.js of the provider: the patched game code calls the page hook
{ find: 'return [item.name];', replace: `return [item.name].concat(${api.patch.hookExpr('action', 'tooltip.lines', 'item')});` }
```

```js
// renderer.js of the provider
api.hooks.define('tooltip.lines', { type: 'action', description: 'Extra tooltip lines; gets (item)' });

// renderer.js of any other mod
api.hooks.on('tooltip.lines', item => `Weight: ${item.weight}`, { priority: 10 });
```

Hook types: `action` (call all; returns their results as one array: a handler returns an
item, a list, or nothing (`undefined`, `null`, `false`)), `filter` (pass a value through) and `around` (wrap the original: handlers get
`(next, ...args)`). Handler order: higher `priority` first, `before`/`after` other mod ids
win over priority. A throwing handler is logged and skipped. `hookExpr` produces code that
behaves as "no handlers" when the loader is missing, so a patch never breaks the game.

Hooks exist per process: a hook defined in `renderer.js` is a page hook, one defined in
`main.js` a main-process hook (`hook.run(...)` / `await hook.runAsync(...)` runs it there).
A mod that defines the same hook name in both processes should say which one serves what;
messages between the two halves of a mod go over IPC (below).
If the patch group that `provides` a hook fails, the hook is marked unavailable, which
`api.hooks.status(name)` reports in both processes.

## The game's IPC

The game's main process answers the page over IPC channels (`officialFetch`,
`customFetch`, `readConfigAsset`, ...). Wrap them with middleware; `wrap` works for channels
the game handles and for those it only listens to:

```js
api.ipc.wrap('readConfigAsset', async (event, args, next) => {
  const [pack, file] = args;
  if (file === 'prompts/repair_quest_updates.txt') return Buffer.from(myPrompt);
  return next(args);
}, { priority: 0 });
```

Order: the highest `priority` is outermost. It sees the page's request first and the final
reply last, which is where an observer belongs; the lowest sees the game's raw result.

A middleware that throws is treated as a bug: it is logged and skipped, and the call goes on
as if it were not there, so one broken mod cannot break the game's IPC. If it throws after
`next` returned, the game's result is kept: `next` never runs twice. To refuse a call on
purpose, return a reply the game understands as a failure instead of calling `next`. For
the fetch channels (`officialFetch`, `customFetch`) that is `{ status: 400, contentType:
'application/json', body }` with `body` an ArrayBuffer of JSON; the game shows the start of
the body as the error. Avoid 408, 429 and 5xx, which the game retries, and 401–403, 409 and
413, which it treats as account problems.

The two halves of a mod talk over the mod's own channels:

| main.js | renderer.js |
|---|---|
| `api.ipc.handle(name, fn)` | `await api.ipc.invoke(name, ...args)` |
| `api.ipc.on(name, fn)` | `api.ipc.send(name, ...args)` |
| `api.ipc.send(name, ...args)` (to every game page) | `api.ipc.on(name, fn)` |

## Settings

```js
api.config.define({ options: [
  { key: 'enabled', type: 'boolean', default: true, label: 'Enabled' },
  { key: 'range', type: 'number', default: 30, min: 0, max: 100, slider: true, unit: 'm' },
  { key: 'fill', type: 'action', label: 'Fill now', run: () => 'Done.' },
] });
api.config.get('range');                 // available at once, in both processes
api.config.onChange((key, value) => {});
```

Both halves of a mod see the same values; they are stored in `mod-config/<id>.json`.
Define the settings in one half. An action's `run` executes in the half that defined it;
it may be async, and a string it returns is shown next to the button.

## renderer.js

Runs in the game page before the game's own code, as the body of an async function with
`api` in scope (`await` works at the top): `api.hooks`, `api.config`, `api.ipc`,
`api.mods`, `api.log`, and `api.files`. Code before the first `await` runs before the game's
code, so register hooks there:

```js
const prompt = await api.files.read('prompts/extra.txt');
const feature = await api.files.import('lib/feature.mjs');   // an ES module from the mod folder
img.src = api.files.url('images/icon.png');                  // any file, as a URL the page can load
```

The mod's files are served while it is loaded, at a URL next to the game's own page, so
modules can `import` each other by relative path and use top-level `await`, and patched game
code can load a mod's module too: pass it `api.files.url(...)`, for example through a hook.
Paths cannot leave the mod folder.

`return` an object to make it the page exports; other mods get it with
`await api.mods.ready('my-mod')`.

## Logging and problems

`api.log(...)`, `api.log.warn(...)` and `api.log.error(...)` write to `modloader.log`
(page logs too, tagged `:renderer`).

## Escape hatches

`api.unsafe.electron` is raw Electron, and `api.experimental` holds features being tried
out. Neither is covered by the compatibility promise.
