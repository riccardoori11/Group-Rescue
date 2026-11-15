import { readFileSync } from 'node:fs';

export const fixtureRoot = new URL('../../fixtures/m1/', import.meta.url);
export const savedSession = JSON.parse(readFileSync(new URL('saved-group.json', fixtureRoot)));
export const savedExpected = JSON.parse(readFileSync(new URL('saved-group.expected.json', fixtureRoot)));
export const limits = Object.freeze({
  maxInputBytes: 1024 * 1024, maxExpandedBytes: 4 * 1024 * 1024,
  maxGroups: 32, maxTabs: 128, maxHistoryEntries: 512,
  maxJsonValues: 100_000, maxJsonMembers: 50_000, maxWindows: 64, maxDiagnostics: 256,
  maxNestingDepth: 64, maxDurationMs: 10_000,
});
export const jsonBytes = value => new TextEncoder().encode(JSON.stringify(value));

function lengthBytes(length) {
  const bytes = [];
  for (; length >= 255; length -= 255) bytes.push(255);
  bytes.push(length);
  return bytes;
}

export function wrapBlock(block, expandedLength) {
  const header = Buffer.alloc(12);
  header.write('mozLz40\0', 'binary');
  header.writeUInt32LE(expandedLength, 8);
  return new Uint8Array(Buffer.concat([header, Buffer.from(block)]));
}

/** Test encoder: literals only. This is not the production decoder's inverse. */
export function literalLz4(bytes) {
  const count = bytes.length;
  return wrapBlock([
    Math.min(count, 15) << 4,
    ...(count >= 15 ? lengthBytes(count - 15) : []), ...bytes,
  ], count);
}

/** Independent hand-encoded offset-1 overlapping match, followed by 6 literals. */
export function overlappingLz4() {
  const prefix = new TextEncoder().encode('{"version":["sessionrestore",1],"windows":[] ');
  const tail = new TextEncoder().encode('     }');
  const matchLength = 18;
  const block = [0xfe, ...lengthBytes(prefix.length - 15), ...prefix, 1, 0,
    tail.length << 4, ...tail];
  return { bytes: wrapBlock(block, prefix.length + matchLength + tail.length),
    expanded: Buffer.concat([prefix, Buffer.alloc(matchLength, 32), tail]) };
}

const cloneSession = () => structuredClone(savedSession);
const variant = (change) => { const value = cloneSession(); change(value); return value; };
const singleTab = (state) => ({ version: ['sessionrestore', 1], windows: [], savedGroups: [{
  id: 'unit-group', name: 'Synthetic unit', color: 'blue', tabs: [{ state }],
}] });
const caseOf = (name, bytes, status, extra = {}) => ({ name, bytes, status, ...extra });
const jsonCase = (name, value, status, extra) => caseOf(name, jsonBytes(value), status, extra);

/** Every mutated/unit case is synthetic. Only saved-group.jsonlz4 is a capture. */
export function corpus() {
  const original = new Uint8Array(readFileSync(new URL('saved-group.jsonlz4', fixtureRoot)));
  const mismatch = original.slice(); new DataView(mismatch.buffer).setUint32(8, 9999, true);
  const base = { version: ['sessionrestore', 1], windows: [] };
  const cases = [
    jsonCase('saved-json', savedSession, 'ok', { saved: true }),
    caseOf('native-saved-lz4', original, 'ok', { saved: true }),
    caseOf('literal-only-lz4', literalLz4(jsonBytes(savedSession)), 'ok', { saved: true }),
    caseOf('overlapping-match-lz4', overlappingLz4().bytes, 'ok', { groupCount: 0 }),
    jsonCase('empty-supported-session', base, 'ok', { groupCount: 0 }),
    caseOf('empty-input', new Uint8Array(), 'invalid'),
    caseOf('wrong-magic', new TextEncoder().encode('other00\0binary'), 'unsupported'),
    caseOf('truncated-wrapper', original.slice(0, 10), 'invalid'),
    caseOf('truncated-block', original.slice(0, -2), 'invalid'),
    caseOf('size-mismatch', mismatch, 'invalid'),
    caseOf('huge-size-claim', wrapBlock([0], 0xffffffff), 'limit-exceeded'),
    caseOf('zero-size-session', wrapBlock([], 0), 'invalid'),
    caseOf('zero-match-offset', wrapBlock([0, 0, 0], 4), 'invalid'),
    caseOf('offset-before-output', wrapBlock([0, 1, 0], 4), 'invalid'),
    caseOf('truncated-literal-length', wrapBlock([0xf0, 255], 300), 'invalid'),
    caseOf('truncated-match-offset', wrapBlock([0x10, 32, 1], 8), 'invalid'),
    caseOf('invalid-utf8-plain', new Uint8Array([0x7b, 0x22, 0xc3, 0x28, 0x22, 0x7d]), 'invalid'),
    caseOf('invalid-utf8-lz4', literalLz4(new Uint8Array([0x7b, 0xc3, 0x28, 0x7d])), 'invalid'),
    caseOf('invalid-json', new TextEncoder().encode('{"version":'), 'invalid'),
    caseOf('duplicate-json-member', new TextEncoder().encode('{"version":["sessionrestore",1],"windows":[],"savedGroups":[],"savedGroups":[]}'), 'invalid'),
    caseOf('escaped-duplicate-json-member', new TextEncoder().encode('{"version":["sessionrestore",1],"windows":[],"savedGroups":[],"saved\\u0047roups":[]}'), 'invalid'),
    caseOf('encrypted-wrapper', new TextEncoder().encode('mozEnc0\0synthetic-ciphertext'), 'unsupported'),
    jsonCase('bookmark-json', { type: 'text/x-moz-place-container', children: [] }, 'unsupported'),
    jsonCase('future-session-version', { ...base, version: ['sessionrestore', 999] }, 'unsupported'),
    jsonCase('unknown-root-layout', { sessions: [] }, 'unsupported'),
    jsonCase('excessive-depth', { ...base, padding: [[[[[[]]]]]] }, 'limit-exceeded', { limits: { maxNestingDepth: 4 } }),
    jsonCase('input-byte-limit', savedSession, 'limit-exceeded', { limits: { maxInputBytes: 20 } }),
    jsonCase('plain-expanded-byte-limit', savedSession, 'limit-exceeded', { limits: { maxExpandedBytes: 20 } }),
    caseOf('lz4-expanded-byte-limit', original, 'limit-exceeded', { limits: { maxExpandedBytes: 20 } }),
    jsonCase('exact-count-boundaries', savedSession, 'ok', { saved: true, limits: { maxGroups: 1, maxTabs: 5, maxHistoryEntries: 8 } }),
    jsonCase('global-tab-limit', savedSession, 'limit-exceeded', { limits: { maxTabs: 4 } }),
    jsonCase('global-history-limit', savedSession, 'limit-exceeded', { limits: { maxHistoryEntries: 7 } }),
    jsonCase('global-group-limit', variant(s => s.savedGroups.push(structuredClone(s.savedGroups[0]))), 'limit-exceeded', { limits: { maxGroups: 1 } }),
    jsonCase('global-tabs-across-groups', variant(s => s.savedGroups.push(structuredClone(s.savedGroups[0]))), 'limit-exceeded', { limits: { maxTabs: 9 } }),
    jsonCase('duplicate-group-ids-retain-separate-candidates', variant(s => s.savedGroups.push(structuredClone(s.savedGroups[0]))), 'ok', { groupCount: 2, tabCount: 10 }),
    jsonCase('invalid-candidates-count-toward-tabs', variant(s => s.savedGroups[0].tabs[4] = null), 'limit-exceeded', { limits: { maxTabs: 4 } }),
    jsonCase('mixed-damaged-sibling', variant(s => s.savedGroups[0].tabs[1] = { state: 'damaged' }), 'partial', {
      retainedOrdinals: [0, 2, 3, 4], diagnosedPath: 'savedGroups[0].tabs[1]',
    }),
    jsonCase('container-tagged', variant(s => s.savedGroups[0].tabs[2].state.userContextId = 7), 'ok', { containerOrdinal: 2 }),
    jsonCase('window-definition-with-no-matching-tabs', { ...base, windows: [{ groups: [{ id: 'window-group', name: 'Window group', color: 'blue', collapsed: false }], tabs: [] }] }, 'ok', { groupCount: 1, tabCount: 0 }),
    jsonCase('saved-plus-window-collection', variant(s => s.windows = [{ groups: [{ id: 'window-group', name: 'Window group', color: 'blue', collapsed: false }], tabs: [] }]), 'ok', { groupCount: 2, tabCount: 5 }),
    jsonCase('damaged-window-definition-remains-visible', { ...base, windows: [{ groups: [{ id: 'future-window-group' }], tabs: [] }] }, 'partial', { groupCount: 1, tabCount: 0 }),
    jsonCase('saved-plus-damaged-window-definition', variant(s => s.windows = [{ groups: [{ id: 'future-window-group' }], tabs: [] }]), 'partial', { groupCount: 2, tabCount: 5 }),
    jsonCase('malicious-text-and-keys', JSON.parse(JSON.stringify(variant(s => {
      s.savedGroups[0].name = '<img src="https://m1.example.invalid/icon" onerror="SYNTHETIC_PRIVATE_MARKER">';
      s.savedGroups[0].tabs[0].state.entries[1].title = '<script>SYNTHETIC_PRIVATE_MARKER</script>';
    })).replace('"windows":[]', '"windows":[],"__proto__":{"m1Polluted":true},"constructor":{"prototype":{"m1Polluted":true}}')), 'ok', { malicious: true }),
  ];
  const entries = [{ url: 'https://example.invalid/first' }, { url: 'https://example.invalid/last' }];
  cases.push(jsonCase('missing-history-index-uses-last', singleTab({ entries }), 'ok', {
    tab: { eligibility: 'http-https', url: entries[1].url },
  }));
  for (const [name, index] of [['zero', 0], ['negative', -1], ['fraction', 1.5], ['past-end', 3], ['string', '1']]) {
    cases.push(jsonCase(`invalid-history-index-${name}`, singleTab({ entries, index }), 'partial', {
      tab: { eligibility: 'invalid-history' }, forbiddenUrls: entries.map(e => e.url),
    }));
  }
  for (const [name, url] of [['https', 'https://example.invalid/valid'], ['http', 'http://example.invalid/valid'],
    ['about', 'about:config'], ['file', 'file:///synthetic/private'], ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,SYNTHETIC_PRIVATE_MARKER'], ['extension', 'moz-extension://synthetic/page.html'],
    ['malformed', 'http://[broken']]) {
    cases.push(jsonCase(`url-${name}`, singleTab({ entries: [{ url }], index: 1 }), 'ok', {
      tab: { url, eligibility: ['http', 'https'].includes(name) ? 'http-https' : 'unsupported-url' },
    }));
  }
  return cases;
}
