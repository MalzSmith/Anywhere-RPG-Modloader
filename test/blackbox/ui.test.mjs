import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boot, v1 } from './helpers.mjs';

test('the menu gets a Mod options button that opens tabs and shows problems found after load', async t => {
  const h = await boot(t, {
    bundle: 'x()',
    mods: {
      m: v1({ title: 'My Mod' }, { 'main.js': `module.exports = api => { api.config.define({ options: [{ key: 'on', default: true, label: 'Enabled' }] }); api.patch.group('g', { edits: [{ find: 'gone', replace: '' }] }); };` }),
    },
  });
  await h.fetch(h.loader.game.bundle);
  const page = await h.openPage({ menu: true });
  await page.tick(30);
  const btn = page.document.querySelector('.menu-buttons .ml-menu-btn');
  assert.ok(btn, 'button added');
  assert.equal(btn.nextElementSibling.textContent, 'Quit', 'placed before the last entry');
  btn.click();
  await page.tick(30);
  assert.equal(page.document.querySelector('.ml-tab').textContent, 'My Mod');
  assert.equal(page.document.querySelector('.ml-row .ml-label span').textContent, 'Enabled');
  assert.doesNotMatch(page.document.querySelector('.ml-modal').textContent, /null|undefined/, 'a mod without a description shows none');
  assert.match(page.document.querySelector('.ml-problems').textContent, /My Mod: patch "g" did not apply/);
  page.window.dispatchEvent(new page.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(page.document.querySelector('.ml-backdrop'), null);
});

