import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boot, problemsOf, v1 } from './helpers.mjs';

test('register runs for every mod first, then start in dependency order; start results become exports', async t => {
  const h = await boot(t, {
    mods: {
      app: v1({ requires: [{ id: 'lib', version: '^1' }] }, {
        'main.js': `const seen = [];
          module.exports = {
            register(api) { seen.push('app:register', 'lib exports at register: ' + JSON.stringify(api.mods.get('lib'))); },
            async start(api) { const lib = await api.mods.ready('lib'); seen.push('app:start ' + lib.answer); return { seen }; },
          };`,
      }),
      lib: v1({}, {
        'main.js': `module.exports = {
          register(api) { return { early: true }; },
          async start(api) { await new Promise(r => setTimeout(r, 20)); return { answer: 42 }; },
        };`,
      }),
    },
    enabled: ['app', 'lib'],
  });
  assert.deepEqual(problemsOf(h), []);
  assert.equal(h.status().mods.find(m => m.id === 'app').status, 'started');
  const log = h.log();
  assert.ok(log.indexOf('registered lib') < log.indexOf('registered app'), 'lib registers before app');
});

test('exports and mods.ready across mods', async t => {
  const h = await boot(t, {
    mods: {
      lib: v1({}, { 'main.js': `module.exports = { async start() { return { add: (a, b) => a + b }; } };` }),
      app: v1({ requires: ['lib'] }, { 'main.js': `module.exports = { async start(api) { api.log('sum=' + (await api.mods.ready('lib')).add(2, 3)); } };` }),
    },
  });
  assert.match(h.log(), /\[app\] sum=5/);
});

test('a start() that never finishes times out; its dependents are skipped and everything it registered removed', async t => {
  const h = await boot(t, {
    startTimeout: 100,
    mods: {
      slow: v1({}, { 'main.js': `module.exports = {
        register(api) { api.ipc.wrap('game:x', (e, a, next) => 'hijacked'); api.ipc.handle('ping', () => 'pong'); },
        start(api) {
          // Still running after the timeout: it must not be able to take over a channel then.
          setTimeout(() => { try { api.ipc.wrap('game:x', () => 'late'); } catch (e) { globalThis.__slowLate = e.message; } }, 150);
          return new Promise(() => {});
        },
      };` }),
      dependent: v1({ requires: ['slow'] }, { 'main.js': `module.exports = { start(api) { api.log('should not start'); } };` }),
    },
  });
  h.game.handle('game:x', () => 'game');
  assert.deepEqual(problemsOf(h), ['slow: start failed: start() did not finish within 0.1 s', 'dependent: needs: slow (failed to load)']);
  assert.doesNotMatch(h.log(), /should not start/);
  assert.equal(await h.invoke('game:x'), 'game', 'the failed mod\'s middleware is gone');
  await assert.rejects(h.invoke('mod:slow:ping'), /No handler/, 'its own channels are gone');
  await new Promise(r => setTimeout(r, 100));
  assert.equal(globalThis.__slowLate, 'slow failed to load, so its api no longer works');
  assert.equal(await h.invoke('game:x'), 'game');
});

test('a mod-info.json that is not valid JSON is a problem, and the mod does not run', async t => {
  const h = await boot(t, { mods: { broken: { 'mod-info.json': '{ "loader": "^9.0", ', 'main.js': `module.exports = api => api.log('ran anyway');` } } });
  assert.match(problemsOf(h)[0], /^broken: mod-info\.json is not valid JSON/);
  assert.doesNotMatch(h.log(), /ran anyway/);
});

test('api.mods: has() is true from register on; get() and ready() give null until there are exports', async t => {
  const h = await boot(t, {
    mods: {
      lib: v1({}, { 'main.js': `module.exports = { async start() { await new Promise(r => setTimeout(r, 20)); return { n: 1 }; } };` }),
      quiet: v1({}, { 'main.js': `module.exports = { start() {} };` }),
      pageOnly: v1({}, { 'renderer.js': `return { page: true };` }),
      app: v1({ requires: [{ id: 'lib', optional: true }] }, { 'main.js': `module.exports = {
        register(api) { api.log('register: has=' + api.mods.has('lib') + ' get=' + JSON.stringify(api.mods.get('lib'))); },
        async start(api) {
          api.log('start: ready=' + JSON.stringify(await api.mods.ready('lib')) + ' quiet=' + JSON.stringify(await api.mods.ready('quiet'))
            + ' pageOnly=' + JSON.stringify(await api.mods.ready('pageOnly')) + ' absent=' + JSON.stringify(await api.mods.ready('absent')) + ' has(absent)=' + api.mods.has('absent'));
        },
      };` }),
    },
  });
  assert.deepEqual(problemsOf(h), []);
  assert.match(h.log(), /register: has=true get=null/);
  assert.match(h.log(), /start: ready=\{"n":1\} quiet=null pageOnly=null absent=null has\(absent\)=false/);
});

test('a register() that throws fails only that mod, and dependents are skipped', async t => {
  const h = await boot(t, {
    mods: {
      broken: v1({}, { 'main.js': `module.exports = { register() { throw new Error('nope'); } };` }),
      fine: v1({}, { 'main.js': `module.exports = { start(api) { api.log('fine started'); } };` }),
      dependent: v1({ requires: ['broken'] }, { 'main.js': `module.exports = () => {};` }),
    },
  });
  assert.deepEqual(problemsOf(h), ['broken: main.js failed: nope', 'dependent: needs: broken (failed to load)']);
  assert.match(h.log(), /fine started/);
});

test('ES module main files work, with default or named exports', async t => {
  const h = await boot(t, {
    mods: {
      named: v1({}, { 'main.mjs': `export function register(api) { api.log('named register'); } export async function start() { return { kind: 'named' }; }` }),
      def: v1({}, { 'main.mjs': `import path from 'node:path'; export default { start: api => ({ base: path.basename(api.dir) }) };` }),
      tla: v1({}, { 'main.mjs': `await Promise.resolve(); export default () => {};` }),
    },
  });
  assert.match(h.log(), /named register/);
  assert.deepEqual(h.loader.status().mods.find(m => m.id === 'def').status, 'started');
  assert.deepEqual(problemsOf(h), ['tla: main.mjs failed: main.mjs uses top-level await, which the main process cannot wait for; move that code into start()']);
});

test('mod-info.json: loader range, version ranges, data-only and optional dependencies', async t => {
  const h = await boot(t, {
    mods: {
      future: v1({ loader: '^2.0' }, { 'main.js': `module.exports = () => {};` }),
      pack: { 'mod-info.json': { title: 'Content pack', version: '2.1.0' }, 'items.json': {} },
      usesPack: v1({ requires: [{ id: 'pack', version: '^2' }, { id: 'notInstalled', optional: true }] }, { 'main.js': `module.exports = api => api.log('pack ok');` }),
      wantsOldPack: v1({ requires: [{ id: 'pack', version: '^1' }] }, { 'main.js': `module.exports = () => {};` }),
      badRange: v1({ requires: [{ id: 'pack', version: 'soon' }] }, { 'main.js': `module.exports = () => {};` }),
    },
  });
  assert.deepEqual(problemsOf(h).sort(), [
    'badRange: "requires": version range of pack is not valid: soon',
    `future: needs mod loader ^2.0, this is ${h.loader.version}`,
    'wantsOldPack: needs: pack ^1 (installed: 2.1.0)',
  ]);
  assert.match(h.log(), /pack ok/);
});

test('mods that are not enabled are not loaded', async t => {
  const h = await boot(t, { mods: { off: v1({}, { 'main.js': `module.exports = api => api.log('loaded!');` }) }, enabled: [] });
  assert.doesNotMatch(h.log(), /loaded!/);
});

test('api.on ready/quit and their errors are logged, not thrown', async t => {
  const h = await boot(t, {
    mods: { m: v1({}, { 'main.js': `module.exports = api => { api.on('ready', () => api.log('ready!')); api.on('quit', async () => { throw new Error('quit failed'); }); };` }) },
  });
  h.quit();
  await new Promise(r => setTimeout(r, 10));
  assert.match(h.log(), /ready!/);
  assert.match(h.log(), /\[m\] ERROR quit handler failed: Error: quit failed/);
});

test('the v1 api object is frozen', async t => {
  const h = await boot(t, {
    mods: { m: v1({}, { 'main.js': `module.exports = api => { api.log = null; api.config = null; api.log('still intact: ' + typeof api.config.get); api.exports.ok = 1; };` }) },
  });
  assert.match(h.log(), /still intact: function/);
});

test('register() must be synchronous; exports come only from what start() returns', async t => {
  const h = await boot(t, {
    mods: {
      slow: v1({}, { 'main.js': `module.exports = { async register() {} };` }),
      ok: v1({}, { 'main.js': `module.exports = { register() { return { ignored: true }; }, start: () => ({ fine: true }) };` }),
    },
  });
  assert.deepEqual(problemsOf(h), ['slow: main.js failed: register() must be synchronous; do async work in start()']);
  assert.deepEqual(h.exports('ok'), { fine: true });
});
