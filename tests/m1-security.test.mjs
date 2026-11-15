import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { jsonBytes, limits } from './helpers/m1-corpus.mjs';
import { allDiagnostics, savedGroup, selectedRequest, verifyDiagnostics } from './helpers/m1-oracles.mjs';
import { contextSession, contextUrl, securitySession, securitySpec, windowAmplificationSession } from './helpers/security-corpus.mjs';
import { FirefoxFake } from './helpers/firefox-fake.mjs';

async function implementation(variable, local) {
  const configured = process.env[variable];
  const url = configured ? pathToFileURL(resolve(configured)) : new URL(local, import.meta.url);
  return configured || existsSync(url) ? import(url.href) : null;
}
const parser = await implementation('GROUP_RESCUE_PARSER_MODULE', '../dist/session/index.js');
const restorer = await implementation('GROUP_RESCUE_RESTORER_MODULE', '../dist/restore/index.js');
const parserSkip = parser ? false : 'Production parser unavailable; security acceptance not run.';
const restoreSkip = restorer ? false : 'Production restorer unavailable; context validation not run.';
const integrationSkip = parser && restorer ? false : 'Both production modules are required for parse-to-plan security acceptance.';

function limited(result) {
  assert.equal(result.status, 'limit-exceeded');
  assert.deepEqual(result.groups, []);
  assert.equal(result.diagnostics.length, 1, 'terminal limit replaces all accumulated diagnostics');
  assert.equal(allDiagnostics(result).length, 1);
  verifyDiagnostics(result);
}

function parseBeforeGraph(t, session, overrides) {
  const text = typeof session === 'string' ? session : JSON.stringify(session);
  const original = JSON.parse;
  let wholeInputParses = 0;
  t.mock.method(JSON, 'parse', function (value, ...args) {
    // A syntax scanner may decode individual string keys with JSON.parse.
    // The forbidden allocation here is the complete untrusted object graph.
    if (value === text) wholeInputParses++;
    return Reflect.apply(original, this, [value, ...args]);
  });
  const result = parser.parseSession(new TextEncoder().encode(text), { ...limits, ...overrides });
  limited(result);
  assert.equal(wholeInputParses, 0, 'structural overflow rejected before constructing the complete JSON graph');
}

test('M1 security: malformed native contexts remain visible and cannot gain default-context consent', { skip: integrationSkip, timeout: 5_000 }, async t => {
  for (const { name, value } of securitySpec.invalidNativeContexts) {
    await t.test(name, () => {
      const result = parser.parseSession(jsonBytes(contextSession(value)), limits);
      assert.equal(result.status, 'partial'); assert.equal(result.groups.length, 1);
      assert.equal(result.groups[0].tabs.length, 1);
      const group = result.groups[0], [tab] = group.tabs;
      assert.equal(tab.url, contextUrl); assert.equal(tab.title, 'Synthetic current');
      assert.equal(tab.sourceContext, 'invalid'); assert.equal(tab.eligibility, 'invalid-context');
      assert.ok(tab.diagnostics.some(d => d.sourcePath.endsWith('.userContextId')));
      verifyDiagnostics(result);
      const browser = new FirefoxFake(), controller = restorer.createGroupRestorer(browser.api);
      for (const acknowledgedDefaultContainerKeys of [[], [tab.key]]) {
        assert.equal(controller.prepare({ group, selectedTabKeys: [tab.key], acknowledgedDefaultContainerKeys }).status, 'invalid');
      }
      assert.deepEqual(browser.calls, [], 'preparation never calls browser APIs');
    });
  }
});

test('M1 security: absent and numeric-zero native contexts remain default; positive identity needs consent', { skip: integrationSkip }, () => {
  for (const session of [securitySession(), contextSession(0), contextSession(4)]) {
    const result = parser.parseSession(jsonBytes(session), limits);
    assert.equal(result.status, 'ok');
    const group = result.groups[0], [tab] = group.tabs;
    const container = session.savedGroups[0].tabs[0].state.userContextId === 4;
    assert.equal(tab.sourceContext, container ? 'container' : 'default');
    if (container) assert.equal(tab.sourceContainerId, 4);
    const browser = new FirefoxFake(), controller = restorer.createGroupRestorer(browser.api);
    const request = { group, selectedTabKeys: [tab.key], acknowledgedDefaultContainerKeys: [] };
    assert.equal(controller.prepare(request).status, container ? 'invalid' : 'valid');
    assert.equal(controller.prepare({ ...request, acknowledgedDefaultContainerKeys: [tab.key] }).status, 'valid');
    assert.deepEqual(browser.calls, []);
  }
});

const forgedContexts = [
  ['missing context', tab => { delete tab.sourceContext; }],
  ['unknown context', tab => { tab.sourceContext = 'unknown'; }],
  ['invalid context with forged eligible URL', tab => { tab.sourceContext = 'invalid'; tab.eligibility = 'http-https'; }],
  ['default with positive ID', tab => { tab.sourceContext = 'default'; tab.sourceContainerId = 4; }],
  ['default with string zero', tab => { tab.sourceContext = 'default'; tab.sourceContainerId = '0'; }],
  ['default with null ID', tab => { tab.sourceContext = 'default'; tab.sourceContainerId = null; }],
  ['container with missing ID', tab => { tab.sourceContext = 'container'; delete tab.sourceContainerId; }],
  ['container with zero ID', tab => { tab.sourceContext = 'container'; tab.sourceContainerId = 0; }],
  ['container with fractional ID', tab => { tab.sourceContext = 'container'; tab.sourceContainerId = 1.5; }],
  ['container with unsafe ID', tab => { tab.sourceContext = 'container'; tab.sourceContainerId = Number.MAX_SAFE_INTEGER + 1; }],
  ['invalid eligibility with forged default', tab => { tab.eligibility = 'invalid-context'; tab.sourceContext = 'default'; }],
];
test('M1 security: planner rejects forged or inconsistent context independently of parser eligibility', { skip: restoreSkip }, async t => {
  for (const [name, forge] of forgedContexts) {
    await t.test(name, () => {
      const group = savedGroup(); forge(group.tabs[0]);
      const browser = new FirefoxFake(), controller = restorer.createGroupRestorer(browser.api);
      const request = selectedRequest(group); request.acknowledgedDefaultContainerKeys = [group.tabs[0].key];
      assert.equal(controller.prepare(request).status, 'invalid'); assert.deepEqual(browser.calls, []);
    });
  }
});

test('M1 security: an unselected invalid context does not erase valid selected siblings', { skip: restoreSkip }, () => {
  const group = savedGroup(); group.tabs[1].sourceContext = 'invalid'; group.tabs[1].eligibility = 'invalid-context';
  const browser = new FirefoxFake(), controller = restorer.createGroupRestorer(browser.api);
  const result = controller.prepare(selectedRequest(group));
  assert.equal(result.status, 'valid'); assert.equal(result.plan.tabs.length, 3);
  assert.deepEqual(browser.calls, []);
});

test('M1 security: 500,000 malformed windows are rejected before graph or diagnostic amplification', { skip: parserSkip, timeout: 5_000 }, t => {
  parseBeforeGraph(t, windowAmplificationSession(), {
    maxInputBytes: 4 * 1024 * 1024, maxExpandedBytes: 4 * 1024 * 1024,
    maxJsonValues: 2_000_000, maxJsonMembers: 1_000_000,
    maxWindows: securitySpec.amplification.allowedWindows,
    maxDiagnostics: 2, maxGroups: 1, maxTabs: 1, maxHistoryEntries: 1,
  });
});

const emptySession = () => ({ version: ['sessionrestore', 1], windows: [] });
test('M1 security: value budget counts root, arrays and primitives exactly', { skip: parserSkip }, t => {
  // Root + version array + its 2 primitives + windows array = five values.
  assert.equal(parser.parseSession(jsonBytes(emptySession()), { ...limits, maxJsonValues: 5 }).status, 'ok');
  parseBeforeGraph(t, emptySession(), { maxJsonValues: 4 });
});
test('M1 security: unknown padding values and members have independent exact global boundaries', { skip: parserSkip }, async t => {
  // Twelve values and four members, including unknown data, from a hand-counted tree.
  const session = { ...emptySession(), padding: [null, false, 0, 'x', { x: null }] };
  assert.equal(parser.parseSession(jsonBytes(session), { ...limits, maxJsonValues: 12, maxJsonMembers: 4 }).status, 'ok');
  await t.test('values', child => parseBeforeGraph(child, session, { maxJsonValues: 11 }));
  await t.test('members', child => parseBeforeGraph(child, session, { maxJsonMembers: 3 }));
  await t.test('unknown array breadth', child => parseBeforeGraph(child,
    { ...emptySession(), padding: Array(securitySpec.amplification.unknownPaddingValues).fill(null) },
    { maxJsonValues: securitySpec.amplification.allowedJsonValues }));
  await t.test('unknown object breadth', child => parseBeforeGraph(child,
    { ...emptySession(), padding: Object.fromEntries(Array.from({ length: securitySpec.amplification.unknownObjectMembers }, (_, i) => [`x${i}`, null])) },
    { maxJsonMembers: securitySpec.amplification.allowedJsonMembers }));
  await t.test('member totals across sibling objects', child => parseBeforeGraph(child,
    { ...emptySession(), a: { x: 1, y: 2 }, b: { x: 1, y: 2 } }, { maxJsonMembers: 7 }));
});

test('M1 security: escaped member names cannot bypass window or member counts', { skip: parserSkip }, async t => {
  const escapedWindows = '{"version":["sessionrestore",1],"win\\u0064ows":[null,null]}';
  await t.test('window count', child => parseBeforeGraph(child, escapedWindows, { maxWindows: 1 }));
  await t.test('member count', child => parseBeforeGraph(child, escapedWindows, { maxJsonMembers: 1 }));
  await t.test('duplicate key still consumes member capacity', child => parseBeforeGraph(child,
    '{"version":["sessionrestore",1],"windows":[],"pad":0,"p\\u0061d":1}', { maxJsonMembers: 3 }));
});

test('M1 security: member capacity is enforced before decoding and retaining an over-budget key', { skip: parserSkip }, t => {
  const text = '{"version":["sessionrestore",1],"windows":[],"extra\\u004bey":0}';
  const forbiddenToken = '"extra\\u004bey"', original = JSON.parse;
  let keyDecodes = 0, graphParses = 0;
  t.mock.method(JSON, 'parse', function (value, ...args) {
    if (value === forbiddenToken) keyDecodes++;
    if (value === text) graphParses++;
    return Reflect.apply(original, this, [value, ...args]);
  });
  limited(parser.parseSession(new TextEncoder().encode(text), { ...limits, maxJsonMembers: 2 }));
  assert.equal(keyDecodes, 0); assert.equal(graphParses, 0);
});

test('M1 security: window budgets count both collections globally and include malformed candidates', { skip: parserSkip }, async t => {
  const session = { ...emptySession(), windows: [{}, {}], _closedWindows: [{}, {}] };
  assert.equal(parser.parseSession(jsonBytes(session), { ...limits, maxWindows: 4 }).status, 'ok');
  await t.test('global boundary', child => parseBeforeGraph(child, session, { maxWindows: 3 }));
  await t.test('malformed candidates', child => parseBeforeGraph(child,
    { ...emptySession(), windows: [null, false], _closedWindows: [17, []] }, { maxWindows: 3 }));
});

test('M1 security: diagnostics are capped globally across root, group and tab output', { skip: parserSkip }, () => {
  const session = securitySession([{ entries: [{ url: 'about:config' }], index: 1 }]);
  session.windows = [null]; // one root diagnostic
  session.savedGroups[0].name = 7; // one group diagnostic
  // One unsupported-URL tab diagnostic: exactly three in total.
  const exact = parser.parseSession(jsonBytes(session), { ...limits, maxDiagnostics: 3 });
  assert.equal(exact.status, 'partial'); assert.equal(allDiagnostics(exact).length, 3);
  limited(parser.parseSession(jsonBytes(session), { ...limits, maxDiagnostics: 2 }));
  const siblings = securitySession([{ entries: [{ url: 'about:config' }], index: 1 }]);
  siblings.savedGroups.push(structuredClone(siblings.savedGroups[0]));
  limited(parser.parseSession(jsonBytes(siblings), { ...limits, maxDiagnostics: 1 }));
});

test('M1 security: new budget fields reject invalid configurations before consuming input', { skip: parserSkip }, () => {
  for (const field of ['maxJsonValues', 'maxJsonMembers', 'maxWindows', 'maxDiagnostics']) {
    for (const value of [undefined, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => parser.parseSession(jsonBytes(emptySession()), { ...limits, [field]: value }), TypeError, `${field}=${value}`);
    }
  }
});
