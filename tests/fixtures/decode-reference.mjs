import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const moduleUrl = process.env.GROUP_RESCUE_PARSER_MODULE
  ? pathToFileURL(resolve(process.env.GROUP_RESCUE_PARSER_MODULE))
  : new URL('../../dist/session/index.js', import.meta.url);
const { decodeMozLz4 } = await import(moduleUrl.href);
const cases = JSON.parse(readFileSync(0, 'utf8'));
for (const [index, { block, size, ok, data }] of cases.entries()) {
  const raw = Buffer.from(block, 'hex'), bytes = Buffer.alloc(raw.length + 12);
  bytes.set(Buffer.from('mozLz40\0')); bytes.writeUInt32LE(size, 8); bytes.set(raw, 12);
  let result;
  try { result = decodeMozLz4(bytes, 1_000_000); } catch { /* Compare rejection with independent reference. */ }
  assert.equal(result !== undefined, ok, `reference case ${index}`);
  if (ok) assert.equal(Buffer.from(result).toString('hex'), data, `reference case ${index} bytes`);
}
process.stdout.write(JSON.stringify({ decoder: 'decodeMozLz4', comparisons: cases.length, passed: true }) + '\n');
