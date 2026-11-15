// Test-only extension: actual compiled controller and public browser APIs.
import { createGroupRestorer } from './restore/index.js';
const results = { started: Date.now(), cases: [] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const pick = tab => ({ id: tab.id, windowId: tab.windowId, index: tab.index,
  pinned: tab.pinned, active: tab.active, groupId: tab.groupId, discarded: tab.discarded });
const select = async windowId => (await browser.tabs.query({ windowId })).map(pick);
const request = (suffix, count = 3) => ({ group: {
  key: `g-${suffix}`, provenance: { collection: 'savedGroups', sourcePath: 'savedGroups[0]', windowLifecycle: 'unknown' },
  title: 'Controller smoke', color: 'purple', collapsed: true,
  tabs: Array.from({ length: count }, (_, ordinal) => ({ key: `t-${ordinal}`, sourcePath: `savedGroups[0].tabs[${ordinal}]`, ordinal,
    url: `http://127.0.0.1:__PORT__/${suffix}/${ordinal === 2 ? 0 : ordinal}`, eligibility: 'http-https', sourceContext: 'default', diagnostics: [] })), diagnostics: [] },
  selectedTabKeys: Array.from({ length: count }, (_, ordinal) => `t-${ordinal}`), acknowledgedDefaultContainerKeys: [] });
function adapter(overrides = {}) {
  return { windows: browser.windows, tabGroups: browser.tabGroups,
    tabs: { ...Object.fromEntries(['onCreated', 'onActivated', 'onRemoved', 'onDetached', 'onAttached', 'onMoved', 'onUpdated'].map(key => [key, browser.tabs[key]])),
      create: props => browser.tabs.create(props), group: props => browser.tabs.group(props), query: props => browser.tabs.query(props), ...overrides } };
}
try {
  const sentinels = [];
  for (let index = 0; index < 2; index++) {
    const window = await browser.windows.create({ url: 'about:blank', focused: false });
    await browser.tabs.create({ windowId: window.id, url: 'about:blank', pinned: true, active: false });
    const groupTabs = await Promise.all([0, 1].map(() => browser.tabs.create({ windowId: window.id, url: 'about:blank', active: false })));
    const groupId = await browser.tabs.group({ tabIds: groupTabs.map(tab => tab.id), createProperties: { windowId: window.id } });
    await browser.tabGroups.update(groupId, { title: `Sentinel ${index}`, color: 'blue', collapsed: false });
    sentinels.push({ windowId: window.id, tabs: await select(window.id), group: await browser.tabGroups.get(groupId) });
  }
  const sentinelState = async () => Promise.all(sentinels.map(async item => ({ windowId: item.windowId,
    tabs: await select(item.windowId), group: await browser.tabGroups.get(item.group.id) })));
  {
    const controller = createGroupRestorer(adapter()), plan = controller.prepare(request('success'));
    const before = await sentinelState();
    const result = await controller.restore(plan.plan.planId);
    await sleep(500);
    const observation = { name: 'success', result, tabs: await select(result.destination.id),
      group: await browser.tabGroups.get(result.group.id), sentinelBefore: before, sentinelAfter: await sentinelState(),
      preActivationAt: Date.now(), preActivationObservationMs: 500 };
    await controller.clear();
    observation.activationAt = Date.now();
    await browser.tabs.update(result.outcomes[0].browserTabId, { active: true });
    await sleep(750); observation.activationObservationMs = 750;
    results.cases.push(observation);
  }
  {
    let creates = 0;
    const controller = createGroupRestorer(adapter({ create: async props => {
      if (++creates === 2) throw new Error('Synthetic failed middle');
      return browser.tabs.create(props);
    } }));
    const plan = controller.prepare(request('retry')), first = await controller.restore(plan.plan.planId);
    const before = await select(first.destination.id);
    const second = await controller.retry({ operationId: first.operationId, expectedRevision: first.revision });
    results.cases.push({ name: 'failed-middle-retry', first, before, second, after: await select(first.destination.id), creates });
    await controller.clear();
  }
  {
    let anchor;
    const controller = createGroupRestorer(adapter({ create: async props => {
      const tab = await browser.tabs.create(props); await browser.tabs.remove(anchor); return tab;
    } }));
    const plan = controller.prepare(request('anchor-loss', 1));
    const result = await controller.restore(plan.plan.planId, { onProgress: snapshot => { anchor = snapshot.anchor?.id; } });
    results.cases.push({ name: 'anchor-loss', result, tabs: await select(result.destination.id) });
    await controller.clear();
  }
  {
    let moved, sentinelDuring;
    const sentinelId = sentinels[0].windowId, before = await select(sentinelId);
    const controller = createGroupRestorer(adapter({ group: async props => {
      moved = props.tabIds[0];
      // Counterexample: external move after last ownership query, before mutation.
      await browser.tabs.move(moved, { windowId: sentinelId, index: -1 });
      sentinelDuring = await select(sentinelId);
      return browser.tabs.group(props);
    } }));
    const plan = controller.prepare(request('race', 1)), result = await controller.restore(plan.plan.planId);
    results.cases.push({ name: 'query-mutation-race', result, moved, sentinelId, sentinelDuring,
      sentinelBefore: before, sentinelAfter: await select(sentinelId), movedTab: pick(await browser.tabs.get(moved)) });
    await controller.clear();
  }
} catch (error) { results.error = String(error); results.stack = error.stack; }
// Synthetic harness results only; production imported data must never use URLs.
await browser.tabs.create({ url: browser.runtime.getURL('result.html') + '#' + encodeURIComponent(JSON.stringify(results)) });
