# Testing without the game

Running the game for every test is slow, and its AI requests can cost money. The test kit
runs the real, built loader and real mods without the game:

- a fake Electron (`app`, `ipcMain`, `protocol`, `net`, `session`, `webContents`, and the
  page side's `contextBridge` and `ipcRenderer`), which structured-clones IPC as Electron does;
- a temporary userData folder with `kv.json` enabling the mods you give it;
- a game folder: a tiny synthetic one, or your real install, read-only;
- game pages in jsdom, with the loader's preload run exactly as in the game.

Nothing reaches the network and nothing outside the temporary folder is written.

To use it for your own mods, add the loader repository as a development dependency
(`npm install --save-dev <path or git URL>`, which also builds it), or import
`testkit/index.mjs` from a built loader checkout by path. Run the tests with Node's built-in
test runner (`node --test`, which finds `*.test.mjs` files by itself).

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from 'anywhere-rpg-modloader/testkit';

test('my mod adds a tooltip line', async t => {
  const h = await createHarness({
    bundle: 'window.tooltip = function (item) { return [item.name]; };',
    copyMods: { from: 'C:/path/to/my/mods', ids: ['my-mod'] },
  });
  t.after(() => h.close());
  await h.ready();                                   // Electron 'ready', all mods started
  const page = await h.openPage({ runBundle: true }); // the patched bundle, in jsdom
  assert.deepEqual(JSON.parse(page.eval('JSON.stringify(tooltip({ name: "Sword" }))')), ['Sword', 'my line']);
  assert.deepEqual(h.status().problems, []);
});
```

Useful pieces:

| | |
|---|---|
| `h.fetch(path)` | a game file as the page receives it, after all patches |
| `h.game.handle(channel, fn)` | register IPC the way the game does, so middleware applies |
| `h.invoke(channel, ...args)` | call it the way the page does |
| `h.openPage({ menu, runBundle })` | a page; `menu` adds a main menu for the Mod options button |
| `h.status()` | problems, patch group results, hooks, mods |
| `h.exports(id)` | a mod's main-process exports (`page.eval` reaches page state) |
| `h.setConfig(id, key, value)`, `h.runAction(id, key)` | change a setting or press an action button, as the Mod options window does |
| `h.log()` | `modloader.log` |
| `checkSyntax(text)` | is a patched bundle still valid JavaScript (`node --check`, nothing runs) |
| `findGameDir()` | the game's `resources/app`, from `ANYWHERE_GAME_DIR` or the Steam default |

Against your real install, `createHarness({ gameDir: findGameDir(), copyMods: ... })` checks
that your patches still fit the current game build, which is what breaks after an update.

## This repository's suites

- `test/unit`: the pure parts (version ranges, ordering, hooks, patch engine, dependency
  resolution), straight from the TypeScript sources.
- `test/blackbox`: the built `dist/modloader.js` through the test kit, only through what a mod
  or the game can see.
- `test/compat`: your installed game and installed mods (copied); skipped when the game is not
  found. Run alone with `npm run test:compat`.

Values made inside the page (arrays, objects) belong to jsdom's realm and fail
`assert.deepStrictEqual` against Node values; compare `JSON.parse(page.eval('JSON.stringify(...)'))`.

Limits: jsdom is not Chromium (no layout, no `import()`, so `api.files.import` runs modules in
Node from the mod folder; no `localStorage` on the game's `file://` page, so the Mod problems
window shows every time), and the fake Electron covers what the loader uses. The game's own code is only run in
the page when you ask for it (`runBundle`), and running the real bundle in jsdom is not
supported.
