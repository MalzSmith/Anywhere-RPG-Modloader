import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { boot, v1 } from './helpers.mjs';

const schema = `{ title: 'Settings', options: [
  { key: 'speed', type: 'number', default: 1, min: 0, max: 5 },
  { key: 'mode', type: 'select', choices: ['a', 'b'], default: 'a' },
  { key: 'reset', type: 'action', label: 'Do it', run: () => 'done!' },
] }`;

test('values are coerced, persisted outside the mods folder and default values are not stored', async t => {
  const h = await boot(t, { mods: { m: v1({}, { 'main.js': `module.exports = api => { api.config.define(${schema}); api.config.onChange((k, v) => api.log('changed', k, v)); };` }) } });
  assert.equal(await h.invoke('modloader:config:set', 'm', 'speed', '9'), 5);
  await h.invoke('modloader:config:set', 'm', 'mode', 'a');
  const stored = JSON.parse(fs.readFileSync(path.join(h.paths.userData, 'mod-config', 'm.json'), 'utf8'));
  assert.deepEqual(stored, { speed: 5 });
  assert.match(h.log(), /changed speed 5/);
  assert.deepEqual(await h.invoke('modloader:config:action', 'm', 'reset'), { ok: true, message: 'done!' });
});

test('the page sees the schema and live changes', async t => {
  const h = await boot(t, {
    mods: { m: v1({}, { 'main.js': `module.exports = api => api.config.define(${schema});`, 'renderer.js': `api.config.onChange((k, v) => { window.lastChange = k + '=' + v; }); window.initial = api.config.get('speed');` }) },
  });
  const page = await h.openPage();
  assert.equal(page.eval('window.initial'), 1);
  await h.invoke('modloader:config:set', 'm', 'speed', 3);
  assert.equal(page.eval('window.lastChange'), 'speed=3');
});

test('config ids from the page must name a loaded mod, so no file outside mod-config can be written', async t => {
  const h = await boot(t, { mods: { m: v1({}, { 'main.js': `module.exports = () => {};` }) } });
  await assert.rejects(h.invoke('modloader:config:set', '../../escape', 'k', 1), /unknown mod/);
  await assert.rejects(h.invoke('modloader:config:reset', 'notLoaded'), /unknown mod/);
  assert.equal(fs.existsSync(path.join(h.paths.root, 'escape.json')), false);
});
