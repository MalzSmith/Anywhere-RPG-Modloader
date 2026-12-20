// Guards the public API (types/index.d.ts). Its fingerprint, with comments and formatting
// ignored, is stored in types/api-lock.json next to the version that published it. If the
// API changes while the version's major.minor stays the same, this fails: additions need a
// minor bump, breaking changes a major bump. After bumping, run: npm run api:lock
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lockFile = path.join(root, 'types', 'api-lock.json');
const source = fs.readFileSync(path.join(root, 'types', 'index.d.ts'), 'utf8');
const normalized = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ').trim();
const hash = crypto.createHash('sha256').update(normalized).digest('hex');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const minor = v => v.split('.').slice(0, 2).join('.');

if (process.argv.includes('--update')) {
  fs.writeFileSync(lockFile, JSON.stringify({ version, hash }, null, 2) + '\n');
  console.log(`api-lock: recorded the API of ${version}`);
  process.exit(0);
}
const lock = fs.existsSync(lockFile) ? JSON.parse(fs.readFileSync(lockFile, 'utf8')) : null;
if (!lock) {
  console.error('api-lock: types/api-lock.json is missing; run npm run api:lock');
  process.exit(1);
}
if (lock.hash === hash) {
  console.log(`api-lock: public API unchanged since ${lock.version}`);
} else if (minor(lock.version) === minor(version)) {
  console.error(`api-lock: types/index.d.ts changed, but the version is still ${version} (locked at ${lock.version}).
Bump the minor version for additions, or the major version for breaking changes, then run npm run api:lock.`);
  process.exit(1);
} else {
  console.error(`api-lock: the API changed and the version is now ${version}; run npm run api:lock to record it.`);
  process.exit(1);
}
