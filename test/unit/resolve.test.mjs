import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveLoadOrder } from '../../src/main/resolve.ts';

const mod = (id, o = {}) => ({ id, dir: id, info: {}, title: id, api: 'v1', requires: [], errors: [], ...o });
function resolve(mods, { enabled = mods.map(m => m.id), installed = [], version = '1.2.0' } = {}) {
  const manifests = new Map(mods.map(m => [m.id, m]));
  return resolveLoadOrder({ enabled, manifests, isInstalled: id => manifests.has(id) || installed.includes(id), loaderVersion: version });
}
const ids = r => r.ordered.map(m => m.id);

test('dependencies load first, in enabled order otherwise', () => {
  const r = resolve([mod('a', { requires: [{ id: 'b', optional: false }] }), mod('c'), mod('b')]);
  assert.deepEqual(ids(r), ['b', 'a', 'c']);
  assert.deepEqual(r.problems, []);
});

test('reports missing, disabled and version mismatches', () => {
  const r = resolve([
    mod('a', { requires: [{ id: 'gone', optional: false }] }),
    mod('b', { requires: [{ id: 'off', optional: false }] }),
    mod('c', { requires: [{ id: 'd', range: '^2', optional: false }] }),
    mod('d', { version: '1.4.0' }),
  ], { installed: ['off'] });
  assert.deepEqual(r.problems.map(p => p.message), [
    'needs: gone (not installed)',
    'needs: off (disabled)',
    'needs: d ^2 (installed: 1.4.0)',
  ]);
  assert.deepEqual(ids(r), ['d']);
});

test('optional dependencies order but never fail', () => {
  const r = resolve([mod('a', { requires: [{ id: 'b', optional: true }, { id: 'zz', optional: true }] }), mod('b')]);
  assert.deepEqual(ids(r), ['b', 'a']);
});

test('checks the loader range and manifest errors', () => {
  const r = resolve([mod('a', { loaderRange: '^2.0' }), mod('b', { errors: ['bad field'] }), mod('c', { loaderRange: '^1.1' })]);
  assert.deepEqual(r.problems.map(p => [p.id, p.message]), [['a', 'needs mod loader ^2.0, this is 1.2.0'], ['b', 'bad field']]);
  assert.deepEqual(ids(r), ['c']);
});

test('cycles and failures propagate to dependents', () => {
  const r = resolve([
    mod('a', { requires: [{ id: 'b', optional: false }] }),
    mod('b', { requires: [{ id: 'a', optional: false }] }),
    mod('c', { requires: [{ id: 'a', optional: false }] }),
  ]);
  assert.match(r.problems.find(p => p.id === 'a').message, /dependency cycle: a → b → a/);
  assert.equal(r.problems.find(p => p.id === 'c').message, 'needs: a (failed to load)');
  assert.deepEqual(ids(r), []);
});
