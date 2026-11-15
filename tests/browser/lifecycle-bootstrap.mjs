// Added only to a disposable clone by run-lifecycle.py. Never ship this module.
import { WorkerRecoveryParser } from '../session/index.js';
import { createGroupRestorer } from '../restore/index.js';
import { createRecoveryApplication } from '../app/controller.js';
import { mountRecoveryUI } from '../ui/index.js';

const mode = document.querySelector('meta[name="lifecycle-mode"]').content;
const stats = { parseCalls: 0, workers: 0, terminations: 0, heldParse: false,
  windowsDispatched: 0, tabsDispatched: 0, heldNative: null, planId: null };
let heldMessages = [], releaseCreation;
const workerParser = new WorkerRecoveryParser({ workerFactory(url) {
  stats.workers++;
  const native = new Worker(url, { type: 'module' });
  const adapter = { onmessage: null, onerror: null, onmessageerror: null,
    postMessage: (data, transfer) => native.postMessage(data, transfer),
    terminate() { stats.terminations++; stats.heldParse = false; heldMessages = []; native.terminate(); },
  };
  native.onmessage = event => {
    if (mode === 'preview-hold') {
      stats.heldParse = true; heldMessages.push({ adapter, event });
    } else adapter.onmessage?.(event);
  };
  native.onerror = event => adapter.onerror?.(event);
  native.onmessageerror = event => adapter.onmessageerror?.(event);
  return adapter;
} });
async function hold(result, stage) {
  stats.heldNative = { stage, windowId: stage === 'window' ? result.id : result.windowId,
    tabId: stage === 'tab' ? result.id : null,
    anchorIds: stage === 'window' ? (result.tabs ?? []).map(tab => tab.id) : [] };
  await new Promise(resolve => { releaseCreation = resolve; });
  releaseCreation = undefined;
  return result;
}
const api = { windows: { ...Object.fromEntries(['onRemoved', 'getAll'].map(key => [key, browser.windows[key]])),
  async create(properties) {
    stats.windowsDispatched++;
    const result = await browser.windows.create(properties);
    return mode === 'window-hold' ? hold(result, 'window') : result;
  } },
  tabs: { ...Object.fromEntries(['query', 'group', 'onCreated', 'onActivated', 'onRemoved', 'onDetached', 'onAttached', 'onMoved', 'onUpdated'].map(key => [key, browser.tabs[key]])),
    async create(properties) {
      stats.tabsDispatched++;
      const result = await browser.tabs.create(properties);
      return mode === 'tab-hold' && stats.tabsDispatched === 1 ? hold(result, 'tab') : result;
    } }, tabGroups: browser.tabGroups };
const restorer = createGroupRestorer(api);
const monitored = { ...Object.fromEntries(['restore', 'retry', 'clear', 'getSnapshot'].map(key => [key, restorer[key].bind(restorer)])),
  prepare(request) {
    const result = restorer.prepare(request);
    if (result.status === 'valid') stats.planId = result.plan.planId;
    return result;
  } };
const app = createRecoveryApplication({
  parser: { parseFile(file, limits, signal) { stats.parseCalls++; return workerParser.parseFile(file, limits, signal); } },
  restorer: monitored, restoreAllowed: mode !== 'preview-hold',
});
globalThis.__lifecycle = {
  app, restorer, stats,
  releaseParse() {
    const messages = heldMessages; heldMessages = []; stats.heldParse = false;
    for (const { adapter, event } of messages) adapter.onmessage?.(event);
  },
  releaseCreation() { releaseCreation?.(); },
};
mountRecoveryUI(document.getElementById('app'), app);
