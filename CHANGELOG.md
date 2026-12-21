# Changelog

One section per release, with only what that release changes; it becomes the release notes.
A release fails without a section for its version: `npm run next-version` prints the number.

## 0.4.2

- The loader is now licensed under the LGPL-3.0-or-later, a standard license that lets mods
  use any license, in place of the AGPL with a custom mod exception. The mod API files stay
  MIT as well.

## 0.4.1

- A mod that fails, even after a `start()` timeout, is now removed completely: its `api`
  stops working, its own IPC channels and settings listeners are removed, and open game
  pages drop its page part too.
- A `mod-info.json` that is not valid JSON is reported as a problem, and the mod does not run.
- `api.mods` works the same in the main process and the page: `get()` and `ready()` give
  `null` until a mod has started and has exports; `has()` is true from the start.
- Works on Node 22 again (for building the loader and the test kit).

## 0.4.0

First public release.

- **Install:** copy two files into the game's folder; the game's own files are not changed.
  Mods go in `mods/` in the game's user data folder and are turned on in the game's mod list.
- **Mod options:** an in-game window with each mod's settings, declared by the mod
  (switches, choices, numbers, text, buttons), and a list of load problems.
- **Patch groups:** edits to the game's code that apply together or not at all. A group that
  no longer fits after a game update is switched off and reported; results are recorded per
  game build in `modloader-compat.json` and cached between starts.
- **Conflicts:** when one mod's edits break another's, the report names both mods.
- **Problems window:** opens after start when something is wrong, with a copyable report.
- **Hooks:** named extension points (action, filter, around) that several mods can define
  and extend, with priority and ordering; patched game code can call them.
- **Game channels:** mods can wrap the game's IPC channels as middleware, and talk between
  their main-process and page halves in both directions.
- **Mods:** a `mod-info.json` with version, loader range and dependencies (with version
  ranges, optional ones too); `register` and async `start` in the main process, an async
  page script, and exports other mods can use. ES modules are supported.
- **Mod files:** served at a URL the game's page can load: modules (with relative imports),
  images, audio, JSON.
- **Typed API** (`types/index.d.ts`) and a JSON schema for `mod-info.json`.
- **Test kit:** runs the real loader and mods without the game, for automated tests.
- `tools/fork-to-mod.mjs` turns a modified copy of the game's bundle into a mod.
