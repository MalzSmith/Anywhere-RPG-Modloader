// Builds the two drop-in files into dist/: modloader.js (main process + preload, with the
// page runtime embedded as source text) and steamworks.js (the injector).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// CI sets MODLOADER_VERSION to the release's full version (see scripts/next-version.mjs).
const version = process.env.MODLOADER_VERSION || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });

const page = await build({
  entryPoints: [path.join(root, 'src/page/entry.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: '__amlPage',
  target: 'chrome120',
  charset: 'utf8',
});
// The preload runs this text as a function body with (payload, bridgeKey) in scope.
const pageRuntime = `${page.outputFiles[0].text}\nreturn __amlPage.start(payload, bridgeKey);`;

await build({
  entryPoints: [path.join(root, 'src/entry.cts')],
  bundle: true,
  outfile: path.join(dist, 'modloader.js'),
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['electron'],
  charset: 'utf8',
  banner: { js: `'use strict';\n// Anywhere RPG mod loader ${version}. AGPL-3.0-or-later with the mod exception (LICENSE-EXCEPTION.md). Built file; the sources are in src/.` },
  define: { __VERSION__: JSON.stringify(version), __PAGE_RUNTIME__: JSON.stringify(pageRuntime) },
});

fs.copyFileSync(path.join(root, 'src/steamworks.js'), path.join(dist, 'steamworks.js'));
// The repo is "type": "module"; the built files are CommonJS, as the game loads them.
fs.writeFileSync(path.join(dist, 'package.json'), '{ "type": "commonjs" }\n');
console.log(`built dist/modloader.js and dist/steamworks.js (${version})`);
