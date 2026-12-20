// Prints the version the next release gets. package.json holds the major.minor series,
// which people bump on purpose (api:check forces it when the API changes); the patch
// number counts releases within that series, from the git tags. Fails if the series is
// older than one already released, so a version can never be reused or go backwards.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const [major, minor] = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version.split('.').map(Number);
const tags = execFileSync('git', ['tag', '--list', 'v*'], { encoding: 'utf8' }).split('\n')
  .map(t => /^v(\d+)\.(\d+)\.(\d+)$/.exec(t.trim())).filter(Boolean).map(m => m.slice(1).map(Number));
const newest = tags.reduce((a, t) => (t[0] - a[0] || t[1] - a[1] || t[2] - a[2]) > 0 ? t : a, [0, 0, -1]);
if (major < newest[0] || (major === newest[0] && minor < newest[1])) {
  console.error(`package.json is at ${major}.${minor}, but ${newest.join('.')} is already released`);
  process.exit(1);
}
const patch = Math.max(-1, ...tags.filter(t => t[0] === major && t[1] === minor).map(t => t[2])) + 1;
console.log(`${major}.${minor}.${patch}`);
