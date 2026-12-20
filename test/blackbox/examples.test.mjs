import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { boot, problemsOf } from './helpers.mjs';

const examples = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples');
const BUNDLE = 'window.greet = function (name) { return ["Hello, "+name]; };';

test('the examples work together as documented', async t => {
  const h = await boot(t, { bundle: BUNDLE, copyMods: { from: examples, ids: ['greeting-hooks', 'greeting-extra'] } });
  const page = await h.openPage({ runBundle: true });
  assert.deepEqual(problemsOf(h), []);
  assert.equal(page.eval('JSON.stringify(greet("Ada"))'), '["Hello, Ada","Nice weather today."]');
  await h.invoke('modloader:config:set', 'greeting-extra', 'line', 'Changed.');
  assert.equal(page.eval('JSON.stringify(greet("Ada"))'), '["Hello, Ada","Changed."]');
});

test('the provider reports a missing anchor instead of breaking the game', async t => {
  const h = await boot(t, { bundle: 'window.greet = n => "hi";', copyMods: { from: examples, ids: ['greeting-hooks', 'greeting-extra'] } });
  const page = await h.openPage();
  await h.fetch(h.loader.game.bundle);
  assert.match(h.log(), /\[greeting-hooks\] WARN greeting lines are off on game build test/);
  const status = page.eval('AnywhereModLoader.hooks.status("greeting.lines")');
  assert.equal(status.available, false);
  assert.match(status.reason, /patch group "greeting-lines" failed/);
  const later = await h.openPage();
  assert.equal(later.eval('AnywhereModLoader.hooks.status("greeting.lines").available'), false, 'pages opened later know it too');
});
