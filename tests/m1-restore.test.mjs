import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { FirefoxFake, deferred } from './helpers/firefox-fake.mjs';
import { savedExpected } from './helpers/m1-corpus.mjs';
import { savedGroup, selectedRequest, verifySuccessfulRestore } from './helpers/m1-oracles.mjs';

const configured = process.env.GROUP_RESCUE_RESTORER_MODULE;
const moduleUrl = configured ? pathToFileURL(resolve(configured)) : new URL('../dist/restore/index.js', import.meta.url);
const restorerModule = configured || existsSync(moduleUrl) ? await import(moduleUrl.href) : null;
const skip = restorerModule ? false : 'Production restorer absent. Build it or set GROUP_RESCUE_RESTORER_MODULE; mocks are not browser evidence.';
function setup(request = selectedRequest()) {
  const browser = new FirefoxFake();
  const restorer = restorerModule.createGroupRestorer(browser.api);
  const prepared = restorer.prepare(request);
  assert.equal(prepared.status, 'valid');
  return { browser, restorer, plan: prepared.plan };
}
const rejected = async action => assert.rejects(async () => action());

test('M1 restore: subset, duplicates, source order, metadata and sentinel isolation', { skip, timeout: 5_000 }, async () => {
  const { browser, restorer, plan } = setup();
  assert.deepEqual(plan.tabs.map(tab => tab.url), savedExpected.selectedUrls);
  assert.deepEqual(plan.tabs.map(tab => tab.ordinal), [0, 2, 3]);
  const snapshot = await restorer.restore(plan.planId);
  verifySuccessfulRestore(snapshot, browser, plan);
  assert.equal(browser.calls.filter(call => call.name === 'windows.create').length, 1);
  assert.equal(browser.calls.filter(call => call.name === 'tabs.create').length, 3);
  await rejected(() => restorer.restore(plan.planId));
});

for (const [action, use] of Object.entries({
  'opens a restored tab': (fake, result) => fake.api.tabs.onActivated.emit({ tabId: result.outcomes[0].browserTabId,
    windowId: result.destination.id, previousTabId: result.anchor.id }),
  'closes the blank tab': (fake, result) => fake.removeTab(result.anchor.id),
  'closes a restored tab': (fake, result) => fake.removeTab(result.outcomes[0].browserTabId),
  'closes the window': (fake, result) => fake.removeWindow(result.destination.id),
})) {
  test(`M1 restore: a complete result stays complete when the user ${action}`, { skip, timeout: 5_000 }, async () => {
    const { browser, restorer, plan } = setup();
    const published = [];
    const result = await restorer.restore(plan.planId, { onProgress: snapshot => published.push(snapshot.status) });
    assert.equal(result.status, 'complete');
    const count = published.length, mutations = browser.mutations().length;
    use(browser, result);
    assert.equal(restorer.getSnapshot(result.operationId).status, 'complete');
    assert.equal(published.length, count, 'using the restored window must not republish a finished result');
    assert.equal(browser.mutations().length, mutations);
  });
}

test('M1 restore: unloaded tabs keep their bounded saved title and omit an absent one', { skip, timeout: 5_000 }, async () => {
  const request = selectedRequest();
  const [first, second] = request.group.tabs.filter(tab => request.selectedTabKeys.includes(tab.key));
  const tabs = request.group.tabs.map(tab => {
    const { title: _title, ...rest } = tab;
    return tab === first ? { ...rest, title: 'Saved label' } : tab === second ? { ...rest, title: 'x'.repeat(5_000) } : rest;
  });
  const { browser, restorer, plan } = setup({ ...request, group: { ...request.group, tabs } });
  assert.equal((await restorer.restore(plan.planId)).status, 'complete');
  const creates = browser.calls.filter(call => call.name === 'tabs.create').map(call => call.args);
  assert.equal(creates[0].title, 'Saved label'); assert.equal(creates[1].title.length, 1024);
  assert.equal('title' in creates[2], false);
});

test('M1 restore: preflight rejects invalid selections and independently rejects unsafe URLs', { skip, timeout: 5_000 }, () => {
  const browser = new FirefoxFake(), restorer = restorerModule.createGroupRestorer(browser.api);
  const request = selectedRequest();
  for (const selectedTabKeys of [[], ['unknown'], [request.group.tabs[0].key, request.group.tabs[0].key], [request.group.tabs[4].key]]) {
    assert.equal(restorer.prepare({ ...request, selectedTabKeys }).status, 'invalid');
  }
  const forged = structuredClone(request);
  forged.group.tabs[0].url = 'javascript:alert(1)'; forged.group.tabs[0].eligibility = 'http-https';
  assert.equal(restorer.prepare(forged).status, 'invalid');
  assert.deepEqual(browser.mutations(), []);
});

test('M1 restore: container fallback requires per-occurrence acknowledgement', { skip, timeout: 5_000 }, async () => {
  const group = savedGroup(); group.tabs[2].sourceContainerId = 7; group.tabs[2].sourceContext = 'container';
  const browser = new FirefoxFake(), restorer = restorerModule.createGroupRestorer(browser.api);
  const request = selectedRequest(group);
  assert.equal(restorer.prepare(request).status, 'invalid');
  const prepared = restorer.prepare({ ...request, acknowledgedDefaultContainerKeys: [group.tabs[2].key] });
  assert.equal(prepared.status, 'valid');
  assert.equal(prepared.plan.tabs[1].context, 'acknowledged-default-fallback');
  await restorer.restore(prepared.plan.planId);
  assert.ok(browser.calls.filter(call => call.name === 'tabs.create').every(call => !('cookieStoreId' in call.args)));
});

test('M1 restore: prepared plan owns a defensive copy and observer errors cannot interrupt bookkeeping', { skip, timeout: 5_000 }, async () => {
  const request = selectedRequest(), { browser, restorer, plan } = setup(request);
  request.group.tabs[0].url = 'https://example.invalid/replaced';
  request.group.title = 'Replaced'; request.selectedTabKeys.length = 0;
  const result = await restorer.restore(plan.planId, { onProgress() { throw new Error('Observer failed'); } });
  verifySuccessfulRestore(result, browser, plan);
});

test('M1 restore: cancellation before start creates no window', { skip, timeout: 5_000 }, async () => {
  const { browser, restorer, plan } = setup(), controller = new AbortController(); controller.abort();
  const result = await restorer.restore(plan.planId, { signal: controller.signal });
  assert.equal(result.status, 'cancelled'); assert.equal(result.outcomes.length, 3);
  assert.deepEqual(browser.mutations(), []);
});

for (const [name, occurrence] of [['windows.create', 1], ['tabs.create', 1], ['tabs.create', 2], ['tabs.create', 3], ['tabs.group', 1], ['tabGroups.update', 1]]) {
  test(`M1 restore: abort after ${name} ${occurrence} accounts for fulfilled side effects and stops mutation`, { skip, timeout: 5_000 }, async () => {
    const { browser, restorer, plan } = setup(), controller = new AbortController();
    let mutationCount;
    browser.intercept(name, occurrence, { after() { mutationCount = browser.mutations().length; controller.abort(); } });
    const result = await restorer.restore(plan.planId, { signal: controller.signal });
    assert.equal(result.status, 'cancelled'); assert.equal(result.cancellation.requested, true);
    assert.equal(result.outcomes.length, 3);
    assert.equal(browser.mutations().length, mutationCount, 'no mutation after observed cancellation');
    if (name === 'tabs.create') {
      assert.equal(result.outcomes.filter(outcome => outcome.creation === 'created').length, occurrence);
    }
    const beforeRetry = browser.mutations().length;
    await rejected(() => restorer.retry({ operationId: result.operationId, expectedRevision: result.revision }));
    assert.equal(browser.mutations().length, beforeRetry, 'v1 cancelled operation cannot be resumed');
    assert.deepEqual(browser.sentinelSnapshot(), browser.initialSentinels);
  });
}

for (const target of ['destination', 'anchor']) {
  test(`M1 restore: ${target} loss after first create stops subsequent mutation`, { skip, timeout: 5_000 }, async () => {
    const { browser, restorer, plan } = setup();
    let mutationCount;
    browser.intercept('tabs.create', 1, { after(fake, tab) {
      if (target === 'destination') fake.removeWindow(tab.windowId);
      else fake.removeTab([...fake.tabs.values()].find(item => item.windowId === tab.windowId && item.url === 'about:blank').id);
      mutationCount = fake.mutations().length;
    } });
    const result = await restorer.restore(plan.planId);
    assert.notEqual(result.status, 'complete'); assert.equal(result.outcomes.length, 3);
    assert.equal(browser.mutations().length, mutationCount);
    assert.deepEqual(browser.sentinelSnapshot(), browser.initialSentinels);
    // Detect-stop-report: never-requested tabs are reported as not attempted,
    // distinct from the created tab, and never become retryable.
    const notAttempted = row => row.diagnostics.some(item => item.code === 'tab-not-attempted');
    assert.equal(result.outcomes[0].creation, 'created'); assert.equal(notAttempted(result.outcomes[0]), false);
    for (const row of result.outcomes.slice(1)) {
      assert.equal(row.creation, 'failed'); assert.equal(notAttempted(row), true); assert.equal(row.retryableCreation, false);
    }
    assert.equal(browser.calls.filter(call => call.name === 'tabs.create').length, 1);
  });
}

test('M1 restore: rejected middle creation retries only confirmed failure in original order', { skip, timeout: 5_000 }, async () => {
  const { browser, restorer, plan } = setup();
  browser.intercept('tabs.create', 2, { before() { throw new Error('Synthetic creation failure'); } });
  const partial = await restorer.restore(plan.planId);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.outcomes[1].creation, 'failed'); assert.equal(partial.outcomes[1].retryableCreation, true);
  const successfulIds = partial.outcomes.filter(outcome => outcome.creation === 'created').map(outcome => outcome.browserTabId);
  const result = await restorer.retry({ operationId: partial.operationId, expectedRevision: partial.revision });
  verifySuccessfulRestore(result, browser, plan);
  assert.equal(browser.calls.filter(call => call.name === 'tabs.create').length, 4);
  assert.ok(successfulIds.every(id => result.outcomes.some(outcome => outcome.browserTabId === id)));
  await rejected(() => restorer.retry({ operationId: partial.operationId, expectedRevision: partial.revision }));
});

for (const name of ['tabs.group', 'tabGroups.update']) {
  test(`M1 restore: ${name} failure retries without recreating successful tabs`, { skip, timeout: 5_000 }, async () => {
    const { browser, restorer, plan } = setup();
    browser.intercept(name, 1, { before() { throw new Error('Synthetic stage failure'); } });
    const partial = await restorer.restore(plan.planId);
    assert.equal(partial.status, 'partial'); assert.equal(partial.outcomes.length, 3);
    const ids = partial.outcomes.map(outcome => outcome.browserTabId);
    const result = await restorer.retry({ operationId: partial.operationId, expectedRevision: partial.revision });
    verifySuccessfulRestore(result, browser, plan);
    assert.deepEqual(result.outcomes.map(outcome => outcome.browserTabId), ids);
    assert.equal(browser.calls.filter(call => call.name === 'tabs.create').length, 3);
  });
}

for (const conflict of ['moved', 'removed']) {
  test(`M1 restore: ${conflict} tab becomes conflict and is never adopted or replaced`, { skip, timeout: 5_000 }, async () => {
    const { browser, restorer, plan } = setup();
    browser.intercept('tabGroups.update', 1, { before() { throw new Error('Pause at metadata'); } });
    const partial = await restorer.restore(plan.planId), id = partial.outcomes[0].browserTabId;
    const nextQuery = browser.calls.filter(call => call.name === 'windows.getAll').length + 1;
    let sentinels;
    browser.intercept('windows.getAll', nextQuery, { before(fake) {
      if (conflict === 'moved') fake.moveTab(id); else fake.removeTab(id);
      sentinels = fake.sentinelSnapshot();
    } });
    const before = browser.mutations().length;
    const result = await restorer.retry({ operationId: partial.operationId, expectedRevision: partial.revision });
    assert.equal(result.status, 'conflicted'); assert.equal(result.outcomes[0].presence, conflict);
    assert.equal(browser.mutations().length, before);
    assert.deepEqual(browser.sentinelSnapshot(), sentinels);
    assert.equal(browser.calls.filter(call => call.name === 'tabs.create').length, 3);
  });
}

test('M1 restore: rejected create with a native side effect never permits blind duplicate retry', { skip, timeout: 5_000 }, async () => {
  const { browser, restorer, plan } = setup();
  browser.intercept('tabs.create', 2, { after() { throw new Error('Synthetic response lost after creation'); } });
  const result = await restorer.restore(plan.planId);
  assert.notEqual(result.status, 'complete');
  assert.equal(result.outcomes[1].retryableCreation, false);
  assert.ok(['uncertain', 'created'].includes(result.outcomes[1].creation));
  const before = browser.calls.filter(call => call.name === 'tabs.create').length;
  try { await restorer.retry({ operationId: result.operationId, expectedRevision: result.revision }); } catch { /* rejection is safe */ }
  assert.equal(browser.calls.filter(call => call.name === 'tabs.create').length, before);
});

test('M1 restore: exclusive operation lock rejects overlapping starts and retries', { skip, timeout: 5_000 }, async () => {
  const { browser, restorer, plan } = setup(), entered = deferred(), release = deferred();
  const second = restorer.prepare(selectedRequest()); assert.equal(second.status, 'valid');
  browser.intercept('tabs.create', 1, { async before() { entered.resolve(); await release.promise; } });
  const running = restorer.restore(plan.planId);
  await entered.promise;
  try {
    await rejected(() => restorer.restore(second.plan.planId));
    await rejected(() => restorer.retry({ operationId: 'unknown', expectedRevision: 0 }));
  } finally { release.resolve(); }
  assert.equal((await running).status, 'complete');
});

test('M1 restore: clear drains in-flight effect, invalidates authority and preserves created browser state', { skip, timeout: 5_000 }, async () => {
  const { browser, restorer, plan } = setup(), entered = deferred(), release = deferred();
  browser.intercept('tabs.create', 1, { async after() { entered.resolve(); await release.promise; } });
  const running = restorer.restore(plan.planId); await entered.promise;
  const clearing = restorer.clear(); release.resolve();
  const result = await running; await clearing;
  assert.equal(result.status, 'cancelled');
  assert.equal(browser.calls.filter(call => call.name === 'tabs.create').length, 1);
  assert.ok(browser.tabs.has(result.outcomes[0].browserTabId), 'clear retains created native tab');
  await rejected(() => restorer.restore(plan.planId));
  await rejected(() => restorer.retry({ operationId: result.operationId, expectedRevision: result.revision }));
  assert.deepEqual(browser.sentinelSnapshot(), browser.initialSentinels);
});

test('M1 restore: latest snapshot exposes settled conflicts without granting stale retry authority', { skip, timeout: 5_000 }, async () => {
  const { browser, restorer, plan } = setup();
  assert.equal(restorer.getSnapshot('unknown-operation'), undefined);
  browser.intercept('tabGroups.update', 1, { before() { throw new Error('Partial metadata'); } });
  const partial = await restorer.restore(plan.planId);
  browser.moveTab(partial.outcomes[0].browserTabId);
  const mutationCount = browser.mutations().length;
  const latest = restorer.getSnapshot(partial.operationId);
  assert.equal(latest.status, 'conflicted'); assert.ok(latest.revision > partial.revision);
  assert.equal(latest.outcomes[0].presence, 'moved');
  assert.equal(browser.mutations().length, mutationCount, 'snapshot lookup is browser-wise pure');
  assert.throws(() => { latest.outcomes[0].presence = 'owned'; }, TypeError);
  assert.notEqual(restorer.getSnapshot(partial.operationId), latest, 'each returned projection is detached');
  assert.equal(restorer.getSnapshot(partial.operationId).outcomes[0].presence, 'moved');
  await rejected(() => restorer.retry({ operationId: partial.operationId, expectedRevision: partial.revision }));
  const result = await restorer.retry({ operationId: latest.operationId, expectedRevision: latest.revision });
  assert.equal(result.status, 'conflicted'); assert.equal(browser.mutations().length, mutationCount);
  await restorer.clear(); assert.equal(restorer.getSnapshot(partial.operationId), undefined);
});
