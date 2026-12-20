# Mod exception

Additional permission under section 7 of the GNU Affero General Public License, version 3.

The Anywhere RPG mod loader ("the Mod Loader") is licensed under the GNU Affero General
Public License, version 3 or (at your option) any later version, with the following
additional permissions granted by its copyright holders:

1. **Mods may use any license.** You may create, use and convey Mods under terms of your
   choice, including proprietary terms, regardless of the license of the Mod Loader. A
   "Mod" is a work that is loaded by the Mod Loader or that interacts with it only through
   the Mod Interface, and that does not include the Mod Loader's source or object code
   beyond what is needed to use the Mod Interface (for example, copies of the type
   declarations in `types/index.d.ts` or of `schema/mod-info.schema.json`).

2. **The game and mods are not covered.** You may run and convey the Mod Loader together
   with Anywhere RPG and with any Mods. The license of the Mod Loader does not apply to the
   game or to the Mods because of that combination.

3. **Testing.** You may use the test kit (`testkit/`) to test Mods; doing so does not make
   the Mods or their tests subject to the license of the Mod Loader.

The "Mod Interface" means: the files `types/index.d.ts` and `schema/mod-info.schema.json`;
the test kit; the objects, hooks and IPC channels that the Mod Loader provides to Mods; and
the patching facilities through which Mods change the game's code as it loads.

The files in `types/`, `schema/`, `testkit/` and `examples/` are also available under the
MIT license (`LICENSE.MIT`).

This exception does not change the license of the Mod Loader itself: the Mod Loader, and
any modified version of it, remain under the GNU Affero General Public License. If you
modify the Mod Loader, you may extend this exception to your version, but you are not
obliged to; if you do not, delete this exception from your version.
