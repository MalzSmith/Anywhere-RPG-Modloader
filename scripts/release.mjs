// Packs dist/ plus the README and license into release/anywhere-rpg-modloader-<version>.zip.
// A minimal zip writer, so releasing needs no extra tools.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// CI sets MODLOADER_VERSION to the release's full version (see scripts/next-version.mjs).
const version = process.env.MODLOADER_VERSION || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const files = [['modloader.js', 'dist/modloader.js'], ['steamworks.js', 'dist/steamworks.js'], ['README.md', 'README.md'], ['LICENSE', 'LICENSE'], ['LICENSE-EXCEPTION.md', 'LICENSE-EXCEPTION.md'], ['LICENSE.MIT', 'LICENSE.MIT']];

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = buf => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const local = [];
const central = [];
let offset = 0;
for (const [name, rel] of files) {
  const data = fs.readFileSync(path.join(root, rel));
  const packed = zlib.deflateRawSync(data);
  const nameBuf = Buffer.from(name);
  const crc = crc32(data);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0);
  head.writeUInt16LE(20, 4);
  head.writeUInt16LE(8, 8);
  head.writeUInt32LE(crc, 14);
  head.writeUInt32LE(packed.length, 18);
  head.writeUInt32LE(data.length, 22);
  head.writeUInt16LE(nameBuf.length, 26);
  local.push(head, nameBuf, packed);
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0x02014b50, 0);
  dir.writeUInt16LE(20, 4);
  dir.writeUInt16LE(20, 6);
  dir.writeUInt16LE(8, 10);
  dir.writeUInt32LE(crc, 16);
  dir.writeUInt32LE(packed.length, 20);
  dir.writeUInt32LE(data.length, 24);
  dir.writeUInt16LE(nameBuf.length, 28);
  dir.writeUInt32LE(offset, 42);
  central.push(dir, nameBuf);
  offset += head.length + nameBuf.length + packed.length;
}
const centralBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralBuf.length, 12);
end.writeUInt32LE(offset, 16);
fs.mkdirSync(path.join(root, 'release'), { recursive: true });
const out = path.join(root, 'release', `anywhere-rpg-modloader-${version}.zip`);
fs.writeFileSync(out, Buffer.concat([...local, centralBuf, end]));
console.log(`wrote ${path.relative(root, out)}`);
