# Porting a modified game bundle

Before the loader existed, the only way to change the game's code was to edit the bundle
(the game's one large JavaScript file, see [background.md](background.md)) and have players
copy the edited file over the original. Mods made that way are called forks here. That works, but:

- each game update needs a new copy, and players must match it to their exact build;
- two such packs cannot be combined, so add-ons ship "combined" bundles and reinstalling
  one undoes the other;
- an outdated copy can break the game instead of just turning the mod off.

The loader applies the same changes in memory, as edits to whatever bundle the player has.

## Step 1: generate a mod from the fork

```
node tools/fork-to-mod.mjs <stock bundle> <modified bundle> <output folder> [mod id]
```

It diffs the two, writes one patch group of literal edits (each anchor grown until it is
unique), and verifies that the edits turn the stock bundle into the modified one exactly.
Copy the output folder into the mods folder next to the pack's other mods, and add it to
their `requires`.

Measured on a large real modpack: 667 edits, generated in about 3 seconds, reproducing its
5 MB bundle byte for byte, and combinable with other mods' patches. Applying them takes about
2 seconds the first time after a game or mod update; after that the result comes from the
cache.

At this point nothing is gained in robustness (the anchors are literal, so the port still
only fits one build), but the pack now composes with other mods, and on a mismatched build
it turns itself off instead of breaking the game.

## Step 2: split by feature

Move edits into one group per feature (`api.patch.group('scene-feed', ...)`), so a game
update only turns off what it actually broke. Each group shows up separately in Mod options
and in `modloader-compat.json`.

Things that go wrong when a split is done by hand or by a script, and how to check for them:

- **A change spans several edits.** One edit opens a bracket and the next closes it; put in
  different groups, turning one mod off leaves a syntax error. Every combination you allow
  must still parse (`checkSyntax` from the test kit).
- **A variable crosses groups.** An edit declares a local (`const total = ...`) that an edit
  in another group uses. That parses fine and throws a `ReferenceError` only when the code
  runs. Run a scope analysis (for example `eslint-scope`) on the result with each mod turned
  off, and compare the names that are used but never declared with those of the stock bundle.
- **Anchors stop being unique.** An anchor that was unique in the fork's order of edits can
  match twice once some edits live in other groups. Groups apply in load order (a mod's
  dependencies first), so make each anchor unique in the text it will meet at that point.
- **Code appended in one block.** Forks often add their new functions as one long block.
  Split it per top-level statement, and let the shared group insert a placeholder comment
  where each mod's statement goes; each mod then replaces its own placeholder, which keeps
  the original order.

With all mods enabled, the result should be byte for byte the fork's bundle; the test kit's
`fetch()` gives you the patched text to compare.

## Step 3: survive updates

Literal anchors contain minified names, which change with each build. Suppose an edit
adds a parameter to `function q(a,b){log.push("turn",a)` (an invented example). On the next
build the same function may be called `z`. Anchor on what the minifier keeps (the string
`"turn"`, the property `push`) and capture the names instead:

```js
{ find: /function (\w+)\((\w+),(\w+)\)\{(\w+)\.push\("turn"/, replace: 'function $1($2,$3,extra){$4.push("turn"' }
```

## Step 4: move code out of the bundle

Code a fork adds as new functions inside the bundle can move into the mod as ES modules
(`api.files.import('lib/feature.mjs')`) or `renderer.js`. Splices that call those functions
become `api.patch.hookExpr(...)` calls to named hooks, so add-ons can extend the pack through
the hooks instead of editing its files.

## Replaced data files

A replaced prompt or config file (for example under `resources/config/default/prompts/`)
is read through the game's `readConfigAsset` IPC channel; serve your version from the mod
folder with `api.ipc.wrapHandle('readConfigAsset', ...)` instead of replacing the file.
