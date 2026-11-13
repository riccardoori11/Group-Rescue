/** Passing characterizations of experimental defects, NOT production acceptance.
 * If the probe is corrected, replace these with the intended-behavior assertions.
 * Their passing status must never be cited as safe cancellation/destination handling.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreProbe } from '../experiments/native-group/restore.mjs';

test('KNOWN PROBE DEFECT: final-create cancellation is missed and later mutations run', async () => {
  const controller = new AbortController();
  const calls = [];
  const api = {
    windows: { create: async () => {
      calls.push('window');
      return { id: 7, tabs: [{ id: 20 }] };
    } },
    tabs: {
      create: async () => {
        calls.push('create');
        controller.abort();
        return { id: 21 };
      },
      group: async () => { calls.push('group'); return 99; },
    },
    tabGroups: { update: async () => { calls.push('metadata'); } },
  };

  const result = await restoreProbe(api, ['https://example.invalid/a'],
    { title: 'Synthetic' }, controller.signal);

  assert.equal(controller.signal.aborted, true);
  assert.equal(result.cancelled, false, 'characterizes incorrect cancellation reporting');
  assert.deepEqual(calls, ['window', 'create', 'group', 'metadata']);
  assert.deepEqual(result.outcomes, [{ ordinal: 0, status: 'created', tabId: 21 }]);
  assert.equal(result.metadataApplied, true);
});

test('KNOWN PROBE DEFECT: destination loss does not stop subsequent create attempts', async () => {
  const calls = [];
  const api = {
    windows: { create: async () => ({ id: 7, tabs: [{ id: 20 }] }) },
    tabs: {
      create: async options => {
        calls.push(['create', options.windowId]);
        throw new Error('Invalid window ID: 7');
      },
      group: async () => { calls.push(['group']); return 99; },
    },
    tabGroups: { update: async () => { calls.push(['metadata']); } },
  };

  const result = await restoreProbe(api,
    ['https://example.invalid/a', 'https://example.invalid/b', 'https://example.invalid/a'],
    { title: 'Synthetic' });

  assert.deepEqual(calls, [['create', 7], ['create', 7], ['create', 7]],
    'characterizes repeated attempts after terminal destination loss');
  assert.deepEqual(result.outcomes.map(outcome => outcome.status), ['failed', 'failed', 'failed']);
  assert.ok(result.outcomes.every(outcome => /Invalid window ID: 7/.test(outcome.error)));
  assert.equal(result.windowId, 7);
  assert.equal(result.metadataApplied, false);
});
