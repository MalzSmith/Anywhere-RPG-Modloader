# Changelog

One section per version series (`## 0.4` covers 0.4.0, 0.4.1, ...). The section's text is
used as the release notes.

## 0.4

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
