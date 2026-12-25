import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { savedGroup, selectedRequest } from './helpers/m1-oracles.mjs';
import { deferred } from './helpers/firefox-fake.mjs';

const moduleUrl = process.env.GROUP_RESCUE_APPLICATION_MODULE
  ? pathToFileURL(resolve(process.env.GROUP_RESCUE_APPLICATION_MODULE))
  : new URL('../dist/app/controller.js', import.meta.url);
const { createRecoveryApplication } = await import(moduleUrl.href);

const file = name => new File([new Uint8Array([123, 125])], name, { type: 'application/json' });
function parsed(title = 'Synthetic import') {
  const group = savedGroup(); group.title = title;
  return { status: 'ok', encoding: 'json', groups: [group], diagnostics: [] };
}
function snapshot(overrides = {}) {
  return { operationId: 'operation-1', planId: 'plan-1', revision: 1,
    stage: 'settled', status: 'partial', grouping: 'applied',
    metadata: { title: 'applied', color: 'applied', collapsed: 'failed' },
    cancellation: { requested: false }, outcomes: [], diagnostics: [], ...overrides };
}
function setup({ parser, restoreAllowed, ...hooks } = {}) {
  const calls = [], parserCalls = [];
  let latest;
  const restorer = {
    prepare(request) {
      calls.push({ name: 'prepare', request });
      return hooks.prepare?.(request) ?? { status: 'valid', plan: {
        planId: 'plan-1', groupKey: request.group.key, metadata: { title: request.group.title },
        tabs: [{ key: request.selectedTabKeys[0], ordinal: 0, url: request.group.tabs[0].url, context: 'default' }],
      } };
    },
    async restore(planId, options) {
      calls.push({ name: 'restore', planId, options });
      latest = await (hooks.restore?.(planId, options) ?? snapshot()); return latest;
    },
    getSnapshot(operationId) {
      calls.push({ name: 'getSnapshot', operationId });
      return hooks.getSnapshot ? hooks.getSnapshot(operationId) : latest;
    },
    async retry(request, options) {
      calls.push({ name: 'retry', request, options });
      latest = await (hooks.retry?.(request, options) ?? snapshot({ revision: 10, status: 'complete' })); return latest;
    },
    async clear() { calls.push({ name: 'clear' }); await hooks.clear?.(); },
  };
  const options = { parser: { async parseFile(input, limits, signal) {
    parserCalls.push({ file: input, limits, signal });
    return parser ? parser(input, limits, signal) : parsed();
  } }, restorer, ...(restoreAllowed === undefined ? {} : { restoreAllowed }) };
  return { app: createRecoveryApplication(options), calls, parserCalls, options,
    setLatest(value) { latest = value; } };
}
function selection(group = savedGroup()) {
  const request = selectedRequest(group);
  return { groupKey: group.key, selectedTabKeys: request.selectedTabKeys,
    acknowledgedDefaultContainerKeys: request.acknowledgedDefaultContainerKeys };
}
const imports = () => ({ first: deferred(), second: deferred(), firstStarted: deferred(), secondStarted: deferred() });

test('application: initial subscription is immediate, unsubscribe works and observer errors do not own bookkeeping', async () => {
  const { app } = setup();
  const states = [], unsubscribe = app.subscribe(state => states.push(state));
  assert.equal(states.length, 1); assert.equal(states[0].phase, 'empty');
  app.subscribe(() => { throw new Error('Synthetic observer error'); });
  await app.importFile(file('synthetic.json'));
  assert.equal(app.getState().phase, 'preview'); assert.equal(app.getState().parseResult.groups.length, 1);
  assert.ok(states.some(state => state.phase === 'parsing'));
  unsubscribe(); const count = states.length;
  await app.clear(); assert.equal(states.length, count); assert.equal(app.getState().phase, 'empty');
});

test('application: FileParser receives the selected local File, all v2 budgets and an AbortSignal', async () => {
  const { app, parserCalls } = setup(), input = file('copied-session.jsonlz4');
  await app.importFile(input);
  assert.equal(parserCalls.length, 1); assert.equal(parserCalls[0].file, input);
  assert.ok(parserCalls[0].signal instanceof AbortSignal);
  for (const field of ['maxInputBytes', 'maxExpandedBytes', 'maxGroups', 'maxTabs', 'maxHistoryEntries',
    'maxJsonValues', 'maxJsonMembers', 'maxWindows', 'maxDiagnostics', 'maxNestingDepth', 'maxDurationMs']) {
    assert.ok(Number.isSafeInteger(parserCalls[0].limits[field]) && parserCalls[0].limits[field] > 0, field);
  }
  assert.equal(app.getState().fileName, input.name);
});

test('application: a newer import aborts the older one and stale successful results cannot replace it', { timeout: 5_000 }, async () => {
  const d = imports();
  const { app, parserCalls } = setup({ parser(input) {
    if (input.name === 'first.json') { d.firstStarted.resolve(); return d.first.promise; }
    d.secondStarted.resolve(); return d.second.promise;
  } });
  const first = app.importFile(file('first.json')); await d.firstStarted.promise;
  const second = app.importFile(file('second.json')); await d.secondStarted.promise;
  assert.equal(parserCalls[0].signal.aborted, true);
  d.second.resolve(parsed('Second result')); await second;
  d.first.resolve(parsed('Stale first result')); await first;
  assert.equal(app.getState().fileName, 'second.json');
  assert.equal(app.getState().parseResult.groups[0].title, 'Second result');
});

test('application: stale read rejection cannot overwrite the newer preview with an error', { timeout: 5_000 }, async () => {
  const d = imports();
  const { app } = setup({ parser(input) {
    if (input.name === 'first.json') { d.firstStarted.resolve(); return d.first.promise; }
    return parsed('Current result');
  } });
  const first = app.importFile(file('first.json')); await d.firstStarted.promise;
  await app.importFile(file('second.json'));
  d.first.reject(new Error('SYNTHETIC_PRIVATE_MARKER')); await first;
  assert.equal(app.getState().parseResult.groups[0].title, 'Current result');
  assert.doesNotMatch(JSON.stringify(app.getState()), /SYNTHETIC_PRIVATE_MARKER/);
});

test('application: cancel aborts a pending parse and invalidates even an uncooperative late result', { timeout: 5_000 }, async () => {
  const started = deferred(), result = deferred();
  const { app, parserCalls } = setup({ parser() { started.resolve(); return result.promise; } });
  const importing = app.importFile(file('cancelled.json')); await started.promise;
  app.cancel(); assert.equal(parserCalls[0].signal.aborted, true); assert.equal(app.getState().phase, 'empty');
  result.resolve(parsed('Must never reappear')); await importing;
  assert.equal(app.getState().phase, 'empty'); assert.equal(app.getState().parseResult, undefined);
  assert.equal(app.getState().fileName, undefined);
});

test('application: clear drops pending-import references immediately and late parsing cannot repopulate them', { timeout: 5_000 }, async () => {
  const started = deferred(), result = deferred();
  const { app, parserCalls } = setup({ parser() { started.resolve(); return result.promise; } });
  const importing = app.importFile(file('cleared.json')); await started.promise;
  const clearing = app.clear();
  assert.equal(app.getState().phase, 'clearing'); assert.equal(app.getState().fileName, undefined);
  assert.equal(app.getState().parseResult, undefined); assert.equal(parserCalls[0].signal.aborted, true);
  await clearing; result.resolve(parsed('Stale cleared data')); await importing;
  assert.equal(app.getState().phase, 'empty'); assert.equal(app.getState().parseResult, undefined);
});

for (const configured of [undefined, false]) {
  test(`application: ${configured === undefined ? 'default' : 'explicit false'} restore gate blocks restore and retry before any restorer call`, async () => {
    const { app, calls } = setup({ restoreAllowed: configured });
    await app.importFile(file('preview.json')); calls.length = 0;
    await app.restore(selection()); await app.retry();
    assert.equal(app.getState().restoreAllowed, false);
    assert.deepEqual(calls, [], 'false gate must also avoid prepare and getSnapshot');
  });
}

test('application: mutating exposed state, observer projections or options cannot turn on the closed gate', async () => {
  const { app, calls, options } = setup({ restoreAllowed: false });
  options.restoreAllowed = true;
  const alter = state => { try { state.restoreAllowed = true; } catch (error) { assert.ok(error instanceof TypeError); } };
  alter(app.getState()); app.subscribe(alter);
  await app.importFile(file('preview.json')); calls.length = 0;
  alter(app.getState()); await app.restore(selection()); await app.retry();
  assert.equal(app.getState().restoreAllowed, false); assert.deepEqual(calls, []);
});

test('application: only the selected loaded group, occurrence keys and explicit consent are passed to prepare', async () => {
  const result = parsed(); result.groups[0].tabs[2].sourceContext = 'container'; result.groups[0].tabs[2].sourceContainerId = 7;
  const { app, calls } = setup({ restoreAllowed: true, parser: () => result });
  await app.importFile(file('selection.json'));
  const chosen = selection(result.groups[0]); chosen.acknowledgedDefaultContainerKeys = [result.groups[0].tabs[2].key];
  await app.restore(chosen);
  const prepared = calls.find(call => call.name === 'prepare');
  assert.deepEqual(prepared.request.group, result.groups[0]);
  assert.deepEqual(prepared.request.selectedTabKeys, chosen.selectedTabKeys);
  assert.deepEqual(prepared.request.acknowledgedDefaultContainerKeys, chosen.acknowledgedDefaultContainerKeys);
  assert.equal(calls.filter(call => call.name === 'restore').length, 1);
  assert.equal(calls.find(call => call.name === 'restore').planId, 'plan-1');
  assert.equal(app.getState().phase, 'preview'); assert.ok(app.getState().operation);
});

test('application: unknown groups and rejected selection/consent never start restoration', async () => {
  const { app, calls } = setup({ restoreAllowed: true, prepare: () => ({ status: 'invalid', diagnostics: [{
    code: 'consent-required', severity: 'error', sourcePath: 'selection', message: 'Acknowledge the selected container fallback.',
  }] }) });
  await app.importFile(file('selection.json')); calls.length = 0;
  await app.restore({ ...selection(), groupKey: 'not-loaded' }); assert.deepEqual(calls, []);
  await app.restore(selection());
  assert.deepEqual(calls.map(call => call.name), ['prepare']);
  assert.equal(app.getState().phase, 'preview'); assert.match(app.getState().notice, /Acknowledge/);
});

test('application: concurrent restore/import/retry commands cannot replace an in-flight operation', { timeout: 5_000 }, async () => {
  const entered = deferred(), result = deferred();
  const { app, calls, parserCalls } = setup({ restoreAllowed: true, restore() { entered.resolve(); return result.promise; } });
  await app.importFile(file('active.json'));
  const running = app.restore(selection()); await entered.promise;
  await app.restore(selection()); await app.importFile(file('replacement.json')); await app.retry();
  assert.equal(app.getState().phase, 'restoring'); assert.equal(app.getState().fileName, 'active.json');
  assert.equal(parserCalls.length, 1); assert.equal(calls.filter(call => call.name === 'restore').length, 1);
  assert.equal(calls.filter(call => call.name === 'prepare').length, 1);
  result.resolve(snapshot()); await running;
});

test('application: restore cancellation signals the attempt while preserving its fulfilled result', { timeout: 5_000 }, async () => {
  const entered = deferred(), result = deferred();
  const { app, calls } = setup({ restoreAllowed: true, restore() { entered.resolve(); return result.promise; } });
  await app.importFile(file('cancel-restore.json'));
  const running = app.restore(selection()); await entered.promise;
  app.cancel(); assert.equal(calls.find(call => call.name === 'restore').options.signal.aborted, true);
  assert.equal(app.getState().phase, 'restoring'); assert.match(app.getState().notice, /Cancellation requested/);
  const retained = snapshot({ status: 'cancelled', cancellation: { requested: true, observedAt: 'creating' } });
  result.resolve(retained); await running;
  assert.deepEqual(app.getState().operation, retained); assert.equal(app.getState().phase, 'preview');
  assert.equal(app.getState().notice, undefined, 'a settled restore must not keep the stale cancellation notice');
});

test('application: clear coalesces disposal, blocks commands and drains a fulfilled in-flight action', { timeout: 5_000 }, async () => {
  const entered = deferred(), result = deferred(), disposing = deferred();
  let clearing = false;
  const { app, calls, parserCalls } = setup({ restoreAllowed: true,
    restore() { entered.resolve(); return result.promise; }, clear() { if (clearing) return disposing.promise; } });
  await app.importFile(file('drain.json'));
  const running = app.restore(selection()); await entered.promise; clearing = true;
  const first = app.clear(), second = app.clear();
  assert.equal(app.getState().phase, 'clearing'); assert.equal(app.getState().operation, undefined);
  assert.equal(app.getState().parseResult, undefined); assert.equal(app.getState().fileName, undefined);
  await app.importFile(file('blocked.json')); await app.restore(selection()); await app.retry();
  assert.equal(parserCalls.length, 1); assert.equal(calls.filter(call => call.name === 'prepare').length, 1);
  assert.equal(calls.find(call => call.name === 'restore').options.signal.aborted, true);
  disposing.resolve();
  await Promise.resolve(); assert.equal(app.getState().phase, 'clearing', 'application still waits for its own pending attempt');
  result.resolve(snapshot({ status: 'cancelled', cancellation: { requested: true } }));
  await Promise.all([first, second, running]);
  assert.equal(calls.filter(call => call.name === 'clear').length, 2, 'one import disposal plus one coalesced clear');
  assert.equal(app.getState().phase, 'empty'); assert.equal(app.getState().operation, undefined);
});

test('application: old progress callbacks cannot republish data after replacement or Clear', async () => {
  const { app, calls } = setup({ restoreAllowed: true });
  await app.importFile(file('old.json')); await app.restore(selection());
  const progress = calls.find(call => call.name === 'restore').options.onProgress;
  await app.importFile(file('new.json'));
  progress(snapshot({ revision: 999 })); assert.equal(app.getState().operation, undefined);
  await app.clear(); progress(snapshot({ revision: 1000 }));
  assert.equal(app.getState().phase, 'empty'); assert.equal(app.getState().operation, undefined);
  assert.equal(app.getState().parseResult, undefined);
});

test('application: failed disposal retains the clearing gate and hides imported state', async () => {
  let fail = false;
  const { app, calls, parserCalls } = setup({ restoreAllowed: true, clear() { if (fail) throw new Error('SYNTHETIC_PRIVATE_MARKER'); } });
  await app.importFile(file('private.json')); fail = true; await app.clear();
  assert.equal(app.getState().phase, 'clearing'); assert.equal(app.getState().parseResult, undefined);
  assert.doesNotMatch(JSON.stringify(app.getState()), /SYNTHETIC_PRIVATE_MARKER/);
  calls.length = 0; await app.importFile(file('blocked.json')); await app.restore(selection()); await app.retry();
  assert.deepEqual(calls, []); assert.equal(parserCalls.length, 1);
});

test('application: retry reads the latest settled revision instead of reusing the last displayed snapshot', async () => {
  const { app, calls, setLatest } = setup({ restoreAllowed: true });
  await app.importFile(file('retry.json')); await app.restore(selection());
  assert.equal(app.getState().operation.revision, 1);
  setLatest(snapshot({ revision: 9 })); calls.length = 0;
  await app.retry();
  assert.deepEqual(calls.map(call => call.name), ['getSnapshot', 'retry']);
  assert.deepEqual(calls[1].request, { operationId: 'operation-1', expectedRevision: 9 });
  assert.ok(calls[1].options.signal instanceof AbortSignal); assert.equal(app.getState().operation.status, 'complete');
});

for (const terminal of [undefined, snapshot({ status: 'complete' }), snapshot({ status: 'cancelled', cancellation: { requested: true } })]) {
  test(`application: retry cannot resume ${terminal?.status ?? 'unknown/cleared'} authority`, async () => {
    const { app, calls } = setup({ restoreAllowed: true, getSnapshot: () => terminal });
    await app.importFile(file('retry.json')); await app.restore(selection()); calls.length = 0;
    await app.retry(); assert.deepEqual(calls.map(call => call.name), ['getSnapshot']);
  });
}

test('application: parser and restorer failures use safe notices rather than raw errors', async () => {
  const read = setup({ parser() { throw new Error('SYNTHETIC_PRIVATE_MARKER https://secret.example.invalid/'); } });
  await read.app.importFile(file('read-error.json'));
  assert.equal(read.app.getState().phase, 'preview'); assert.equal(read.app.getState().parseResult, undefined);
  assert.doesNotMatch(JSON.stringify(read.app.getState()), /SYNTHETIC_PRIVATE_MARKER|secret\.example/);
  const restore = setup({ restoreAllowed: true, restore() { throw new Error('SYNTHETIC_PRIVATE_MARKER'); } });
  await restore.app.importFile(file('restore-error.json')); await restore.app.restore(selection());
  assert.equal(restore.app.getState().phase, 'preview'); assert.ok(restore.app.getState().notice);
  assert.doesNotMatch(JSON.stringify(restore.app.getState()), /SYNTHETIC_PRIVATE_MARKER/);
});

test('application: progress retained by an old operation cannot replace a newer attempt in the same import', { timeout: 5_000 }, async () => {
  const entered = deferred(), result = deferred();
  let attempts = 0;
  const { app, calls } = setup({ restoreAllowed: true, restore(_planId, options) {
    if (++attempts === 1) return snapshot({ operationId: 'old-operation', status: 'complete' });
    options.onProgress(snapshot({ operationId: 'new-operation', stage: 'window', status: 'running' }));
    entered.resolve(); return result.promise;
  } });
  await app.importFile(file('same-import.json')); await app.restore(selection());
  const oldProgress = calls.find(call => call.name === 'restore').options.onProgress;
  const running = app.restore(selection()); await entered.promise;
  oldProgress(snapshot({ operationId: 'old-operation', revision: 20, status: 'conflicted' }));
  try {
    assert.equal(app.getState().phase, 'restoring');
    assert.equal(app.getState().operation.operationId, 'new-operation');
    assert.equal(app.getState().operation.status, 'running');
  } finally {
    result.resolve(snapshot({ operationId: 'new-operation', status: 'complete' }));
    await running;
  }
});

test('application: retry revokes the previous observer while retaining the current settled observer', { timeout: 5_000 }, async () => {
  const entered = deferred(), result = deferred();
  const { app, calls } = setup({ restoreAllowed: true, retry(_request, options) {
    options.onProgress(snapshot({ revision: 5, status: 'running', stage: 'creating' }));
    entered.resolve(); return result.promise;
  } });
  await app.importFile(file('same-import-retry.json')); await app.restore(selection());
  const oldProgress = calls.find(call => call.name === 'restore').options.onProgress;
  const retrying = app.retry(); await entered.promise;
  oldProgress(snapshot({ revision: 100, status: 'conflicted' }));
  try {
    assert.equal(app.getState().phase, 'restoring');
    assert.equal(app.getState().operation.status, 'running');
    assert.equal(app.getState().operation.revision, 5);
  } finally {
    result.resolve(snapshot({ revision: 6 })); await retrying;
  }
  const currentProgress = calls.find(call => call.name === 'retry').options.onProgress;
  currentProgress(snapshot({ revision: 7, status: 'conflicted' }));
  assert.equal(app.getState().phase, 'preview');
  assert.equal(app.getState().operation.status, 'conflicted');
  assert.equal(app.getState().operation.revision, 7);
});
