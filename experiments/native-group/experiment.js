import { restoreProbe } from './restore.mjs';

document.querySelector('#run').addEventListener('click', async (event) => {
  event.target.disabled = true;
  const output = document.querySelector('#result');
  try {
    const before = await browser.tabs.query({});
    const result = await restoreProbe(browser, [
      'https://example.invalid/first',
      'https://example.invalid/second',
      'https://example.invalid/first',
    ], { title: 'Recovered synthetic group', color: 'purple', collapsed: true });
    const after = await browser.tabs.query({});
    const observedTabs = after.filter(tab => tab.windowId === result.windowId);
    const comparable = tab => ({ id: tab.id, windowId: tab.windowId, index: tab.index,
      active: tab.active, pinned: tab.pinned, groupId: tab.groupId, discarded: tab.discarded });
    const unrelatedBefore = before.map(comparable);
    const unrelatedAfter = after.filter(tab => before.some(old => old.id === tab.id)).map(comparable);
    output.textContent = JSON.stringify({ result, observedTabs: observedTabs.map(comparable),
      unrelatedBefore, unrelatedAfter,
      group: result.groupId === undefined ? null : await browser.tabGroups.get(result.groupId),
      note: 'No tabs permission: inspect URL order manually. Query results alone do not prove zero network requests.'
    }, null, 2);
  } catch (error) {
    output.textContent = String(error);
  }
});
