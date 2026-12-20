import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderEntries } from '../../src/shared/order.ts';

const e = (owner, seq, o = {}) => ({ owner, seq, priority: o.priority ?? 0, before: o.before ?? [], after: o.after ?? [] });
const owners = list => orderEntries(list).map(x => x.owner);

test('higher priority first, then registration order', () => {
  assert.deepEqual(owners([e('a', 0), e('b', 1, { priority: 5 }), e('c', 2)]), ['b', 'a', 'c']);
});

test('before and after win over priority', () => {
  assert.deepEqual(owners([e('a', 0, { priority: 9 }), e('b', 1, { before: ['a'] })]), ['b', 'a']);
  assert.deepEqual(owners([e('a', 0, { after: ['c'] }), e('b', 1), e('c', 2)]), ['b', 'c', 'a']);
});

test('unknown owners are ignored and cycles keep base order', () => {
  assert.deepEqual(owners([e('a', 0, { before: ['nobody'] }), e('b', 1)]), ['a', 'b']);
  assert.deepEqual(owners([e('a', 0, { after: ['b'] }), e('b', 1, { after: ['a'] })]), ['a', 'b']);
});
