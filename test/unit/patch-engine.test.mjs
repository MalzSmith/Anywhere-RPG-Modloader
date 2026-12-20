import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { applyGroup, hookExpr, matchesFile, normalizeGroup } from '../../src/main/patch-engine.ts';

const apply = (text, spec) => applyGroup(text, normalizeGroup('g', spec), 'dist/assets/index-x.js');

test('applies all edits or none', () => {
  const ok = apply('a b c', { edits: [{ find: 'a', replace: 'A' }, { find: /c/, after: '!' }] });
  assert.deepEqual(ok, { ok: true, text: 'A b c!' });
  const bad = apply('a b c', { edits: [{ find: 'a', replace: 'A' }, { find: 'zzz', replace: 'Z' }] });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /edit 2 \("zzz"\) found 0 matches, expected 1/);
});

test('counts are exact by default; + and any relax them', () => {
  assert.equal(apply('x x', { edits: [{ find: 'x', replace: 'y' }] }).ok, false);
  assert.deepEqual(apply('x x', { edits: [{ find: 'x', replace: 'y', count: 2 }] }), { ok: true, text: 'y y' });
  assert.deepEqual(apply('x x x', { edits: [{ find: 'x', replace: 'y', count: '+' }] }), { ok: true, text: 'y y y' });
  assert.deepEqual(apply('none', { edits: [{ find: 'x', replace: 'y', count: 'any' }] }), { ok: true, text: 'none' });
});

test('string finds replace literally, RegExp finds support $1 and replacer functions', () => {
  assert.deepEqual(apply('price', { edits: [{ find: 'price', replace: '$&$1' }] }), { ok: true, text: '$&$1' });
  assert.deepEqual(apply('const a=1', { edits: [{ find: /const (\w)=/, replace: 'let $1=' }] }), { ok: true, text: 'let a=1' });
  assert.deepEqual(apply('f(x)', { edits: [{ find: /f\((\w)\)/, replace: (m, v) => `g(${v})` }] }), { ok: true, text: 'g(x)' });
  assert.deepEqual(apply('ab', { edits: [{ find: 'b', before: '-' }] }), { ok: true, text: 'a-b' });
});

test('a throwing replacer or transform fails the group', () => {
  assert.match(apply('a', { edits: [{ find: 'a', replace: () => { throw new Error('x'); } }] }).reason, /threw: x/);
  assert.match(apply('a', { transform: () => 5 }).reason, /did not return a string/);
  assert.deepEqual(apply('a', { edits: [{ find: 'a', replace: 'b' }], transform: t => t + 'c' }), { ok: true, text: 'bc' });
});

test('malformed groups throw when registered', () => {
  assert.throws(() => normalizeGroup('g', {}), /needs edits or a transform/);
  assert.throws(() => normalizeGroup('g', { edits: [{ find: 'a' }] }), /exactly one of/);
  assert.throws(() => normalizeGroup('g', { edits: [{ find: 'a', replace: 'b', after: 'c' }] }), /exactly one of/);
  assert.throws(() => normalizeGroup('g', { edits: [{ find: '', replace: 'b' }] }), /must not be empty/);
  assert.throws(() => normalizeGroup('g', { edits: [{ find: 'a', replace: 'b', count: -1 }] }), /count/);
  assert.throws(() => normalizeGroup('g', { edits: [{ find: 'a', replace: 'b' }], provides: ['bad name'] }), /invalid hook name/);
});

test('the default file is the game bundle', () => {
  const g = normalizeGroup('g', { transform: t => t });
  assert.ok(matchesFile(g.file, 'dist/assets/index-AbC123xy.js'));
  assert.ok(!matchesFile(g.file, 'dist/assets/worker-XyZ987ab.js'));
});

test('hookExpr calls the page runtime and falls back without it', () => {
  const runtime = { hooks: { filter: (n, v) => `${n}:${v}`, collect: () => ['x'], around: (n, f, a) => f(a) + 1 } };
  const run = (expr, withRuntime) => vm.runInNewContext(expr, withRuntime ? { globalThis: { AnywhereModLoader: runtime }, AnywhereModLoader: runtime, v: 'v' } : { globalThis: {}, v: 'v' });
  assert.equal(run(hookExpr('filter', 'm.h', 'v'), true), 'm.h:v');
  assert.equal(run(hookExpr('filter', 'm.h', 'v'), false), 'v');
  assert.equal(JSON.stringify(run(hookExpr('collect', 'm.h'), false)), '[]');
  assert.equal(run(hookExpr('around', 'm.h', '(a=>a*2)', '3'), false), 6);
  assert.equal(run(hookExpr('around', 'm.h', '(a=>a*2)', '3'), true), 7);
  assert.throws(() => hookExpr('around', 'm.h'), /original function/);
  assert.throws(() => hookExpr('nope', 'm.h'), /unknown hook type/);
});

test('$-patterns behave as in String.prototype.replace', () => {
  const cases = [
    [/(a)(b)?/, 'x$1$2$$$&y'],
    [/b/, "[$`|$']"],
    [/(?<w>c)/, '<$<w>>'],
    [/(d)/, '$11$9'],
  ];
  for (const [re, tpl] of cases) {
    const text = 'abcd abcd';
    assert.deepEqual(apply(text, { edits: [{ find: re, replace: tpl, count: 2 }] }), { ok: true, text: text.replace(new RegExp(re.source, 'g'), tpl) });
  }
});

test('replacer functions get the same arguments as String.prototype.replace', () => {
  const seen = [];
  apply('k=v', { edits: [{ find: /(?<key>\w)=(\w)/, replace: (...args) => { seen.push([...args.slice(0, 5), { ...args[5] }]); return ''; } }] });
  assert.deepEqual(seen, [['k=v', 'k', 'v', 0, 'k=v', { key: 'k' }]]);
});
