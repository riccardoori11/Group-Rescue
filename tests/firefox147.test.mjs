import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { jsonBytes, limits, literalLz4 } from './helpers/m1-corpus.mjs';
import { allDiagnostics, verifyDiagnostics } from './helpers/m1-oracles.mjs';

/* Firefox 147 serialization shapes established from the installed build's
 * SessionStore/TabState/SessionWriter source (src/session/firefox147-serialization.md).
 * The fixtures are source-derived, not browser captures. */
const root = new URL('../fixtures/firefox147/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, root)));
const userShape = read('user-shape.json');
const deferred = read('deferred-session.json');
const configured = process.env.GROUP_RESCUE_PARSER_MODULE;
const moduleUrl = configured ? pathToFileURL(resolve(configured)) : new URL('../dist/session/index.js', import.meta.url);
const parser = configured || existsSync(moduleUrl) ? await import(moduleUrl.href) : null;
const skip = parser ? false : 'Build the parser; missing implementation is not acceptance.';
const parse = (value, overrides = {}) => parser.parseSession(jsonBytes(value), { ...limits, ...overrides });
const codes = result => allDiagnostics(result).map(item => `${item.code}@${item.sourcePath}`);
const url = path => `https://ff147.example.invalid/${path}`;
const state = (path, extra = {}) => ({ entries: [{ url: url(path), title: path }], index: 1, userContextId: 0, ...extra });
const closedTab = (stateValue, extra = {}) => ({ state: stateValue, title: 't', image: null, pos: 0, closedAt: 1, closedInTabGroupId: null, sourceWindowId: 'window0', closedId: 1, ...extra });
const envelope = windows => ({ version: ['sessionrestore', 1], windows, _closedWindows: [], savedGroups: [] });

function group(result, key) {
  const found = result.groups.find(item => item.key === key);
  assert.ok(found, `group ${key}`);
  return found;
}

test('firefox147: fixture integrity and the user-reported top-level and closed-tab shapes', () => {
  const provenance = read('provenance.json');
  assert.equal(provenance.browserCapture, false);
  for (const [name, recorded] of Object.entries(provenance.files)) {
    const bytes = readFileSync(new URL(name, root));
    assert.equal(bytes.length, recorded.bytes, name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), recorded.sha256, name);
  }
  assert.deepEqual(Object.keys(userShape).sort(),
    ['_closedWindows', 'cookies', 'global', 'savedGroups', 'selectedWindow', 'session', 'version', 'windows']);
  const windows = [...userShape.windows, ...userShape._closedWindows];
  for (const window of windows) {
    for (const key of ['_closedTabs', '_lastClosedTabGroupCount', 'closedGroups', 'groups', 'lastClosedTabGroupId']) assert.ok(Object.hasOwn(window, key));
    assert.equal(window.groups.length + window.closedGroups.length, 0);
    assert.ok(window.tabs.every(tab => !Object.hasOwn(tab, 'groupId')));
    for (const closed of window._closedTabs) {
      assert.deepEqual(Object.keys(closed).sort(), ['closedAt', 'closedId', 'closedInTabGroupId', 'image', 'pos', 'sourceWindowId', 'state', 'title']);
      assert.equal(closed.closedInTabGroupId, null);
    }
  }
  assert.equal(userShape.savedGroups.length, 0);
});

test('firefox147: groups that survive only as _closedTabs state.groupId are recovered, not reported as zero groups', { skip }, () => {
  for (const result of [parse(userShape), parser.parseSession(literalLz4(jsonBytes(userShape)), limits)]) {
    assert.equal(result.status, 'partial', 'inferred repairs are partial by policy');
    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(result.groups.map(item => item.key), [
      'windows[0]._closedTabs[0]::inferred-group',
      'windows[0]._closedTabs[2]::inferred-group',
      '_closedWindows[0]._closedTabs[0]::inferred-group',
    ]);
    const vanished = group(result, 'windows[0]._closedTabs[0]::inferred-group');
    assert.deepEqual(vanished.provenance, { collection: 'windows.groups', sourcePath: 'windows[0]._closedTabs',
      windowLifecycle: 'unknown', windowOrdinal: 0, inferred: true });
    assert.equal(vanished.sourceGroupId, '1766000000002-17');
    assert.equal(vanished.title, 'Recovered group');
    assert.equal(vanished.color, undefined);
    assert.deepEqual(vanished.diagnostics.map(item => item.code), ['closed-tabs-from-group', 'inferred-group']);
    // Source-array order, current history entry, duplicate URL occurrences kept.
    assert.deepEqual(vanished.tabs.map(tab => [tab.sourcePath, tab.ordinal, tab.url, tab.eligibility]), [
      ['windows[0]._closedTabs[0]', 0, url('vanished-b2'), 'http-https'],
      ['windows[0]._closedTabs[3]', 3, url('vanished-b2'), 'http-https'],
      ['windows[0]._closedTabs[4]', 4, url('vanished-b1'), 'http-https'],
    ]);
    assert.equal(new Set(result.groups.flatMap(item => item.tabs.map(tab => tab.key))).size, 5);
    // The ungrouped closed tab stays outside recovery groups.
    assert.ok(!result.groups.some(item => item.tabs.some(tab => tab.url === url('ungrouped-closed'))));
    const closedWindow = group(result, '_closedWindows[0]._closedTabs[0]::inferred-group');
    assert.equal(closedWindow.provenance.collection, '_closedWindows.groups');
    assert.equal(closedWindow.tabs[0].url, url('closed-window-vanished'));
    verifyDiagnostics(result);
  }
});

test('firefox147: deferred session, deleted group, converted closed window, blank tab and closed tabs from an open group', { skip }, () => {
  const result = parse(deferred);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.groups.map(item => [item.key, item.provenance.collection, item.title]), [
    ['savedGroups[0]', 'savedGroups', 'Converted'],
    ['windows[0].groups[0]', 'windows.groups', 'Work'],
    ['windows[0].closedGroups[0]', 'windows.closedGroups', 'Deleted'],
    ['windows[0].groups[0]::closed-tabs', 'windows.groups', 'Work'],
    ['_closedWindows[0].groups[0]::closed-tabs', '_closedWindows.groups', 'Converted'],
    ['lastSessionState._closedWindows[0].closedGroups[0]', '_closedWindows.closedGroups', 'Previous deleted'],
  ]);
  // The closed window's converted group is the same object as savedGroups[0].
  assert.deepEqual(group(result, 'savedGroups[0]').diagnostics.map(item => [item.code, item.sourcePath]), [
    ['merged-duplicate-group-source', '_closedWindows[0].groups[0]'],
    ['merged-duplicate-group-source', '_closedWindows[0].groups[0]::wrapped'],
  ]);
  const work = group(result, 'windows[0].groups[0]');
  assert.deepEqual(work.diagnostics, []);
  assert.deepEqual(work.tabs.map(tab => [tab.sourcePath, tab.eligibility, tab.url]), [
    ['windows[0].tabs[0]', 'http-https', url('work-1')],
    ['windows[0].tabs[1]', 'missing-url', undefined],
    ['windows[0].tabs[2]', 'http-https', url('work-2')],
  ]);
  assert.deepEqual(work.tabs[1].diagnostics.map(item => [item.code, item.severity]), [['empty-history', 'warning']]);
  const closedFromWork = group(result, 'windows[0].groups[0]::closed-tabs');
  assert.equal(closedFromWork.provenance.inferred, undefined);
  assert.equal(closedFromWork.provenance.sourcePath, 'windows[0].groups[0]');
  assert.equal(closedFromWork.color, 'blue');
  assert.deepEqual(closedFromWork.diagnostics.map(item => item.code), ['closed-tabs-from-group']);
  assert.deepEqual(closedFromWork.tabs.map(tab => tab.sourcePath), ['windows[0]._closedTabs[0]']);
  const deleted = group(result, 'windows[0].closedGroups[0]');
  assert.deepEqual(deleted.tabs.map(tab => tab.url), [url('deleted-1'), url('deleted-2')]);
  const previous = group(result, 'lastSessionState._closedWindows[0].closedGroups[0]');
  assert.equal(previous.provenance.sourcePath, 'lastSessionState._closedWindows[0].closedGroups[0]');
  assert.equal(previous.provenance.windowOrdinal, 0);
  assert.equal(previous.tabs[0].sourcePath, 'lastSessionState._closedWindows[0].closedGroups[0].tabs[0]');
  verifyDiagnostics(result);
});

test('firefox147: closed tabs from an unambiguous same-window group are an ordinary candidate with status ok', { skip }, () => {
  const result = parse(envelope([{ tabs: [state('open', { groupId: 'g' })], groups: [{ id: 'g', name: 'Work', color: 'gray', collapsed: true }],
    closedGroups: [], _closedTabs: [closedTab(state('closed-1', { groupId: 'g' })), closedTab(state('other'))] }]));
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.groups.map(item => item.key), ['windows[0].groups[0]', 'windows[0].groups[0]::closed-tabs']);
  const closed = result.groups[1];
  assert.equal(closed.color, 'grey'); assert.equal(closed.collapsed, true);
  assert.deepEqual(closed.tabs.map(tab => [tab.key, tab.url]), [['windows[0].groups[0]::closed-tabs::windows[0]._closedTabs[0]', url('closed-1')]]);
});

test('firefox147: closed-tab metadata comes from closedGroups too, but never from ambiguous or other-window definitions', { skip }, () => {
  const fromClosed = parse(envelope([{ tabs: [], groups: [], closedGroups: [{ id: 'd', name: 'Deleted', color: 'red', collapsed: false, tabs: [closedTab(state('kept', { groupId: 'd' }), { closedInTabGroupId: 'd' })] }],
    _closedTabs: [closedTab(state('earlier', { groupId: 'd' }))] }]));
  assert.equal(fromClosed.status, 'ok');
  const borrowed = group(fromClosed, 'windows[0].closedGroups[0]::closed-tabs');
  assert.equal(borrowed.provenance.collection, 'windows.closedGroups');
  assert.equal(borrowed.title, 'Deleted');

  const ambiguous = parse(envelope([{ tabs: [], groups: [{ id: 'x', name: 'A' }], closedGroups: [{ id: 'x', name: 'B', tabs: [] }],
    _closedTabs: [closedTab(state('closed', { groupId: 'x' }))] }]));
  assert.equal(ambiguous.status, 'partial');
  const inferred = group(ambiguous, 'windows[0]._closedTabs[0]::inferred-group');
  assert.equal(inferred.provenance.inferred, true); assert.equal(inferred.title, 'Recovered group');
  assert.ok(codes(ambiguous).includes('ambiguous-group-reference@windows[0]._closedTabs[0].state.groupId'));

  const otherWindow = parse(envelope([{ tabs: [], groups: [{ id: 'y', name: 'Elsewhere' }] },
    { tabs: [], groups: [], _closedTabs: [closedTab(state('closed', { groupId: 'y' }))] }]));
  assert.equal(group(otherWindow, 'windows[1]._closedTabs[0]::inferred-group').provenance.inferred, true);
  verifyDiagnostics(ambiguous);
});

test('firefox147: malformed closed tabs and references are diagnosed while valid siblings survive', { skip }, () => {
  const result = parse(envelope([{ tabs: [], groups: [], _closedTabs: [
    null,
    closedTab('not-a-state'),
    closedTab(state('bad-id', { groupId: 7 })),
    closedTab(state('unexpected'), { closedInTabGroupId: 'u' }),
    closedTab(state('conflict', { groupId: 'a' }), { closedInTabGroupId: 'b' }),
    closedTab(state('bad-closed-in', { groupId: 'a' }), { closedInTabGroupId: 5 }),
  ] }, { tabs: [], groups: [], _closedTabs: {} }]));
  assert.equal(result.status, 'partial');
  assert.deepEqual(codes(result).filter(item => !item.startsWith('closed-tabs-from-group') && !item.startsWith('inferred-group')), [
    'invalid-closed-tab@windows[0]._closedTabs[0]',
    'invalid-closed-tab@windows[0]._closedTabs[1].state',
    'invalid-group-reference@windows[0]._closedTabs[2].state.groupId',
    'unexpected-closed-tab-group-reference@windows[0]._closedTabs[3].closedInTabGroupId',
    'conflicting-group-reference@windows[0]._closedTabs[4].closedInTabGroupId',
    'invalid-group-reference@windows[0]._closedTabs[5].closedInTabGroupId',
    'invalid-closed-tabs@windows[1]._closedTabs',
  ]);
  assert.deepEqual(result.groups.map(item => [item.key, item.sourceGroupId, item.tabs.map(tab => tab.url)]), [
    ['windows[0]._closedTabs[3]::inferred-group', 'u', [url('unexpected')]],
    ['windows[0]._closedTabs[4]::inferred-group', 'a', [url('conflict'), url('bad-closed-in')]],
  ]);
  verifyDiagnostics(result);
});

test('firefox147: null history index (final shutdown trim of an absent index) selects the final entry; zero stays invalid', { skip }, () => {
  const saved = tabState => ({ version: ['sessionrestore', 1], windows: [], savedGroups: [{ id: 's', name: 'S', color: 'blue', collapsed: false, tabs: [{ state: tabState }] }] });
  const entries = [{ url: url('old') }, { url: url('current') }];
  const nulled = parse(saved({ entries, index: null }));
  assert.equal(nulled.status, 'ok');
  assert.equal(nulled.groups[0].tabs[0].url, url('current'));
  assert.deepEqual(nulled.groups[0].tabs[0].diagnostics.map(item => item.code), ['null-history-index']);
  const zero = parse(saved({ entries, index: 0 }));
  assert.equal(zero.groups[0].tabs[0].eligibility, 'invalid-history');
  const blankWithIndex = parse(saved({ entries: [], index: 1 }));
  assert.equal(blankWithIndex.status, 'partial');
  assert.equal(blankWithIndex.groups[0].tabs[0].eligibility, 'invalid-history');
  const blank = parse(saved({ entries: [] }));
  assert.equal(blank.status, 'ok');
  assert.equal(blank.groups[0].tabs[0].eligibility, 'missing-url');
  assert.equal(blank.groups[0].tabs[0].url, undefined);
});

test('firefox147: unsupported or malformed lastSessionState is reported explicitly, never silently skipped', { skip }, () => {
  const base = () => ({ version: ['sessionrestore', 1], windows: [], savedGroups: [{ id: 's', name: 'S', tabs: [{ state: state('kept') }] }] });
  const future = parse({ ...base(), lastSessionState: { version: ['sessionrestore', 2], windows: [], savedGroups: [{ id: 'z', name: 'Z', tabs: [{ state: state('future') }] }] } });
  assert.equal(future.status, 'partial');
  assert.deepEqual(future.diagnostics.map(item => item.code), ['unsupported-last-session-version']);
  assert.equal(future.groups.length, 1);
  const nested = parse({ ...base(), lastSessionState: { windows: [], savedGroups: [{ id: 'p', name: 'P', tabs: [{ state: state('previous') }] }], lastSessionState: { windows: [] } } });
  assert.deepEqual(nested.diagnostics.map(item => item.code), ['unsupported-nested-session']);
  assert.deepEqual(nested.groups.map(item => item.key), ['savedGroups[0]', 'lastSessionState.savedGroups[0]']);
  const malformed = parse({ ...base(), lastSessionState: [] });
  assert.deepEqual(malformed.diagnostics.map(item => item.code), ['invalid-last-session']);
  const noWindows = parse({ ...base(), lastSessionState: { savedGroups: [] } });
  assert.deepEqual(noWindows.diagnostics.map(item => [item.code, item.sourcePath]), [['invalid-window-collection', 'lastSessionState.windows']]);
});

test('firefox147: closed tabs and previous-session windows consume serialized budgets before JSON.parse', { skip }, () => {
  const closedTabs = n => envelope([{ tabs: [], groups: [], _closedTabs: Array.from({ length: n }, (_, i) => closedTab(state(`t${i}`))) }]);
  assert.equal(parse(closedTabs(3), { maxTabs: 3 }).status, 'ok');
  const overTabs = parse(closedTabs(4), { maxTabs: 3 });
  assert.equal(overTabs.status, 'limit-exceeded'); assert.equal(overTabs.diagnostics[0].code, 'max-tabs');
  const overHistory = parse(closedTabs(4), { maxHistoryEntries: 3 });
  assert.equal(overHistory.diagnostics[0].code, 'max-history-entries');
  const previous = { version: ['sessionrestore', 1], windows: [{ tabs: [] }], lastSessionState: { windows: [{ tabs: [] }], _closedWindows: [{ tabs: [] }] } };
  assert.equal(parse(previous, { maxWindows: 3 }).status, 'ok');
  const overWindows = parse(previous, { maxWindows: 2 });
  assert.equal(overWindows.status, 'limit-exceeded'); assert.equal(overWindows.diagnostics[0].code, 'max-windows');
});

function closedWindowSession({ windowCollection = '_closedWindows', wrappedUrls = ['a', 'b', 'c'], savedUrls = wrappedUrls,
  directUrls = wrappedUrls, savedName = 'Trip', extraSaved = [] } = {}) {
  const id = '1766000000020-9';
  const metadata = name => ({ id, name, color: 'purple', collapsed: false, saveOnWindowClose: true, saved: true, closedAt: 2, windowClosedId: 4 });
  const wrapped = urls => urls.map(path => ({ state: state(path, { groupId: id }), title: path, image: null, closedAt: 2, closedId: 3 }));
  const closedWindow = { tabs: [state('other'), ...directUrls.map(path => state(path, { groupId: id }))],
    groups: [{ ...metadata('Trip'), tabs: wrapped(wrappedUrls) }], closedGroups: [], _closedTabs: [] };
  return { version: ['sessionrestore', 1], windows: windowCollection === 'windows' ? [{ tabs: [state('main')] }, closedWindow] : [{ tabs: [state('main')] }],
    _closedWindows: windowCollection === '_closedWindows' ? [closedWindow] : [],
    savedGroups: [{ ...metadata('Kept'), tabs: wrapped(['kept']) }, { ...metadata(savedName), tabs: wrapped(savedUrls) }, ...extraSaved] };
}

test('firefox147: regression - a group in a closed window is one candidate, not three (shared savedGroups object)', { skip }, () => {
  for (const [windowCollection, windowPath] of [['_closedWindows', '_closedWindows[0]'], ['windows', 'windows[1]']]) {
    const result = parse(closedWindowSession({ windowCollection }));
    assert.equal(result.status, 'ok', windowCollection);
    const trip = result.groups.filter(item => item.sourceGroupId === '1766000000020-9' && item.title === 'Trip');
    assert.deepEqual(trip.map(item => item.key), ['savedGroups[1]']);
    assert.deepEqual(trip[0].tabs.map(tab => tab.url), [url('a'), url('b'), url('c')]);
    assert.deepEqual(trip[0].diagnostics.map(item => [item.code, item.severity, item.sourcePath]), [
      ['merged-duplicate-group-source', 'warning', `${windowPath}.groups[0]`],
      ['merged-duplicate-group-source', 'warning', `${windowPath}.groups[0]::wrapped`],
    ]);
    verifyDiagnostics(result);
  }
});

test('firefox147: copies whose tabs, order or metadata differ are never collapsed', { skip }, () => {
  const keysOf = value => parse(value).groups.filter(item => item.sourceGroupId === '1766000000020-9' && item.title !== 'Kept').map(item => item.key);
  // The closed window's direct and wrapped candidates of ONE record are still
  // identical to each other and collapse; the differing saved copy stays.
  const all = ['savedGroups[1]', '_closedWindows[0].groups[0]::wrapped'];
  assert.deepEqual(keysOf(closedWindowSession({ savedUrls: ['a', 'b'] })), all, 'missing tab');
  assert.deepEqual(keysOf(closedWindowSession({ savedUrls: ['a', 'c', 'b'] })), all, 'order');
  assert.deepEqual(keysOf(closedWindowSession({ savedName: 'Renamed' })), all, 'metadata');
  // Direct tabs differ from the shared record: the record pair still collapses,
  // the differing direct candidate stays separate.
  assert.deepEqual(keysOf(closedWindowSession({ directUrls: ['a', 'b', 'c', 'd'] })), ['savedGroups[1]', '_closedWindows[0].groups[0]']);
  // Two equal savedGroups records make the pairing ambiguous: nothing collapses
  // except the closed window's own direct/wrapped candidates of one record.
  const twice = closedWindowSession();
  twice.savedGroups.push(structuredClone(twice.savedGroups[1]));
  assert.deepEqual(keysOf(twice), ['savedGroups[1]', 'savedGroups[2]', '_closedWindows[0].groups[0]::wrapped']);
});
