import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHarness } from '../../testkit/index.mjs';
import { boot, v1 } from './helpers.mjs';

// A stand-in for the game: a tooltip function the provider patches to call a page hook.
const BUNDLE = 'window.tooltipLines = function (item) { return [item.name]; };\n';

const provider = v1({ title: 'Tooltip hooks' }, {
  'main.js': `module.exports = api => {
    api.patch.group('tooltip', {
      edits: [{ find: 'return [item.name];', replace: 'return [item.name].concat(' + api.patch.hookExpr('action', 'tooltip.lines', 'item') + ');' }],
    });
  };`,
  'renderer.js': `api.hooks.define('tooltip.lines', { type: 'action', description: 'Extra tooltip lines' });`,
});

test('patched game code calls page hooks; handlers run in the requested order', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: {
      provider,
      stats: v1({ requires: ['provider'] }, { 'renderer.js': `api.hooks.on('tooltip.lines', item => 'dmg ' + item.dmg);` }),
      price: v1({ requires: ['provider'] }, { 'renderer.js': `api.hooks.on('tooltip.lines', () => 'price 5', { before: 'stats' });` }),
    },
  });
  const page = await h.openPage({ runBundle: true });
  assert.equal(page.eval('JSON.stringify(tooltipLines({ name: "Sword", dmg: 3 }))'), '["Sword","price 5","dmg 3"]');
  const status = page.eval('JSON.stringify(AnywhereModLoader.hooks.status("tooltip.lines"))');
  assert.deepEqual(JSON.parse(status), { name: 'tooltip.lines', defined: true, owner: 'provider', type: 'action', description: 'Extra tooltip lines', handlers: ['price', 'stats'], available: true });
});

test('a renderer script that throws loses its handlers; dependents are skipped; the game keeps working', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: {
      provider,
      broken: v1({}, { 'renderer.js': `api.hooks.on('tooltip.lines', () => 'from broken'); throw new Error('oops');` }),
      needsBroken: v1({ requires: ['broken'] }, { 'renderer.js': `api.hooks.on('tooltip.lines', () => 'from dependent');` }),
    },
  });
  const page = await h.openPage({ runBundle: true });
  assert.equal(page.eval('JSON.stringify(tooltipLines({ name: "Axe" }))'), '["Axe"]');
  await page.tick(10);
  assert.deepEqual(h.status().problems.map(p => `${p.id}: ${p.message}`), ['broken: renderer.js failed: oops', 'needsBroken: needs: broken (failed to load)']);
  assert.match(h.log(), /\[broken:renderer\] ERROR renderer.js failed/);
});

test('patched code still works when the page runtime is missing', async t => {
  const h = await boot(t, { bundle: BUNDLE, mods: { provider } });
  const { text } = await h.fetch(h.loader.game.bundle);
  const fn = new Function('window', `${text}; return window.tooltipLines;`)({});
  assert.deepEqual(fn({ name: 'Bow' }), ['Bow']);
});

test('the page global cannot be replaced or modified', async t => {
  const h = await boot(t, { mods: { provider } });
  const page = await h.openPage();
  page.eval('window.AnywhereModLoader = null; try { AnywhereModLoader.hooks.filter = null } catch {}');
  assert.equal(page.eval('typeof AnywhereModLoader.hooks.filter'), 'function');
});

test('page api: async scripts, mods.ready, exports and ipc to the own main half', async t => {
  const h = await boot(t, {
    mods: {
      lib: v1({}, {
        'main.js': `module.exports = api => { api.ipc.handle('double', (e, n) => n * 2); };`,
        'renderer.js': `return (async () => ({ doubled: await api.ipc.invoke('double', 21) }))();`,
      }),
      app: v1({ requires: ['lib'] }, { 'renderer.js': `api.mods.ready('lib').then(lib => { window.result = lib.doubled; });` }),
    },
  });
  const page = await h.openPage();
  await page.tick(20);
  assert.equal(page.eval('window.result'), 42);
});

test('the page bridge only reaches mod channels', async t => {
  const h = await boot(t, { mods: { provider } });
  h.game.handle('gameSecret', () => 'secret');
  const page = await h.openPage();
  assert.throws(() => page.eval('__anywhereModLoaderBridge.invoke("gameSecret")'), /channel not allowed/);
});

test('page api.files reads and imports the mod\'s own files, and nothing outside its folder', async t => {
  const h = await boot(t, {
    mods: {
      feature: v1({}, {
        'renderer.js': `window.out = (async () => {
          const prompt = await api.files.read('prompts/hello.txt');
          const mod = await api.files.import('prompts/logic.mjs');
          let escaped = 'blocked';
          try { await api.files.read('../other/secret.txt'); escaped = 'read!'; } catch {}
          return [prompt, mod.double(21), escaped].join(' ');
        })();`,
        'prompts/hello.txt': 'hi',
        'prompts/logic.mjs': 'export const double = n => n * 2;',
      }),
      other: v1({}, { 'secret.txt': 'secret', 'renderer.js': '' }),
    },
  });
  const page = await h.openPage();
  assert.equal(await page.eval('window.out'), 'hi 42 blocked');
});

test('renderer.js may await at the top; main and page talk both ways over the mod\'s channels', async t => {
  const h = await boot(t, {
    mods: {
      m: v1({}, {
        'main.js': `module.exports = { register(api) { api.ipc.on('hello', (e, n) => api.ipc.send('reply', n + 1)); } };`,
        'renderer.js': `
          api.ipc.on('reply', n => { window.reply = n; });
          const text = await api.files.read('note.txt');
          api.ipc.send('hello', 41);
          return { text };`,
        'note.txt': 'hi',
      }),
    },
  });
  const page = await h.openPage();
  await page.tick(30);
  assert.equal(page.eval('window.reply'), 42);
  assert.equal(page.eval('AnywhereModLoader.hooks.status("x").defined'), false);
});

test('mods.ready resolves with null for a mod that is not loaded, and with exports for one that is', async t => {
  const h = await boot(t, {
    mods: {
      lib: v1({}, { 'renderer.js': `return { n: 1 };`, 'main.js': `module.exports = { start: () => ({ main: true }) };` }),
      app: v1({ requires: ['lib', { id: 'absent', optional: true }] }, {
        'renderer.js': `window.got = [await api.mods.ready('lib'), await api.mods.ready('absent'), api.mods.has('lib'), api.mods.has('absent')];`,
      }),
    },
  });
  const page = await h.openPage();
  await page.tick(30);
  assert.deepEqual(JSON.parse(page.eval('JSON.stringify(window.got)')), [{ n: 1 }, null, true, false]);
  assert.deepEqual(h.exports('lib'), { main: true });
});

test('when a mod fails in the main process after the page loaded, the page drops it too', async t => {
  const h = await createHarness({
    bundle: BUNDLE,
    startTimeout: 200,
    mods: {
      provider,
      slow: v1({ requires: ['provider'] }, {
        'main.js': `module.exports = { start() { return new Promise(() => {}); } };`,
        'renderer.js': `api.hooks.on('tooltip.lines', () => 'from slow');
          window.lateCall = () => { try { api.hooks.on('tooltip.lines', () => 'late'); return 'worked'; } catch (e) { return e.message; } };`,
      }),
    },
  });
  t.after(() => h.close());
  h.electron.app._setReady();
  const page = await h.openPage({ runBundle: true });
  assert.equal(page.eval('JSON.stringify(tooltipLines({ name: "Sword" }))'), '["Sword","from slow"]');
  await h.settled();
  assert.equal(page.eval('JSON.stringify(tooltipLines({ name: "Sword" }))'), '["Sword"]');
  assert.equal(page.eval('lateCall()'), 'slow failed to load, so its api no longer works');
});
