import { createGroupRestorer } from './restore/index.js';
const results = { started: Date.now(), cases: [] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const pick = tab => ({ id: tab.id, windowId: tab.windowId, index: tab.index,
  pinned: tab.pinned, active: tab.active, groupId: tab.groupId, discarded: tab.discarded });
const select = async windowId => (await browser.tabs.query({windowId})).map(pick);
const makeRequest = (suffix, count = 3) => ({ group: {
  key: `g-${suffix}`, provenance: { collection: 'savedGroups', sourcePath: 'savedGroups[0]', windowLifecycle:'unknown' },
  title: 'Controller smoke', color: 'purple', collapsed: true,
  tabs: Array.from({length:count}, (_, i) => ({ key: `t-${i}`, sourcePath:`savedGroups[0].tabs[${i}]`, ordinal:i,
    url: `http://127.0.0.1:__PORT__/${suffix}/${i === 2 ? 0 : i}`, eligibility:'http-https', diagnostics:[] })), diagnostics:[] },
  selectedTabKeys: Array.from({length:count}, (_,i) => `t-${i}`), acknowledgedDefaultContainerKeys:[] });
function adapter(overrides = {}) {
  return { windows: browser.windows, tabGroups: browser.tabGroups,
    tabs: { ...Object.fromEntries(['onCreated','onActivated','onRemoved','onDetached','onAttached','onMoved','onUpdated'].map(k => [k,browser.tabs[k]])),
      create: x => browser.tabs.create(x), group:x => browser.tabs.group(x), query:x=>browser.tabs.query(x), ...overrides } };
}
try {
  const sentinel = await browser.windows.create({url:'about:blank', focused:false});
  await browser.tabs.create({windowId:sentinel.id,url:'about:blank',pinned:true,active:false});
  const sentinelBefore = await select(sentinel.id);
  {
    const controller = createGroupRestorer(adapter());
    const plan = controller.prepare(makeRequest('success'));
    const result = await controller.restore(plan.plan.planId);
    await sleep(500);
    results.cases.push({name:'success',result,tabs:await select(result.destination.id),group:await browser.tabGroups.get(result.group.id),
      sentinelBefore,sentinelAfter:await select(sentinel.id)});
    await controller.clear();
  }
  {
    let creates=0;
    const controller = createGroupRestorer(adapter({create: async x => {
      if (++creates === 2) throw new Error('synthetic failed middle');
      return browser.tabs.create(x);
    }}));
    const plan = controller.prepare(makeRequest('retry'));
    const first = await controller.restore(plan.plan.planId);
    const before = await select(first.destination.id);
    const second = await controller.retry({operationId:first.operationId,expectedRevision:first.revision});
    results.cases.push({name:'failed-middle-retry',first,before,second,after:await select(first.destination.id),creates});
    await controller.clear();
  }
  {
    let anchor;
    let last;
    const controller = createGroupRestorer(adapter({create: async x => {
      const tab = await browser.tabs.create(x);
      await browser.tabs.remove(anchor);
      return tab;
    }}));
    const plan = controller.prepare(makeRequest('anchor-loss',1));
    const result = await controller.restore(plan.plan.planId,{onProgress:s=>{last=s;anchor=s.anchor?.id;}});
    results.cases.push({name:'anchor-loss',result,last,tabs:await select(result.destination.id)});
    await controller.clear();
  }
  {
    const before = await select(sentinel.id);
    let moved;
    const controller = createGroupRestorer(adapter({group: async x => {
      moved=x.tabIds[0];
      // Deliberately move after the controller's last query and before native grouping.
      await browser.tabs.move(moved,{windowId:sentinel.id,index:-1});
      return browser.tabs.group(x);
    }}));
    const plan = controller.prepare(makeRequest('race',1));
    const result = await controller.restore(plan.plan.planId);
    results.cases.push({name:'query-mutation-race',result,moved,sentinelBefore:before,
      sentinelAfter:await select(sentinel.id),movedTab:pick(await browser.tabs.get(moved)),
      acceptance:'Unresolved: native grouping can reclaim a tab after the final query. Detection cannot undo issued effects.'});
    await controller.clear();
  }
  await sleep(500);
} catch(e) { results.error=String(e); results.stack=e.stack; }
await browser.tabs.create({url:browser.runtime.getURL('result.html')+'#'+encodeURIComponent(JSON.stringify(results))});
