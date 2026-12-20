// Compatibility check against a real install: the installed game's files (read-only) and
// your installed mods (copied to a temp folder). Nothing is started, nothing is sent
// anywhere. Skipped when the game is not found. Point it elsewhere with ANYWHERE_GAME_DIR
// (the game's resources/app folder) and ANYWHERE_MODS_DIR.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkSyntax, createHarness, findGameDir } from '../../testkit/index.mjs';

const gameDir = findGameDir();
const modsDir = process.env.ANYWHERE_MODS_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'Anywhere RPG', 'mods');
const codeMods = fs.existsSync(modsDir)
  ? fs.readdirSync(modsDir).filter(id => ['main.js', 'main.mjs', 'main.cjs', 'renderer.js'].some(f => fs.existsSync(path.join(modsDir, id, f))))
  : [];
const skip = !gameDir ? 'game not found (set ANYWHERE_GAME_DIR)' : false;

test('the loader starts on the real game build and finds its bundle', { skip }, async t => {
  const h = await createHarness({ gameDir });
  t.after(() => h.close());
  await h.ready();
  t.diagnostic(`game build ${h.loader.game.build}, bundle ${h.loader.game.bundle}`);
  assert.ok(h.loader.game.build, 'build detected from index.html');
  assert.ok(fs.existsSync(path.join(gameDir, h.loader.game.bundle)));
});

test('installed code mods load and patch the real bundle into valid JavaScript', { skip: skip || (!codeMods.length && 'no code mods installed') }, async t => {
  const h = await createHarness({ gameDir, copyMods: { from: modsDir, ids: codeMods } });
  t.after(() => h.close());
  await h.ready();
  const { text } = await h.fetch(h.loader.game.bundle);
  const page = await h.openPage({ menu: true });
  await page.tick(50);
  const problems = [...h.status().problems, ...Array.from(page.loader.problems)];
  for (const p of problems) t.diagnostic(`problem: ${p.id}: ${p.message}`);
  // Legacy mods report their own anchor misses only in the log.
  for (const line of h.log().split('\n').filter(l => /not found|skipped|failed/i.test(l))) t.diagnostic(line);
  const syntax = checkSyntax(text);
  assert.ok(syntax.ok, `patched bundle is not valid JavaScript:\n${syntax.error}`);
  assert.deepEqual(problems.map(p => `${p.id}: ${p.message}`), []);
});
