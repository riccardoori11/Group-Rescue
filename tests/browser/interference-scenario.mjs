// Executed by Marionette in the production extension page; never shipped.
// Unlike import-scenario.mjs it never throws on an unexpected recovery status: the
// interference runner characterizes whatever the shipped UI actually reports.
const [action, parameters, done] = arguments;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, description, limit = 15_000) {
  const end = Date.now() + limit;
  while (Date.now() < end) { if (predicate()) return; await sleep(10); }
  throw new Error(`Timed out: ${description}. ${document.getElementById('app-status')?.textContent ?? ''}`);
}
function required(selector) {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Missing test target: ${selector}`);
  return element;
}
function checkboxes() {
  return [...document.querySelectorAll('[data-testid="tab-checkbox"]')];
}
(async () => {
  if (action === 'setup') {
    await waitFor(() => document.getElementById('file-input'), 'production UI mount');
    return { mounted: true };
  }
  if (action === 'preview') {
    await waitFor(() => checkboxes().length === 5, 'five decoded tab occurrences');
    return { rows: checkboxes().length, restoreDisabled: required('#restore-button').disabled };
  }
  if (action === 'select') {
    const desired = new Set(parameters.keys);
    // Each click rerenders, so resolve the element again every time.
    for (const key of checkboxes().map(item => item.dataset.tabKey)) {
      const element = checkboxes().find(item => item.dataset.tabKey === key);
      if (!element.disabled && element.checked !== desired.has(key)) element.click();
    }
    const checked = checkboxes().filter(item => item.checked).map(item => item.dataset.tabKey);
    if (JSON.stringify(checked) !== JSON.stringify(parameters.keys)) throw new Error(`Selection mismatch ${JSON.stringify(checked)}`);
    return { checked, restoreDisabled: required('#restore-button').disabled };
  }
  if (action === 'restore-observe') {
    if (required('#restore-button').disabled) throw new Error('Production restore control is not available');
    const status = () => document.querySelector('[data-testid="operation-status"]')?.dataset.status ?? null;
    const timeline = [];
    const started = performance.now();
    let last = null;
    const sample = () => {
      const heading = document.querySelector('[data-testid="operation-status"]')?.textContent ?? null;
      const key = `${status()}|${heading}`;
      if (key !== last) { last = key; timeline.push({ ms: Math.round(performance.now() - started), status: status(), heading }); }
    };
    const interval = setInterval(sample, 4);
    required('#restore-button').click();
    try {
      await waitFor(() => status() && status() !== 'running', 'recovery to settle');
      const settledStatus = status();
      // Post-settlement ownership events may still publish a conflict.
      await sleep(parameters.observeMs ?? 1500);
      sample();
      const rowElements = [...document.querySelectorAll('[data-testid="tab-outcome"]')];
      return {
        status: status(), settledStatus, observationMs: parameters.observeMs ?? 1500, timeline,
        heading: document.querySelector('[data-testid="operation-status"]')?.textContent ?? null,
        resultText: required('#recovery-result').textContent,
        conflictNotice: required('#recovery-result').textContent.includes('This page never moves, closes or replaces tabs'),
        rows: rowElements.map(item => ({ key: item.dataset.tabKey, text: item.textContent })),
      };
    } finally {
      clearInterval(interval);
    }
  }
  if (action === 'clear') {
    required('#clear-button').click();
    await waitFor(() => !document.querySelector('[data-testid="group-card"]') && required('#clear-button').disabled, 'Clear to finish');
    return { cleared: true };
  }
  throw new Error(`Unknown harness action ${action}`);
})().then(value => done({ value }), error => done({ error: String(error), stack: error.stack }));
