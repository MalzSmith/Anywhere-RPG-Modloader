import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareVersions, parseVersion, satisfies, validRange } from '../../src/shared/semver.ts';

test('parses loose versions', () => {
  assert.deepEqual(parseVersion('1.2'), { major: 1, minor: 2, patch: 0, pre: [] });
  assert.deepEqual(parseVersion('v2.0.1-beta.3'), { major: 2, minor: 0, patch: 1, pre: ['beta', 3] });
  assert.equal(parseVersion('banana'), null);
  assert.equal(parseVersion(undefined), null);
});

test('orders prereleases before releases', () => {
  const v = s => parseVersion(s);
  assert.equal(compareVersions(v('1.0.0-alpha'), v('1.0.0')), -1);
  assert.equal(compareVersions(v('1.0.0-alpha.2'), v('1.0.0-alpha.10')), -1);
  assert.equal(compareVersions(v('1.0.0-2'), v('1.0.0-alpha')), -1);
  assert.equal(compareVersions(v('1.10.0'), v('1.9.9')), 1);
});

const cases = [
  ['^1.2', ['1.2.0', '1.9.9'], ['1.1.9', '2.0.0']],
  ['^0.2.3', ['0.2.3', '0.2.9'], ['0.3.0', '0.2.2']],
  ['^0.0.3', ['0.0.3'], ['0.0.4']],
  ['~1.2.3', ['1.2.3', '1.2.9'], ['1.3.0']],
  ['1.x', ['1.0.0', '1.99.0'], ['2.0.0']],
  ['>=1.2 <2', ['1.2.0', '1.5.0'], ['2.0.0', '1.1.0']],
  ['>1.2', ['1.3.0'], ['1.2.9']],
  ['<=1.2', ['1.2.9'], ['1.3.0']],
  ['1.0.0 || ^3', ['1.0.0', '3.4.0'], ['2.0.0']],
  ['*', ['0.0.1', '9.0.0'], []],
  ['>= 1.0', ['1.0.0'], ['0.9.0']],
];
for (const [range, yes, no] of cases) {
  test(`range ${range}`, () => {
    for (const v of yes) assert.ok(satisfies(v, range), `${v} should satisfy ${range}`);
    for (const v of no) assert.ok(!satisfies(v, range), `${v} should not satisfy ${range}`);
  });
}

test('a prerelease only satisfies ranges that name a prerelease of the same version', () => {
  assert.ok(!satisfies('2.0.0-beta.1', '^1.0'));
  assert.ok(!satisfies('1.5.0-rc.1', '^1.0'));
  assert.ok(satisfies('1.5.0-rc.2', '>=1.5.0-rc.1'));
});

test('rejects malformed ranges', () => {
  assert.ok(!validRange('^banana'));
  assert.ok(!validRange(5));
  assert.ok(!satisfies('1.0.0', 'nope'));
  assert.ok(!satisfies('nope', '*'));
});
