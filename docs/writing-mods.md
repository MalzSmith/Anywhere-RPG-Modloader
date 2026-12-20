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
such as VS Code while writing plain JavaScript, add the loader to your mod project's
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

- `loader` is the range of loader versions the mod works with. It also selects the API:
  with it, the mod gets the 1.x API described here; without it, the old 0.x API.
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
    return { someFunction };   // becomes this mod's exports
  },
};
```

ES modules work too (`main.mjs` with `export default { register, start }` or named
exports), except for top-level `await`. A plain `module.exports = function (api) {}` is
treated as `register`.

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
- Minified names change with every game build. Anchor on things the minifier keeps
  (strings, property names, class names) and capture names with RegExp groups.
- `file` targets another game file (relative to `resources/app`).
- Register groups in `register()`. The result is cached between game starts, so the edits
  must depend only on the group's spec, not on settings: put behaviour behind a hook.

## Hooks

Patched code should call a **named hook** instead of a global function of your own. Then
other mods can join in, and the game keeps working when your mod is off:

```js
// main.js of the provider: the patched game code calls the page hook
{ find: 'return [item.name];', replace: `return [item.name].concat(${api.patch.hookExpr('collect', 'tooltip.lines', 'item')});` }
```

```js
// renderer.js of the provider
api.hooks.define('tooltip.lines', { type: 'collect', description: 'Extra tooltip lines; gets (item)' });

// renderer.js of any other mod
api.hooks.on('tooltip.lines', item => `Weight: ${item.weight}`, { priority: 10 });
```

Hook types: `action` (call all), `filter` (pass a value through), `first` (first answer
wins), `collect` (gather results) and `around` (wrap the original: handlers get
`(next, ...args)`). Handler order: higher `priority` first, `before`/`after` other mod ids
win over priority. A throwing handler is logged and skipped. `hookExpr` produces code that
behaves as "no handlers" when the loader is missing, so a patch never breaks the game.

Hooks exist per process: a hook defined in `renderer.js` is a page hook, one defined in
`main.js` a main-process hook (`hook.run(...)` / `await hook.runAsync(...)` runs it there).
If the patch group that `provides` a hook fails, the hook is marked unavailable, which
`api.hooks.status(name)` reports in both processes.

## The game's IPC

The game's main process answers the page over IPC channels (`officialFetch`,
`customFetch`, `readConfigAsset`, ...). Wrap them with middleware:

```js
api.ipc.wrapHandle('readConfigAsset', async (event, args, next) => {
  const [pack, file] = args;
  if (file === 'prompts/repair_quest_updates.txt') return Buffer.from(myPrompt);
  return next(args);
}, { priority: 0 });
```

A middleware that throws is treated as a bug: it is logged and skipped, and the call goes on
as if it were not there, so one broken mod cannot break the game's IPC. To refuse a call on
purpose, return a reply the game understands as a failure instead of calling `next`. For
the fetch channels that is what the game's own code returns when a service is down, such
as `{ status: 503, contentType: 'application/json', body }`.

A mod's own channels: `api.ipc.handle(name, fn)` in main, `api.ipc.invoke(name, ...)` in
the page.

## Settings

```js
api.config.define({ options: [
  { key: 'enabled', type: 'boolean', default: true, label: 'Enabled' },
  { key: 'range', type: 'number', default: 30, min: 0, max: 100, slider: true, unit: 'm' },
  { key: 'fill', type: 'action', label: 'Fill now', run: () => 'Done.' },
] });
api.config.get('range');
api.config.onChange((key, value) => {});
```

Both halves of a mod see the same values; they are stored in `mod-config/<id>.json`.

## renderer.js

Runs in the game page before the game's own code, as the body of a function with `api` in
scope: `api.hooks`, `api.config`, `api.ipc`, `api.mods`, `api.log`, and `api.files`:

```js
const prompt = await api.files.read('prompts/extra.txt');
const feature = await api.files.import('lib/feature.mjs');   // an ES module from the mod folder
```

`return` a value (or a Promise) to make it the page exports; other mods get it with
`await api.mods.ready('my-mod')`.

## Logging and problems

`api.log(...)`, `api.log.warn(...)` and `api.log.error(...)` write to `modloader.log`
(page logs too, tagged `:renderer`).

## Escape hatches

`api.unsafe.electron` is raw Electron, and `api.experimental` holds features being tried
out. Neither is covered by the compatibility promise.
