import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSyntax } from '../../testkit/index.mjs';
import { boot } from './helpers.mjs';

const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tools', 'fork-to-mod.mjs');

// Repeated statements (so anchors need context), a template string with real line breaks,
// replacements, insertions and an append at the end.
const STOCK = 'function a(){x();x();return `line\none`;}function b(){x();y();}function c(){x();}';
const FORK = 'function a(){x();hook(1);x();return `line\nONE`;}function b(){x();y(2);}function extra(){}function c(){x();}tail();';

test('fork-to-mod turns a modified bundle into a mod that reproduces it through the loader', async t => {
  const h = await boot(t, { bundle: STOCK });
  const dir = path.join(h.paths.root, 'work');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'stock.js'), STOCK);
  fs.writeFileSync(path.join(dir, 'fork.js'), FORK);
  const r = spawnSync(process.execPath, [tool, path.join(dir, 'stock.js'), path.join(dir, 'fork.js'), path.join(h.paths.mods, 'ported')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /verified/);

  const ported = await boot(t, { bundle: STOCK, copyMods: { from: h.paths.mods, ids: ['ported'] } });
  const { text } = await ported.fetch(ported.loader.game.bundle);
  assert.equal(text, FORK);
  assert.ok(checkSyntax(text).ok);

  // On another build the literal anchors miss: the whole port turns off, the game file is served unchanged.
  const other = await boot(t, { bundle: STOCK.replace('y();', 'z();'), copyMods: { from: h.paths.mods, ids: ['ported'] } });
  assert.equal((await other.fetch(other.loader.game.bundle)).text, STOCK.replace('y();', 'z();'));
  assert.equal(other.status().patches[0].status, 'failed');
});
