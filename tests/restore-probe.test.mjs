import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreProbe } from '../experiments/native-group/restore.mjs';

function mock({ failTab, failMetadata = false, abortAfter, controller } = {}) {
  const calls = [];
  let n = 0;
  return { calls, api: {
    windows: { create: async options => { calls.push(['window', options]); return { id: 7, tabs: [{ id: 20 }] }; } },
    tabs: {
      create: async options => {
        calls.push(['tab', options]);
        n++;
        if (n === abortAfter) controller.abort();
        if (n === failTab) throw new Error('injected tab failure');
        return { id: 20 + n };
      },
      group: async options => { calls.push(['group', options]); return 99; },
    },
    tabGroups: { update: async (...args) => {
      calls.push(['metadata', ...args]);
      if (failMetadata) throw new Error('injected metadata failure');
    } },
  } };
}
const urls = ['https://example.invalid/a', 'https://example.invalid/b', 'https://example.invalid/a'];
const metadata = { title: 'Synthetic', color: 'purple', collapsed: true };

test('preserves duplicate URLs and order; only creates inactive discarded tabs in destination', async () => {
  const { api, calls } = mock();
  const result = await restoreProbe(api, urls, metadata);
  assert.equal(result.metadataApplied, true);
  const creates = calls.filter(([kind]) => kind === 'tab').map(([, options]) => options);
  assert.deepEqual(creates.map(x => x.url), urls);
  assert.ok(creates.every(x => x.windowId === 7 && x.active === false && x.discarded === true));
  assert.deepEqual(calls.find(([kind]) => kind === 'group')[1], {
    tabIds: [21, 22, 23], createProperties: { windowId: 7 },
  });
  assert.equal(result.anchorTabId, 20);
});
test('rejects unsafe or empty selection before any mutation', async () => {
  for (const values of [[], ['javascript:alert(1)'], ['file:///tmp/secret'], ['invalid']]) {
    const { api, calls } = mock();
    await assert.rejects(restoreProbe(api, values, metadata));
    assert.deepEqual(calls, []);
  }
});
test('reports a failed tab and groups later successes without reopening earlier tabs', async () => {
  const { api, calls } = mock({ failTab: 2 });
  const result = await restoreProbe(api, urls, metadata);
  assert.deepEqual(result.outcomes.map(x => x.status), ['created', 'failed', 'created']);
  assert.deepEqual(calls.find(([kind]) => kind === 'group')[1].tabIds, [21, 23]);
});
test('metadata failure retains created IDs for recovery', async () => {
  const { api } = mock({ failMetadata: true });
  const result = await restoreProbe(api, urls, metadata);
  assert.equal(result.groupId, 99);
  assert.equal(result.metadataApplied, false);
  assert.match(result.groupError, /injected/);
  assert.equal(result.outcomes.length, 3);
});
test('cancellation finishes pending creation then stops and groups successes', async () => {
  const controller = new AbortController();
  const { api, calls } = mock({ abortAfter: 1, controller });
  const result = await restoreProbe(api, urls, metadata, controller.signal);
  assert.equal(result.cancelled, true);
  assert.deepEqual(result.outcomes.map(x => x.status), ['created', 'cancelled', 'cancelled']);
  assert.deepEqual(calls.find(([kind]) => kind === 'group')[1].tabIds, [21]);
});
test('already cancelled request makes no browser changes', async () => {
  const controller = new AbortController();
  controller.abort();
  const { api, calls } = mock();
  const result = await restoreProbe(api, urls, metadata, controller.signal);
  assert.equal(result.cancelled, true);
  assert.deepEqual(calls, []);
});
