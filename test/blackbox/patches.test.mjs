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

test('results are recorded per game build in modloader-compat.json', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: { m: v1({ version: '3.1.0' }, { 'main.js': `module.exports = api => api.patch.group('g', { edits: [{ find: 'hello', replace: 'hey' }] });` }) },
  });
  await h.fetch('dist/assets/index-test.js');
  const report = JSON.parse(fs.readFileSync(path.join(h.paths.userData, 'modloader-compat.json'), 'utf8'));
  assert.deepEqual(report.builds.test.mods.m, { version: '3.1.0', groups: { g: { status: 'applied' } } });
});

test('an unmodded game is never intercepted: the file protocol is only handled while a code mod is loaded', async t => {
  const plain = await boot(t, { mods: { data: { 'mod-info.json': {} } } });
  assert.equal(plain.electron.protocol.isProtocolHandled('file'), false);
  const modded = await boot(t, { mods: { m: v1({}, { 'main.js': `module.exports = () => {};` }) } });
  assert.equal(modded.electron.protocol.isProtocolHandled('file'), true);
});

test('a group that fails only because another mod changed the same code is reported as a conflict with that mod', async t => {
  const h = await boot(t, {
    bundle: BUNDLE,
    mods: {
      first: v1({ title: 'First' }, { 'main.js': `module.exports = api => api.patch.group('a', { edits: [{ find: '"hello "+n', replace: '"hi "+n' }] });` }),
      bystander: v1({}, { 'main.js': `module.exports = api => api.patch.group('b', { edits: [{ find: '"bye "', replace: '"ciao "' }] });` }),
      second: v1({ title: 'Second' }, { 'main.js': `module.exports = api => api.patch.group('c', { edits: [{ find: 'return "hello "', replace: 'return "hey "' }] });` }),
      outdated: v1({}, { 'main.js': `module.exports = api => api.patch.group('d', { edits: [{ find: 'notInThisBuild', replace: '' }] });` }),
    },
  });
  await h.fetch(h.loader.game.bundle);
  const c = h.status().patches.find(p => p.name === 'c');
  assert.equal(c.status, 'failed');
  assert.deepEqual(c.conflicts, [{ owner: 'first', name: 'a' }], 'only the group that broke it is named');
  assert.equal(h.status().patches.find(p => p.name === 'd').conflicts, undefined, 'a group that fails on the unmodified file is not a conflict');
  assert.deepEqual(problemsOf(h).filter(m => m.startsWith('second')), ['second: patch "c" conflicts with First: they change the same game code, so it was not applied']);
});

test('mod files are served at api.files.url, binary included, and modules import each other by relative path', async t => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 255]);
  const h = await boot(t, {
    mods: {
      m: v1({}, {
        'renderer.js': `window.url = api.files.url('img/a b.png'); api.files.import('lib/main.mjs').then(lib => { window.answer = lib.answer; }, e => { window.answer = String(e); });`,
        'lib/main.mjs': `import { base } from './util.mjs';\nexport const answer = base + 1;`,
        'lib/util.mjs': `export const base = await Promise.resolve(41);`,
        'img/a b.png': png,
      }),
      other: { 'mod-info.json': {}, 'secret.txt': 'secret' },
    },
  });
  const page = await h.openPage();
  await page.tick(100);
  const exp = { answer: page.eval('window.answer'), url: page.eval('window.url') };
  assert.equal(exp.answer, 42, 'relative import and top-level await work');
  assert.match(exp.url, /\/dist\/modloader\/m\/img\/a%20b\.png$/);
  const res = await h.electron.protocol._handlers.get('file')(new Request(exp.url));
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), png);
  const get = async u => (await h.electron.protocol._handlers.get('file')(new Request(u))).status;
  assert.equal(await get(exp.url.replace('m/img/a%20b.png', 'other/secret.txt')), 404, 'only loaded code mods are served');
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
