import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createLogger, modLogger } from '../../src/main/log.ts';

test('keeps the previous session as .prev.log and tags levels', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aml-log-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'modloader.log');
  fs.writeFileSync(file, 'old session\n');
  const log = createLogger(file);
  const m = modLogger(log, 'mod');
  m('hello', { a: 1 });
  m.warn('careful');
  m.error(new Error('bad'));
  assert.equal(fs.readFileSync(path.join(dir, 'modloader.prev.log'), 'utf8'), 'old session\n');
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
  assert.match(lines[0], /\[mod\] hello \{"a":1\}$/);
  assert.match(lines[1], /\[mod\] WARN careful$/);
  assert.match(lines[2], /\[mod\] ERROR Error: bad/);
});
