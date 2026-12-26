/** Zips the built dist/ (without type declarations) for upload to addons.mozilla.org. */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = new URL('../', import.meta.url), dist = new URL('dist/', root);
const { version } = JSON.parse(await readFile(new URL('manifest.json', dist), 'utf8'));
const names = (await readdir(dist, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && !entry.name.endsWith('.d.ts'))
  .map(entry => `${entry.parentPath}/${entry.name}`.slice(fileURLToPath(dist).length).replace(/^\/+/, '')).sort();
const local = [], central = [];
let offset = 0;
for (const name of names) {
  const data = await readFile(new URL(name, dist)), packed = deflateRawSync(data, { level: 9 }), path = Buffer.from(name);
  // Fields shared by both headers. A fixed 1980-01-01 date keeps builds reproducible.
  const common = Buffer.alloc(26);
  common.writeUInt16LE(20, 0); common.writeUInt16LE(0x800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(0x21, 8);
  common.writeUInt32LE(crc32(data), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18);
  common.writeUInt16LE(path.length, 22);
  local.push(Buffer.from('PK\x03\x04', 'latin1'), common, path, packed);
  const tail = Buffer.alloc(14); tail.writeUInt32LE(offset, 10);
  central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), common, tail, path);
  offset += 30 + path.length + packed.length;
}
const directory = Buffer.concat(central), end = Buffer.alloc(22);
end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10);
end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
await mkdir(new URL('release/', root), { recursive: true });
const target = new URL(`release/group-rescue-${version}.zip`, root);
await writeFile(target, Buffer.concat([...local, directory, end]));
process.stdout.write(`Upload package: ${fileURLToPath(target)} (${names.length} files)\n`);
