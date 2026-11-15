import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { jsonBytes, limits, literalLz4 } from './helpers/m1-corpus.mjs';
import { allDiagnostics, verifyDiagnostics } from './helpers/m1-oracles.mjs';

const root = new URL('../fixtures/collections/', import.meta.url);
const input = JSON.parse(readFileSync(new URL('session.json', root)));
const expected = JSON.parse(readFileSync(new URL('expected.json', root)));
const configured = process.env.GROUP_RESCUE_PARSER_MODULE;
const moduleUrl = configured ? pathToFileURL(resolve(configured)) : new URL('../dist/session/index.js', import.meta.url);
const parser = configured || existsSync(moduleUrl) ? await import(moduleUrl.href) : null;
const skip = parser ? false : 'Build the complete collection parser; missing implementation is not acceptance.';
const parse = (value, overrides = {}) => parser.parseSession(jsonBytes(value), { ...limits, ...overrides });
const state = (suffix = 'current') => ({ entries: [{ url: `https://collections.example.invalid/${suffix}`, title: 'Synthetic current' }], index: 1 });
const metadata = () => ({ id: 'g', name: 'Synthetic group', color: 'blue', collapsed: false });
const envelope = () => ({ version: ['sessionrestore', 1], windows: [] });
function direct(states, { closed = false, definitions = [metadata()] } = {}) {
  const value = envelope();
  value[closed ? '_closedWindows' : 'windows'] = [{ groups: definitions,
    tabs: states.map(item => ({ groupId: 'g', ...structuredClone(item) })) }];
  return value;
}
const adapters = [
  { name: 'savedGroups', tabPath: 'savedGroups[0].tabs[0]', wrapped: true,
    make: states => ({ ...envelope(), savedGroups: [{ ...metadata(), tabs: states.map(item => ({ state: structuredClone(item) })) }] }) },
  ...[false, true].map(closed => ({ name: `${closed ? '_closedWindows' : 'windows'}.groups`,
    tabPath: `${closed ? '_closedWindows' : 'windows'}[0].tabs[0]`, make: states => direct(states, { closed }) })),
  ...[false, true].map(closed => ({ name: `${closed ? '_closedWindows' : 'windows'}.closedGroups`,
    tabPath: `${closed ? '_closedWindows' : 'windows'}[0].closedGroups[0].tabs[0]`, wrapped: true,
    make: states => ({ ...envelope(), [closed ? '_closedWindows' : 'windows']: [{ tabs: [], groups: [],
      closedGroups: [{ ...metadata(), tabs: states.map(item => ({ state: structuredClone(item) })) }] }] }) })),
];
function terminalLimit(result) {
  assert.equal(result.status, 'limit-exceeded'); assert.deepEqual(result.groups, []);
  assert.equal(result.diagnostics.length, 1); verifyDiagnostics(result);
}
function verifyComplete(result) {
  assert.equal(result.status, expected.status);
  assert.deepEqual(result.groups.map(group => group.key).sort(), expected.groups.map(group => group.key).sort());
  const keys = new Set();
  for (const wanted of expected.groups) {
    const group = result.groups.find(item => item.key === wanted.key);
    for (const field of ['sourcePath', 'collection', 'windowOrdinal']) assert.equal(group.provenance[field], wanted[field]);
    assert.equal(group.provenance.windowLifecycle, 'unknown'); assert.equal(group.provenance.inferred, undefined);
    for (const field of ['title', 'color', 'collapsed']) assert.equal(group[field], wanted[field]);
    assert.equal(group.tabs.length, wanted.tabs.length);
    group.tabs.forEach((tab, index) => {
      assert.ok(!keys.has(tab.key), 'tab keys are unique across all candidates'); keys.add(tab.key);
      for (const [field, value] of Object.entries(wanted.tabs[index])) assert.equal(tab[field], value, `${group.key} tab ${index} ${field}`);
    });
  }
  assert.equal(keys.size, expected.counts.emittedTabs); verifyDiagnostics(result);
}

test('collections: independent fixture accounts for all five collections and exact serialized counts', () => {
  const provenance = JSON.parse(readFileSync(new URL('provenance.json', root)));
  assert.equal(provenance.browserCapture, false); assert.equal(provenance.contractVersion, 3);
  for (const [name, recorded] of Object.entries(provenance.files)) {
    const bytes = readFileSync(new URL(name, root));
    assert.equal(bytes.length, recorded.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), recorded.sha256);
  }
  const windows = [...input.windows, ...input._closedWindows];
  const groups = [...input.savedGroups, ...windows.flatMap(window => [...window.groups, ...(window.closedGroups ?? [])])];
  const tabs = [...input.savedGroups.flatMap(group => group.tabs.map(tab => tab.state)),
    ...windows.flatMap(window => [...window.tabs, ...(window.closedGroups ?? []).flatMap(group => group.tabs.map(tab => tab.state))])];
  assert.equal(groups.length, expected.counts.groups); assert.equal(tabs.length, expected.counts.serializedTabs);
  assert.equal(tabs.reduce((sum, tab) => sum + tab.entries.length, 0), expected.counts.historyEntries);
  assert.equal(windows.length, expected.counts.windows);
  assert.equal(new Set(expected.groups.map(group => group.collection)).size, 5);
});

test('collections: exact paths, per-window association, metadata, history and duplicate occurrence order', { skip }, () => {
  verifyComplete(parse(input));
  verifyComplete(parser.parseSession(literalLz4(jsonBytes(input)), limits));
});

test('collections: all serialized candidates consume global budgets before eligibility filtering', { skip }, () => {
  const exact = { maxGroups: 7, maxTabs: 12, maxHistoryEntries: 15, maxWindows: 3 };
  verifyComplete(parse(input, exact));
  for (const field of Object.keys(exact)) terminalLimit(parse(input, { ...exact, [field]: exact[field] - 1 }));
});

for (const adapter of adapters) {
  test(`collections: ${adapter.name} preserves invalid contexts and current history without shape substitution`, { skip }, () => {
    const invalidContext = { ...state(), userContextId: '7' };
    const result = parse(adapter.make([invalidContext]));
    assert.equal(result.status, 'partial');
    const tab = result.groups[0].tabs[0];
    assert.equal(tab.url, invalidContext.entries[0].url); assert.equal(tab.sourceContext, 'invalid');
    assert.equal(tab.eligibility, 'invalid-context'); assert.equal(tab.sourcePath, adapter.tabPath);
    const prefix = `${adapter.tabPath}${adapter.wrapped ? '.state' : ''}`;
    assert.ok(tab.diagnostics.some(d => d.sourcePath === `${prefix}.userContextId`));
    const history = parse(adapter.make([{ ...state(), index: 0 }]));
    assert.equal(history.status, 'partial'); assert.equal(history.groups[0].tabs[0].eligibility, 'invalid-history');
    assert.equal(history.groups[0].tabs[0].url, undefined);
    assert.ok(history.groups[0].tabs[0].diagnostics.some(d => d.sourcePath === `${prefix}.index`));
    const duplicates = parse(adapter.make([state('duplicate'), state('duplicate')]));
    assert.equal(duplicates.groups[0].tabs.length, 2);
    assert.notEqual(duplicates.groups[0].tabs[0].key, duplicates.groups[0].tabs[1].key);
    assert.equal(duplicates.groups[0].tabs[0].url, duplicates.groups[0].tabs[1].url);
    verifyDiagnostics(result); verifyDiagnostics(history);
  });
}

test('collections: missing definitions recover each referenced occurrence once with explicit inferred provenance', { skip }, () => {
  const rawId = 'PRIVATE_REFERENCE_<script>https://id.example.invalid/';
  const value = direct([state('known'), { ...state('orphan-first'), groupId: rawId },
    { ...state('ungrouped'), groupId: undefined }, { ...state('orphan-last'), groupId: rawId }]);
  const result = parse(value);
  assert.equal(result.status, 'partial'); assert.equal(result.groups.length, 2);
  const group = result.groups.find(item => item.provenance.inferred);
  assert.equal(group.key, 'windows[0].tabs[1]::inferred-group');
  assert.equal(group.provenance.sourcePath, 'windows[0].tabs'); assert.equal(group.provenance.collection, 'windows.groups');
  assert.equal(group.provenance.windowOrdinal, 0); assert.equal(group.provenance.windowLifecycle, 'unknown');
  assert.equal(group.sourceGroupId, rawId); assert.deepEqual(group.tabs.map(tab => tab.ordinal), [1, 3]);
  assert.deepEqual(group.tabs.map(tab => tab.sourcePath), ['windows[0].tabs[1]', 'windows[0].tabs[3]']);
  assert.ok(group.tabs.every(tab => tab.key === `${group.key}::${tab.sourcePath}`));
  assert.equal(group.color, undefined); assert.equal(group.collapsed, undefined);
  assert.ok(!group.title.includes(rawId)); assert.ok(!group.key.includes(rawId));
  for (const ordinal of [1, 3]) assert.ok(allDiagnostics(result).some(d => d.sourcePath === `windows[0].tabs[${ordinal}].groupId`));
  assert.ok(!JSON.stringify(allDiagnostics(result)).includes(rawId)); verifyDiagnostics(result);
});

test('collections: ambiguous same-window definitions never fan out tab copies or choose metadata silently', { skip }, () => {
  const definitions = Array.from({ length: 16 }, (_, index) => ({ ...metadata(), name: `Conflicting definition ${index}`, color: index % 2 ? 'red' : 'blue' }));
  const result = parse(direct([state('a'), state('b')], { definitions }), { maxGroups: 16, maxTabs: 2 });
  assert.equal(result.status, 'partial'); assert.equal(result.groups.length, 1);
  const [group] = result.groups;
  assert.equal(group.provenance.inferred, true); assert.equal(group.key, 'windows[0].tabs[0]::inferred-group');
  assert.equal(group.tabs.length, 2); assert.equal(new Set(group.tabs.map(tab => tab.key)).size, 2);
  assert.ok(!definitions.some(definition => definition.name === group.title)); assert.equal(group.color, undefined);
  for (let index = 0; index < definitions.length; index++) {
    assert.ok(allDiagnostics(result).some(d => d.sourcePath.startsWith(`windows[0].groups[${index}]`)), `conflicting definition ${index} accounted for`);
  }
});

test('collections: ambiguous definitions with no associated tabs remain diagnosed serialized candidates', { skip }, () => {
  const result = parse(direct([], { definitions: [metadata(), { ...metadata(), name: 'Other definition' }] }));
  assert.equal(result.status, 'partial'); assert.equal(result.groups.length, 2);
  assert.deepEqual(result.groups.map(group => group.key), ['windows[0].groups[0]', 'windows[0].groups[1]']);
  assert.ok(result.groups.every(group => group.tabs.length === 0 && group.diagnostics.length > 0 && !group.provenance.inferred));
});

test('collections: inferred groups consume independent emitted-group capacity', { skip }, () => {
  const value = direct([{ ...state('a'), groupId: 'orphan-a' }, { ...state('b'), groupId: 'orphan-b' }], { definitions: [] });
  const exact = parse(value, { maxGroups: 2, maxTabs: 2 });
  assert.equal(exact.status, 'partial'); assert.equal(exact.groups.length, 2);
  terminalLimit(parse(value, { maxGroups: 1, maxTabs: 2 }));
});

test('collections: invalid reference types are diagnosed without coercion or invented inferred groups', { skip }, () => {
  for (const value of [null, 7, true, {}, [], '']) {
    const result = parse(direct([{ ...state(), groupId: value }]));
    assert.equal(result.status, 'partial'); assert.ok(result.groups.every(group => !group.provenance.inferred));
    assert.equal(result.groups.flatMap(group => group.tabs).length, 0);
    assert.ok(allDiagnostics(result).some(d => d.sourcePath === 'windows[0].tabs[0].groupId'));
  }
  const numeric = parse(direct([{ ...state(), groupId: '7' }], { definitions: [{ ...metadata(), id: 7 }] }));
  assert.equal(numeric.status, 'partial');
  assert.ok(numeric.groups.some(group => group.provenance.inferred && group.sourceGroupId === '7'));
});

for (const closed of [false, true]) {
  const collection = closed ? '_closedWindows' : 'windows';
  test(`collections: ${collection}.groups embedded wrapped and direct sources stay separate`, { skip }, () => {
    const value = direct([state('direct')], { closed });
    value[collection][0].groups[0].tabs = [{ state: state('wrapped') }];
    const result = parse(value), path = `${collection}[0].groups[0]`;
    assert.equal(result.status, 'partial'); assert.equal(result.groups.length, 2);
    const directGroup = result.groups.find(group => group.key === path), wrapped = result.groups.find(group => group.key === `${path}::wrapped`);
    assert.ok(directGroup); assert.ok(wrapped);
    assert.equal(directGroup.tabs[0].url, state('direct').entries[0].url);
    assert.equal(wrapped.tabs[0].url, state('wrapped').entries[0].url);
    assert.equal(wrapped.provenance.sourcePath, path); assert.equal(wrapped.tabs[0].sourcePath, `${path}.tabs[0]`);
    assert.equal(wrapped.tabs[0].key, `${path}.tabs[0]`);
    assert.ok(directGroup.diagnostics.length); assert.ok(wrapped.diagnostics.length);
    const wrappedOnly = structuredClone(value); wrappedOnly[collection][0].tabs = [];
    const only = parse(wrappedOnly);
    assert.equal(only.status, 'ok'); assert.equal(only.groups.length, 1); assert.equal(only.groups[0].key, path);
    assert.equal(only.groups[0].tabs[0].sourcePath, `${path}.tabs[0]`);
  });
}

test('collections: malformed wrapped siblings and damaged-only collections remain explicit', { skip }, () => {
  const value = adapters.find(adapter => adapter.name === 'windows.closedGroups').make([state(), state('last')]);
  value.windows[0].closedGroups[0].tabs.splice(1, 0, null);
  const result = parse(value);
  assert.equal(result.status, 'partial'); assert.equal(result.groups[0].tabs.length, 3);
  assert.equal(result.groups[0].tabs[1].sourceContext, 'invalid');
  assert.equal(result.groups[0].tabs[2].sourcePath, 'windows[0].closedGroups[0].tabs[2]');
  assert.equal(result.groups[0].tabs[2].url, state('last').entries[0].url);
  const damaged = parse({ ...envelope(), windows: [{ groups: 'damaged', tabs: [] }] });
  assert.notEqual(damaged.status, 'ok'); assert.ok(allDiagnostics(damaged).length > 0);
});

test('collections: prototype-looking IDs and cross-window equality never create inherited associations', { skip }, () => {
  for (const id of ['__proto__', 'constructor', 'toString']) {
    const result = parse(direct([{ ...state(), groupId: id }], { definitions: [{ ...metadata(), id }] }));
    assert.equal(result.status, 'ok'); assert.equal(result.groups.length, 1);
    assert.equal(result.groups[0].tabs.length, 1); assert.equal(result.groups[0].sourceGroupId, id);
  }
  verifyComplete(parse(input)); assert.equal({}.polluted, undefined);
});

test('collections: repair diagnostics remain bounded globally rather than truncated', { skip }, () => {
  const value = direct([{ ...state('a'), groupId: 'missing' }, { ...state('b'), groupId: 'missing' }], { definitions: [] });
  terminalLimit(parse(value, { maxDiagnostics: 1 }));
});
