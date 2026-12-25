import assert from 'node:assert/strict';
import test from 'node:test';
import { savedGroup } from './helpers/m1-oracles.mjs';
import { deferred } from './helpers/firefox-fake.mjs';
import { createFakeDocument, pickFile, byTestId } from './helpers/fake-dom.mjs';

const { createRecoveryApplication } = await import(new URL('../dist/app/controller.js', import.meta.url).href);
const { mountRecoveryUI } = await import(new URL('../dist/ui/index.js', import.meta.url).href);
const { noGroupsOutcome } = await import(new URL('../dist/ui/guidance.js', import.meta.url).href);

const file = name => new File([new Uint8Array([123, 125])], name);
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const withGroup = (title = 'Reading list') => { const group = savedGroup(); group.title = title; return { status: 'ok', groups: [group], diagnostics: [] }; };
const empty = (status = 'ok', diagnostics = []) => ({ status, groups: [], diagnostics });

function harness({ parser, restorer } = {}) {
  const { doc, root } = createFakeDocument();
  const parserCalls = [];
  const app = createRecoveryApplication({
    parser: { async parseFile(input, limits, signal) { parserCalls.push(input.name); return (parser ?? (() => empty()))(input, limits, signal); } },
    restorer: restorer ?? {
      prepare() { throw new Error('unused'); }, async restore() { throw new Error('unused'); },
      getSnapshot() { return undefined; }, async retry() { throw new Error('unused'); }, async clear() {},
    },
    restoreAllowed: true,
  });
  const dispose = mountRecoveryUI(root, app);
  const input = byTestId(root, 'file-input')[0];
  const $ = id => doc.getElementById(id);
  return { doc, root, app, input, $, parserCalls, dispose };
}

test('ui: picker has no accept filter, so upgrade.jsonlz4-<build> and .baklz4 names can be chosen', () => {
  const { input } = harness();
  assert.equal(input.getAttribute('accept'), null);
  assert.equal(input.accept, undefined);
});

test('ui: screen A explains safe copying, hidden folders and limits', () => {
  const { $, root } = harness();
  const how = byTestId(root, 'copy-instructions')[0].textContent;
  for (const phrase of ['about:support', 'Profile Folder', 'sessionstore-backups', 'do not move, rename or edit the original', 'Ctrl+H', '.baklz4', 'upgrade.jsonlz4-<build number>']) {
    assert.ok(how.includes(phrase), phrase);
  }
  assert.match(byTestId(root, 'limitations')[0].textContent, /32 MiB/);
  assert.equal($('app-error').hidden, true);
});

test('ui: choosing the same file again, and then a different one, starts a new import each time', async () => {
  const { input, app, parserCalls } = harness();
  const same = file('recovery.jsonlz4');
  pickFile(input, same); await settle();
  assert.equal(input.value, '', 'value is reset so the browser fires change for the same file again');
  pickFile(input, same); await settle();
  pickFile(input, file('upgrade.jsonlz4-20251107'));
  await settle();
  assert.deepEqual(parserCalls, ['recovery.jsonlz4', 'recovery.jsonlz4', 'upgrade.jsonlz4-20251107']);
  assert.equal(app.getState().fileName, 'upgrade.jsonlz4-20251107');
});

test('ui: a change event without a file (cancelled or cleared picker) does nothing', async () => {
  const { input, parserCalls, app } = harness();
  input.files = [];
  input.dispatchEvent({ type: 'change' });
  await settle();
  assert.equal(parserCalls.length, 0);
  assert.equal(app.getState().phase, 'empty');
});

test('ui: zero-group backup says it was read, lists where backups live and what to try first', async () => {
  const { input, $, root } = harness();
  pickFile(input, file('recovery.jsonlz4')); await settle();
  const box = byTestId(root, 'empty-state')[0];
  assert.equal(box.getAttribute('role'), 'status');
  const words = box.textContent;
  assert.match(words, /“recovery\.jsonlz4” was read successfully, but it contains no tab groups/);
  for (const phrase of ['Recently closed tabs', 'Recently closed windows', 'Ctrl+Shift+T', 'about:support', 'Profile Folder', 'sessionstore-backups',
    'Ctrl+H', 'recovery.jsonlz4', 'within about 15 seconds', 'previous.jsonlz4', 'before the last restart', 'upgrade.jsonlz4-', 'before a Firefox update']) {
    assert.ok(words.includes(phrase), phrase);
  }
  assert.ok(words.indexOf('Ctrl+Shift+T') < words.indexOf('sessionstore-backups'), 'Firefox history is suggested first');
  assert.equal($('app-error').hidden, true, 'a clean empty result is not an error');
  assert.equal($('group-search').hidden, true, 'nothing to search');
  assert.equal($('restore-button').parentNode.hidden, true);
});

test('ui: optional backup details slot in without the parser providing them', () => {
  const { doc } = createFakeDocument();
  const make = (tag, text, className) => { const e = doc.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; };
  const plain = noGroupsOutcome(make, { status: 'ok' }, 'a.jsonlz4');
  assert.equal(byTestId(plain, 'backup-details').length, 0);
  const rich = noGroupsOutcome(make, { status: 'ok' }, 'a.jsonlz4', { lastUpdate: Date.UTC(2026, 0, 2, 3, 4), windowCount: 1, tabCount: 12 });
  const line = byTestId(rich, 'backup-details')[0].textContent;
  assert.match(line, /Last updated .*· 1 window · 12 tabs/);
  assert.equal(byTestId(noGroupsOutcome(make, { status: 'ok' }, 'a', { lastUpdate: Number.NaN }), 'backup-details').length, 0);
});

test('ui: imported file names are text, never markup', async () => {
  const { input, root } = harness();
  const hostile = '<img src=x onerror=alert(1)>.jsonlz4';
  pickFile(input, file(hostile)); await settle();
  assert.ok(byTestId(root, 'empty-state')[0].textContent.includes(hostile));
  assert.equal(root.find(node => node.tagName === 'IMG' || node.tagName === 'SCRIPT').length, 0);
});

test('ui: unreadable and unsupported backups show an alert with open details, not "0 groups"', async () => {
  for (const status of ['invalid', 'unsupported', 'limit-exceeded', 'partial']) {
    const { input, $, root } = harness({ parser: () => empty(status, [{ code: 'sample-code', severity: 'error', sourcePath: '$', message: 'Synthetic parser message.' }]) });
    pickFile(input, file('broken.jsonlz4')); await settle();
    const box = byTestId(root, 'empty-state')[0];
    assert.equal(box.dataset.status, status);
    assert.equal(box.getAttribute('role'), 'alert');
    assert.ok(box.textContent.includes('sessionstore-backups'), status);
    const details = $('parse-diagnostics').find(node => node.tagName === 'DETAILS')[0];
    assert.equal(details.open, true, `${status}: parser errors are not hidden behind a collapsed summary`);
    assert.ok(details.textContent.includes('Synthetic parser message.'));
    if (status !== 'partial') assert.doesNotMatch($('preview-summary').textContent, /0 groups/);
  }
});

test('ui: a thrown import is shown in the alert region, and a later good import clears it', async () => {
  let fail = true;
  const { input, $, app } = harness({ parser: () => { if (fail) throw new Error('SYNTHETIC_PRIVATE_MARKER'); return withGroup(); } });
  pickFile(input, file('bad.jsonlz4')); await settle();
  assert.equal($('app-error').hidden, false);
  assert.equal($('app-error').getAttribute('role'), 'alert');
  assert.match($('app-error').textContent, /could not be read/);
  assert.doesNotMatch($('app-error').textContent, /SYNTHETIC_PRIVATE_MARKER/);
  assert.equal(app.getState().phase, 'preview');
  assert.equal($('restore-button').disabled, true);
  fail = false;
  pickFile(input, file('good.jsonlz4')); await settle();
  assert.equal($('app-error').hidden, true);
  assert.equal($('restore-button').disabled, false);
});

test('ui: a new import replaces stale groups, search and selection', async () => {
  let title = 'First';
  const { input, $, root } = harness({ parser: () => withGroup(title) });
  pickFile(input, file('one.jsonlz4')); await settle();
  assert.ok(root.textContent.includes('First'));
  $('group-search').value = 'nomatch'; $('group-search').dispatchEvent({ type: 'input' });
  title = 'Second';
  pickFile(input, file('two.jsonlz4')); await settle();
  assert.ok(root.textContent.includes('Second'));
  assert.ok(!byTestId(root, 'group-card').some(card => card.textContent.includes('First')));
  assert.equal($('group-search').value, '');
});

test('ui: focus follows the task when the control that had it goes away', async () => {
  const gate = deferred();
  const { input, $, doc, app } = harness({ parser: () => gate.promise });
  input.focus();
  pickFile(input, file('slow.jsonlz4')); await settle();
  assert.equal(app.getState().phase, 'parsing');
  assert.equal(input.disabled, true);
  gate.resolve(withGroup()); await settle();
  assert.equal(doc.activeElement, $('preview-heading'), 'finished import moves focus to the results');
  // Cancelling a read hands focus back to the picker.
  const slow = deferred();
  const second = harness({ parser: () => slow.promise });
  second.input.focus();
  pickFile(second.input, file('slow.jsonlz4')); await settle();
  const cancel = second.$('cancel-button');
  cancel.focus(); cancel.click(); await settle();
  assert.equal(second.doc.activeElement, second.input);
  // Clear does too.
  const third = harness({ parser: () => withGroup() });
  pickFile(third.input, file('x.jsonlz4')); await settle();
  const clear = third.$('clear-button');
  clear.focus(); clear.click(); await settle();
  assert.equal(third.doc.activeElement, third.input);
  assert.equal(third.app.getState().phase, 'empty');
});

test('ui: a failed read moves focus to the error', async () => {
  const { input, $, doc } = harness({ parser: () => { throw new Error('x'); } });
  input.focus();
  pickFile(input, file('bad.jsonlz4')); await settle();
  assert.equal(doc.activeElement, $('app-error'));
});

test('ui: the cancellation notice does not outlive the restore it described', async () => {
  const running = deferred();
  const restorer = {
    prepare(request) { return { status: 'valid', plan: { planId: 'plan-1', groupKey: request.group.key, metadata: { title: 'T' }, tabs: [] } }; },
    async restore() { await running.promise; return { operationId: 'op', planId: 'plan-1', revision: 2, stage: 'settled', status: 'cancelled', grouping: 'pending',
      metadata: { title: 'pending', color: 'pending', collapsed: 'pending' }, cancellation: { requested: true }, outcomes: [], diagnostics: [] }; },
    getSnapshot() { return undefined; }, async retry() { throw new Error('unused'); }, async clear() {},
  };
  const { input, $, app } = harness({ parser: () => withGroup(), restorer });
  pickFile(input, file('x.jsonlz4')); await settle();
  $('restore-button').click(); await settle();
  assert.equal(app.getState().phase, 'restoring');
  assert.equal($('cancel-button').hidden, false);
  assert.equal($('restore-button').disabled, true);
  $('cancel-button').click(); await settle();
  assert.match($('app-status').textContent, /Cancellation requested/);
  running.resolve(); await settle();
  assert.equal(app.getState().phase, 'preview');
  assert.doesNotMatch($('app-status').textContent, /Cancellation requested/);
  assert.equal($('restore-button').disabled, false, 'restoring can be started again after cancellation finishes');
  assert.equal(byTestId($('recovery-result'), 'operation-status')[0].dataset.status, 'cancelled');
});

test('ui: the outcome list stays open or closed as the user left it while progress updates', async () => {
  const gate = deferred();
  let report;
  const snapshot = (revision, status) => ({ operationId: 'op', planId: 'plan-1', revision, stage: 'settled', status, grouping: 'pending',
    metadata: { title: 'pending', color: 'pending', collapsed: 'pending' }, cancellation: { requested: false }, outcomes: [], diagnostics: [] });
  const restorer = {
    prepare(request) { return { status: 'valid', plan: { planId: 'plan-1', groupKey: request.group.key, metadata: { title: 'T' }, tabs: [] } }; },
    async restore(_id, options) { report = options.onProgress; options.onProgress(snapshot(1, 'running')); await gate.promise; return snapshot(3, 'complete'); },
    getSnapshot() { return undefined; }, async retry() { throw new Error('unused'); }, async clear() {},
  };
  const { input, $ } = harness({ parser: () => withGroup(), restorer });
  pickFile(input, file('x.jsonlz4')); await settle();
  $('restore-button').click(); await settle();
  const outcomeDetails = () => $('recovery-result').find(node => node.tagName === 'DETAILS' && node.className === 'outcome-details')[0];
  assert.equal(outcomeDetails().open, false);
  const opened = outcomeDetails(); opened.open = true; opened.dispatchEvent({ type: 'toggle' });
  report(snapshot(2, 'running'));
  assert.equal(outcomeDetails().open, true, 'a progress update does not collapse what the user opened');
  gate.resolve(); await settle();
});
