# Anywhere RPG mod loader

Anywhere RPG can list mods under Options → Mods, but it does not run code from them; this
loader adds that. Mods can patch the game's code as it loads (the files on disk stay untouched), hook
into each other through named hooks, wrap the game's IPC, add settings to a Mod options
window, and depend on each other by version.

## Installing (players)

1. Download `anywhere-rpg-modloader-<version>.zip` from the releases.
2. Find the game's install folder. In Steam: right-click Anywhere RPG → Manage → Browse
   local files.
3. Go to `resources\app\dist-electron\` and create a `node_modules` folder there if it does
   not exist.
4. Copy `modloader.js` and `steamworks.js` from the zip into
   `resources\app\dist-electron\node_modules\`, as plain files.
5. Start the game. The loader writes `%APPDATA%\Anywhere RPG\modloader.log`; if that file
   exists, the loader is running.

The game files are not modified, so deleting those two files uninstalls the loader. A game
update may remove them; if your mods stop working after an update, copy them in again.

**Installing a mod:** copy its folder into `%APPDATA%\Anywhere RPG\mods\` (so you get
`mods\<mod>\mod-info.json`), enable it under Options → Mods and restart. Mods with settings
show up under **Mod options** in the main menu and the pause menu, together with any
problems (a mod that failed, a patch that no longer fits the current game build, or two mods
that change the same game code). When something is wrong, a **Mod problems** window opens
shortly after the game starts; it shows again only when the problems change, and its
**Copy report** button copies the details to send to a mod's author. `modloader.log` has the details, and `modloader.prev.log` the previous session's.

Mods run with the same rights as the game: only install mods you trust.

## For mod authors

- [Background](docs/background.md): how the game is put together and what the terms below
  mean. Start here if you are new.
- [Writing mods](docs/writing-mods.md): the mod folder, `register`/`start`, patches,
  hooks, IPC, settings, page scripts.
- [Porting a modified game bundle](docs/porting-a-fork.md): turning a modpack that ships a
  replaced game file into a loader mod, with `tools/fork-to-mod.mjs`.
- [Testing without the game](docs/testing.md): the headless test kit.
- [Versioning and compatibility](docs/versioning.md): what each version promises.
- [`types/index.d.ts`](types/index.d.ts) is the complete API, and
  [`examples/`](examples/) has a working provider/consumer pair.

## Developing the loader

Needs Node 22.18 or newer. The loader is written in TypeScript and built into the same two
drop-in files.

```
npm install
npm run build        # dist/modloader.js and dist/steamworks.js
npm test             # unit and black-box tests, plus compat tests if the game is installed
npm run check        # typecheck + tests + public API lock
npm run release      # release/anywhere-rpg-modloader-<version>.zip
```

**Releasing:** in GitHub, open Actions → release → Run workflow. It runs every check on
the newest commit of `main`, gives it the next version, tags it and publishes the zip as a
GitHub release. Before releasing, add a section for that version to `CHANGELOG.md`
(`npm run next-version` prints the number); it becomes the release notes, and the release
fails without it. Nobody types the version:
`MAJOR.MINOR` comes from `package.json`, and `PATCH` counts up by itself. Bump `MINOR` in
`package.json` when you add to the mod API (CI fails if `types/index.d.ts` changed
without it) and `MAJOR` for breaking changes; see [docs/versioning.md](docs/versioning.md).
Every push also gets a test build, attached to its CI run.

No test starts the game or makes AI requests. See [docs/architecture.md](docs/architecture.md)
for how the code is laid out.

## License

Copyright (C) 2026 MalzSmith

- **The loader** is licensed under the GNU Affero General Public License, version 3 or
  (at your option) any later version ([LICENSE](LICENSE)). Changes to the loader itself
  stay open.
- **Mods can use any license**, open or closed. [LICENSE-EXCEPTION.md](LICENSE-EXCEPTION.md)
  is an additional permission under the AGPL that says so for mods that use the loader
  through its mod API, and for the game itself.
- **The mod API files are also MIT** ([LICENSE.MIT](LICENSE.MIT)), so mod projects can copy
  and depend on them freely: `types/`, `schema/`, `testkit/` and `examples/`.

Contributions are accepted under the same terms, mod exception included; see
[CONTRIBUTING.md](CONTRIBUTING.md).
