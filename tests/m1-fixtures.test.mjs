import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { corpus, fixtureRoot, literalLz4, savedExpected, savedSession } from './helpers/m1-corpus.mjs';

const provenance = JSON.parse(readFileSync(new URL('provenance.json', fixtureRoot)));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('M1 fixture archive matches recorded hashes and native provenance', () => {
  assert.equal(provenance.origin, 'firefox-generated-sanitized');
  assert.equal(provenance.nativeHistoryVerified, true);
  assert.equal(provenance.firefoxRoundtripVerified, true);
  assert.equal(provenance.rawCapturePersisted, false);
  assert.equal(provenance.browser.version, '147.0.4');
  assert.ok(provenance.browser.buildId);
  for (const [name, expected] of Object.entries(provenance.files)) {
    const bytes = readFileSync(new URL(name, fixtureRoot));
    assert.equal(bytes.length, expected.bytes, name);
    assert.equal(hash(bytes), expected.sha256, name);
  }
  for (const [name, expectedHash] of Object.entries(provenance.generatorSha256)) {
    assert.equal(hash(readFileSync(new URL(`fixtures/${name}`, import.meta.url))), expectedHash, `generator ${name}`);
  }
});

test('M1 independent oracle covers duplicate occurrences, current history and selection', () => {
  const group = savedSession.savedGroups[0];
  assert.equal(group.tabs.length, 5);
  const currentUrls = group.tabs.map(tab => tab.state.entries[tab.state.index - 1].url);
  assert.deepEqual(currentUrls, savedExpected.tabs.map(tab => tab.url));
  assert.equal(currentUrls[0], currentUrls[3]);
  assert.equal(group.tabs[0].state.index, 2);
  assert.equal(group.tabs[0].state.entries.length, 3);
  assert.deepEqual(savedExpected.selectedSourceOrdinals.map(i => currentUrls[i]), savedExpected.selectedUrls);
  assert.ok(savedExpected.neverOpenUrls.includes(currentUrls[1]));
  assert.ok(savedExpected.neverOpenUrls.includes(currentUrls[4]));
  assert.deepEqual(savedExpected.selectionClickOrdinals.toSorted((a, b) => a - b), savedExpected.selectedSourceOrdinals);
});

test('M1 sanitized archive contains only explicitly allowed synthetic data', () => {
  assert.deepEqual(Object.keys(savedSession).sort(), ['savedGroups', 'version', 'windows']);
  assert.deepEqual(savedSession.windows, []);
  const group = savedSession.savedGroups[0];
  assert.deepEqual(Object.keys(group).sort(), ['collapsed', 'color', 'id', 'name', 'saved', 'tabs']);
  for (const tab of group.tabs) {
    assert.deepEqual(Object.keys(tab), ['state']);
    assert.deepEqual(Object.keys(tab.state).sort(), ['entries', 'groupId', 'index', 'userContextId']);
    for (const entry of tab.state.entries) {
      assert.deepEqual(Object.keys(entry).sort(), ['title', 'url']);
      assert.ok(entry.url.startsWith('http://127.0.0.1:43119/') || entry.url === 'about:config');
    }
  }
});

test('M1 generated hostile corpus is deterministic, bounded and distinctly classified', () => {
  const first = corpus(), second = corpus();
  assert.equal(new Set(first.map(item => item.name)).size, first.length);
  assert.ok(first.length >= 45);
  assert.deepEqual(first, second);
  assert.ok(first.every(item => item.bytes.length < 10_000));
  for (const status of ['ok', 'partial', 'invalid', 'unsupported', 'limit-exceeded']) {
    assert.ok(first.some(item => item.status === status));
  }
  assert.equal(first.find(item => item.name === 'exact-count-boundaries').limits.maxHistoryEntries, 8);
  for (const length of [0, 14, 15, 16, 269, 270, 525]) {
    const bytes = literalLz4(new Uint8Array(length));
    assert.equal(Buffer.from(bytes.slice(0, 8)).toString('binary'), 'mozLz40\0');
    assert.equal(new DataView(bytes.buffer).getUint32(8, true), length);
  }
});
