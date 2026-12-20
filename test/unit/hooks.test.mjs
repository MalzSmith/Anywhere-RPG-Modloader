import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHookRegistry } from '../../src/shared/hooks.ts';

function registry() {
  const errors = [];
  const reg = createHookRegistry((owner, message, error) => errors.push({ owner, message, error }));
  return { reg, errors };
}

test('filter passes the value along and keeps it when a handler returns undefined', () => {
  const { reg } = registry();
  reg.on('a', 'x', v => v + 1);
  reg.on('b', 'x', () => undefined);
  reg.on('c', 'x', (v, mult) => v * mult);
  assert.equal(reg.call('filter', 'x', [1, 10]), 20);
});

test('first returns the first non-null result, collect gathers and spreads arrays', () => {
  const { reg } = registry();
  reg.on('a', 'f', () => null);
  reg.on('b', 'f', () => 'b');
  reg.on('c', 'f', () => 'c');
  assert.equal(reg.call('first', 'f', []), 'b');
  reg.on('a', 'c', () => ['1', '2']);
  reg.on('b', 'c', () => undefined);
  reg.on('c', 'c', () => '3');
  assert.deepEqual(reg.call('collect', 'c', []), ['1', '2', '3']);
});

test('a throwing handler is reported and skipped', () => {
  const { reg, errors } = registry();
  reg.on('bad', 'x', () => { throw new Error('boom'); });
  reg.on('good', 'x', v => v + '!');
  assert.equal(reg.call('filter', 'x', ['hi']), 'hi!');
  assert.equal(errors[0].owner, 'bad');
});

test('a sync hook ignores a Promise result and reports it', () => {
  const { reg, errors } = registry();
  reg.on('async', 'x', async () => 'nope');
  assert.equal(reg.call('filter', 'x', ['v']), 'v');
  assert.match(errors[0].message, /runs synchronously/);
});

test('callAsync awaits handlers in order', async () => {
  const { reg } = registry();
  const forOwner = reg.forOwner('p');
  const h = forOwner.define('ax', { type: 'filter' });
  reg.on('a', 'ax', async v => v + 'a');
  reg.on('b', 'ax', v => v + 'b');
  assert.equal(await h.runAsync(''), 'ab');
});

test('around wraps the original; a failing wrapper is skipped, errors from the original propagate', () => {
  const { reg, errors } = registry();
  reg.on('outer', 'w', (next, x) => next(x * 2) + 1);
  reg.on('broken', 'w', () => { throw new Error('broken'); });
  reg.on('inner', 'w', (next, x) => next(x + 1));
  assert.equal(reg.call('around', 'w', [x => x * 10, 1]), 31);
  assert.equal(errors.length, 1);
  assert.throws(() => reg.call('around', 'w', [() => { throw new Error('game'); }, 1]), /game/);
});

test('ordering options and unsubscribe', () => {
  const { reg } = registry();
  const seen = [];
  reg.on('a', 'o', () => seen.push('a'));
  const off = reg.on('b', 'o', () => seen.push('b'), { before: 'a' });
  reg.on('c', 'o', () => seen.push('c'), { priority: 10 });
  reg.call('action', 'o', []);
  assert.deepEqual(seen, ['c', 'b', 'a']);
  off();
  seen.length = 0;
  reg.call('action', 'o', []);
  assert.deepEqual(seen, ['c', 'a']);
});

test('definitions are owned, unique and report availability', () => {
  const { reg } = registry();
  reg.forOwner('p').define('p.h', { type: 'action', description: 'd' });
  assert.throws(() => reg.forOwner('q').define('p.h', { type: 'action' }), /already defined by p/);
  assert.throws(() => reg.forOwner('q').define('bad name', { type: 'action' }), /invalid hook name/);
  assert.throws(() => reg.forOwner('q').define('q.h', { type: 'nope' }), /type must be/);
  reg.on('c', 'p.h', () => {});
  assert.deepEqual(reg.status('p.h'), { name: 'p.h', defined: true, owner: 'p', type: 'action', description: 'd', handlers: ['c'], available: true, reason: undefined });
  assert.equal(reg.status('missing').defined, false);
  reg.removeOwner('p', 'p failed');
  assert.equal(reg.status('p.h').available, false);
  assert.equal(reg.status('p.h').reason, 'p failed');
  reg.removeOwner('c', 'c failed');
  assert.deepEqual(reg.status('p.h').handlers, []);
});

test('every handler call goes through callMod with its owner', () => {
  const calls = [];
  const reg = createHookRegistry(() => {}, (owner, label, fn) => { calls.push(`${owner} ${label}`); return fn(); });
  reg.on('a', 'f', v => v);
  reg.on('b', 'w', (next, v) => next(v));
  reg.call('filter', 'f', [1]);
  reg.call('around', 'w', [v => v, 1]);
  assert.deepEqual(calls, ['a hook:f', 'b hook:w']);
});
