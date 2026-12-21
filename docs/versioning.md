# Versioning and compatibility

The loader follows semantic versioning, and the promise is about the mod API. Before 1.0,
the second number plays the role of the major version: 0.4.x releases only fix things,
and 0.5 may change the API. 1.0 makes the 0.4 API stable, so a 1.x loader also loads mods
that declare `"loader": "^0.4"`.

- **Patch** (1.0.x): fixes only.
- **Minor** (1.x.0): additions only. A mod written for 1.2 runs on every later 1.x.
- **Major** (2.0.0): may remove or change things. Deprecated features keep working, with a
  warning in the log, until the next major version.

What the promise covers is exactly [`types/index.d.ts`](../types/index.d.ts) and the
`mod-info.json` fields in [`schema/mod-info.schema.json`](../schema/mod-info.schema.json).
Not covered: `api.unsafe` (raw Electron), `api.experimental` (may change in any minor), and
anything not in those files.

## How releases get their version

Releases are made from GitHub (Actions → release → Run workflow), from the newest commit
on `main`. `package.json` holds only the series (`1.2.0` means "the 1.2 series"); the
release gets the next free patch number in that series from the git tags (`v1.2.0`,
`v1.2.1`, ...), so nobody edits patch numbers and a version is never reused.
`npm run next-version` prints the number the next release gets.

Every release needs a section for its exact version in `CHANGELOG.md` (`## 1.2.1`), listing
what that release changes; it becomes the release notes, and the release fails without it.

To start a new series, change `package.json` to `1.3.0` (or `2.0.0`) in the commit that
needs it, and run `npm run api:lock` if the API changed. CI refuses a series older than one
already released.

## How it is enforced

`types/api-lock.json` stores a fingerprint of `types/index.d.ts` (comments and formatting
ignored) together with the version that published it. `npm run api:check` (part of
`npm run check` and CI) fails when the API changed but the version's major.minor did not.
After bumping, `npm run api:lock` records the new API. The loader's sources are typechecked
against the same file, so the implementation cannot drift from it either.

## For mods

- Declare the loader range you need: `"loader": "^1.3"` if you use something added in 1.3.
- Give your mod a `version`, and bump it the same way if other mods build on yours: they
  can require `{ "id": "your-mod", "version": "^2.0" }`.
- `modloader-compat.json` in the userData folder records, per game build, which patch
  groups applied, which helps when a game update breaks something.
