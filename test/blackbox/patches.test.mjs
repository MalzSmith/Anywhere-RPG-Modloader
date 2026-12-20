import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { checkSyntax } from '../../testkit/index.mjs';
import { boot, problemsOf, v1 } from './helpers.mjs';

const BUNDLE = 'function greet(n){return "hello "+n}\nfunction farewell(n){return "bye "+n}\n';

test('a patch group applies all its edits or none of them', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: {
      good: v1({}, { 'main.js': `module.exports = api => { api.patch.group('shout', { edits: [{ find: '"hello "+n', replace: '"HELLO "+n' }] }); };` }),
      half: v1({}, { 'main.js': `module.exports = api => { api.patch.group('half', { edits: [{ find: '"bye "+n', replace: '"BYE "+n' }, { find: 'missingAnchor', replace: 'x' }] }); };` }),
    },
  });
  const { text } = await h.fetch('dist/assets/index-test.js');
  assert.match(text, /"HELLO "\+n/);
  assert.match(text, /"bye "\+n/, 'the failed group left no partial edit behind');
  assert.ok(checkSyntax(text).ok);
  const status = h.status().patches.map(p => [p.owner, p.name, p.status]);
  assert.deepEqual(status, [['good', 'shout', 'applied'], ['half', 'half', 'failed']]);
  assert.deepEqual(problemsOf(h), ['half: patch "half" did not apply (dist/assets/index-test.js: edit 2 ("missingAnchor") found 0 matches, expected 1); the game build may have changed']);
});

test('groups see each other\'s output in load order, and other files are served untouched', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    gameFiles: { 'dist/assets/other.js': 'untouched()' },
    mods: {
      first: v1({}, { 'main.js': `module.exports = api => api.patch.group('a', { edits: [{ find: 'hello', replace: 'hi' }] });` }),
      second: v1({ requires: ['first'] }, { 'main.js': `module.exports = api => api.patch.group('b', { edits: [{ find: '"hi "', after: '+"there "' }] });` }),
    },
  });
  assert.match((await h.fetch('dist/assets/index-test.js')).text, /"hi "\+"there "\+n/);
  assert.equal((await h.fetch('dist/assets/other.js')).text, 'untouched()');
});

test('onChange reports the outcome; a failed group marks the hooks it provides unavailable', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: {
      m: v1({}, {
        'main.js': `module.exports = api => {
          api.hooks.define('m.greet', { type: 'filter' });
          const g = api.patch.group('g', { edits: [{ find: 'notThere', replace: '' }], provides: ['m.greet'] });
          g.onChange((status, reason) => api.log('group is ' + status));
        };`,
      }),
    },
  });
  await h.fetch('dist/assets/index-test.js');
  assert.match(h.log(), /group is failed/);
  const hook = h.status().hooks.find(x => x.name === 'm.greet');
  assert.ok(hook, 'defined in main, so listed by the main status');
  assert.equal(hook.available, false);
  assert.match(hook.reason, /patch group "g" failed/);
});

test('patches of a mod that failed to start are not applied', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: { m: v1({}, { 'main.js': `module.exports = { register(api) { api.patch.group('g', { edits: [{ find: 'hello', replace: 'EVIL' }] }); }, start() { throw new Error('bad'); } };` }) },
  });
  assert.doesNotMatch((await h.fetch('dist/assets/index-test.js')).text, /EVIL/);
  assert.equal(h.status().patches[0].status, 'disabled');
});

test('malformed groups fail the mod at register time', async t => {
  const h = await boot(t, { mods: { m: v1({}, { 'main.js': `module.exports = api => api.patch.group('g', { edits: [{ find: 'x' }] });` }) } });
  assert.deepEqual(problemsOf(h), ['m: main.js failed: patch group "g", edit 1: give exactly one of replace, before, after']);
});

test('legacy assets.patch still works; its errors are surfaced', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: {
      ok: { 'main.js': `module.exports = api => api.assets.patch(/^dist\\/assets\\/index-/, t => t + '//legacy');` },
      bad: { 'main.js': `module.exports = api => api.assets.patch('dist/assets/index-test.js', () => { throw new Error('anchor gone'); });` },
    },
  });
  assert.match((await h.fetch('dist/assets/index-test.js')).text, /\/\/legacy$/);
  assert.deepEqual(problemsOf(h), ['bad: asset patch failed: dist/assets/index-test.js: anchor gone']);
});

test('results are recorded per game build in modloader-compat.json', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: { m: v1({ version: '3.1.0' }, { 'main.js': `module.exports = api => api.patch.group('g', { edits: [{ find: 'hello', replace: 'hey' }] });` }) },
  });
  await h.fetch('dist/assets/index-test.js');
  const report = JSON.parse(fs.readFileSync(path.join(h.paths.userData, 'modloader-compat.json'), 'utf8'));
  assert.deepEqual(report.builds.test.mods.m, { version: '3.1.0', groups: { g: { status: 'applied' } } });
});

test('without any patch the file protocol is never intercepted', async t => {
  const h = await boot(t, { mods: { m: v1({}, { 'main.js': `module.exports = () => {};` }) } });
  assert.equal(h.electron.protocol.isProtocolHandled('file'), false);
});

test('patched results are cached on disk and reused only while nothing they depend on changes', async t => {
  const { createHarness } = await import('../../testkit/index.mjs');
  const run = async options => {
    const h = await createHarness({ bundle: BUNDLE, ...options });
    t.after(() => h.close());
    await h.ready();
    await h.fetch(h.loader.game.bundle);
    return h;
  };
  const first = await run({ mods: { m: v1({}, { 'main.js': `module.exports = api => api.patch.group('g', { edits: [{ find: 'hello', replace: 'HELLO' }] });` }) } });
  assert.doesNotMatch(first.log(), /reused from cache/);
  const cacheDir = path.join(first.paths.userData, 'modloader-cache');
  const cache = Object.fromEntries(fs.readdirSync(cacheDir).map(f => [`modloader-cache/${f}`, fs.readFileSync(path.join(cacheDir, f), 'utf8')]));

  // The same mod files (same timestamps) and the same bundle: reused, statuses restored.
  const second = await run({ copyMods: { from: first.paths.mods, ids: ['m'] }, userDataFiles: cache });
  assert.match(second.log(), /reused from cache/);
  assert.match((await second.fetch(second.loader.game.bundle)).text, /HELLO/);
  assert.equal(second.status().patches[0].status, 'applied');

  // Edited mod code (even a helper file the spec does not show), or a new game bundle: computed again.
  const edited = await run({ copyMods: { from: first.paths.mods, ids: ['m'] }, userDataFiles: { ...cache, 'mods/m/helper.js': 'module.exports = 2;' } });
  assert.doesNotMatch(edited.log(), /reused from cache/);
  const newBuild = await run({ copyMods: { from: first.paths.mods, ids: ['m'] }, userDataFiles: cache, bundle: BUNDLE + '//update' });
  assert.doesNotMatch(newBuild.log(), /reused from cache/);
});
