import { readFileSync } from 'node:fs';
import { fixtureRoot, jsonBytes, literalLz4, overlappingLz4, savedSession } from '../helpers/m1-corpus.mjs';
const base64 = bytes => Buffer.from(bytes).toString('base64');
const overlap = overlappingLz4();
const vectors = [
  { name: 'native-saved-lz4', compressed: base64(readFileSync(new URL('saved-group.jsonlz4', fixtureRoot))), json: savedSession },
  { name: 'literal-only-session', compressed: base64(literalLz4(jsonBytes(savedSession))), json: savedSession },
  { name: 'overlapping-offset-one', compressed: base64(overlap.bytes), raw: base64(overlap.expanded) },
  ...[0, 14, 15, 16, 269, 270, 525].map(length => {
    const raw = new Uint8Array(length);
    return { name: `literal-boundary-${length}`, compressed: base64(literalLz4(raw)), raw: base64(raw) };
  }),
];
process.stdout.write(JSON.stringify(vectors));
