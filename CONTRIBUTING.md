# Contributing

Bug reports, ideas and pull requests are welcome.

## Licensing of contributions

By submitting a contribution (a pull request, patch or other code), you agree that it is
licensed under the same terms as the files it changes or adds:

- in the loader: the GNU Affero General Public License, version 3 or (at your option) any
  later version, **together with the additional permissions in
  [LICENSE-EXCEPTION.md](LICENSE-EXCEPTION.md)**, which you grant as a copyright holder of
  your contribution;
- in `types/`, `schema/`, `testkit/` and `examples/`: additionally the MIT license
  ([LICENSE.MIT](LICENSE.MIT)).

You also confirm that you have the right to contribute it under these terms. You keep the
copyright to your contribution.

This keeps the promise in the README true for all code in this repository, not only the
original author's: mods may use any license.

## Before opening a pull request

- Run `npm run check` (type check, tests and the API check). No test may start the game.
- If your change is visible to players or mod authors, describe it in `CHANGELOG.md` under
  the section for the next version (`npm run next-version` prints it).
- Keep the change small and focused; less code is preferred over more.
