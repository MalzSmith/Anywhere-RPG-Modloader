import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boot, v1 } from './helpers.mjs';

test('middleware wraps game handlers in priority/before/after order', async t => {
  const wrap = (tag, opts = '') => `module.exports = api => api.ipc.wrapHandle('aiFetch', async (e, [prompt], next) => (await next([prompt + '>${tag}'])) + '<${tag}'${opts ? ', ' + opts : ''});`;
  const h = await boot(t, {
    mods: {
      logger: v1({}, { 'main.js': wrap('logger', '{ priority: -100 }') }),
      a: v1({}, { 'main.js': wrap('a') }),
      b: v1({}, { 'main.js': wrap('b', "{ before: 'a' }") }),
    },
  });
  h.game.handle('aiFetch', (e, prompt) => `[${prompt}]`);
  assert.equal(await h.invoke('aiFetch', 'p'), '[p>b>a>logger]<logger<a<b');
});

test('a failing middleware is skipped; errors from the game handler reach the caller', async t => {
  const h = await boot(t, {
    mods: {
      broken: v1({}, { 'main.js': `module.exports = api => api.ipc.wrapHandle('x', () => { throw new Error('mw bug'); });` }),
      swallow: v1({}, { 'main.js': `module.exports = api => api.ipc.wrapHandle('y', async (e, a, next) => next());` }),
    },
  });
  h.game.handle('x', () => 'ok');
  h.game.handle('y', () => { throw new Error('game error'); });
  assert.equal(await h.invoke('x'), 'ok');
  await assert.rejects(h.invoke('y'), /game error/);
  assert.match(h.log(), /\[broken\] ERROR ipc middleware for "x" failed/);
});

test('wrapOn sees listener messages, including sendSync', async t => {
  const h = await boot(t, { mods: { m: v1({}, { 'main.js': `module.exports = api => api.ipc.wrapOn('sync', (e, [n], next) => next([n + 1]));` }) } });
  h.game.on('sync', (e, n) => { e.returnValue = n * 10; });
  assert.equal(h.sendSync('sync', 1), 20);
});

test('unsubscribing removes middleware', async t => {
  const h = await boot(t, { mods: { m: v1({}, { 'main.js': `module.exports = api => { const off = api.ipc.wrapHandle('z', () => 'wrapped'); api.ipc.handle('unwrap', () => off()); };` }) } });
  h.game.handle('z', () => 'game');
  assert.equal(await h.invoke('z'), 'wrapped');
  await h.invoke('mod:m:unwrap');
  assert.equal(await h.invoke('z'), 'game');
});
