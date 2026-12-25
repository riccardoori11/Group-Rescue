// Marionette-only DOM observer. Never packaged; production application is unchanged.
const [action, parameters, done] = arguments;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = document.documentElement;
const required = selector => {
  const node = document.querySelector(selector);
  if (!node) throw Error(`Missing ${selector}`);
  return node;
};
const check = (ok, message) => { if (!ok) throw Error(message); };
async function until(predicate, description, timeout = 15000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) { if (predicate()) return; await sleep(25); }
  throw Error(`Timeout ${description}: ${document.querySelector('#app-status')?.textContent}`);
}
const snapshot = () => ({
  summary: required('#preview-summary').textContent,
  cards: document.querySelectorAll('[data-testid="group-card"]').length,
  rows: document.querySelectorAll('[data-testid="tab-row"]').length,
  elements: document.querySelectorAll('*').length,
  restoreDisabled: required('#restore-button').disabled,
  fileCount: required('#file-input').files.length,
  heartbeat: { ticks: Number(root.dataset.capacityTicks), maxGapMs: Number(root.dataset.capacityGap),
    intervalMs: 25, elapsedMs: performance.now() - Number(root.dataset.capacityStart) },
  interruption: root.dataset.capacityInterrupted ? JSON.parse(root.dataset.capacityInterrupted) : null,
});
(async () => {
  if (action === 'setup') {
    await until(() => document.querySelector('#file-input'), 'UI mount');
    root.dataset.capacityTicks = '0'; root.dataset.capacityGap = '0';
    root.dataset.capacityStart = String(performance.now());
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      if (root.dataset.capacityMeasuring === 'true') {
        root.dataset.capacityTicks = String(Number(root.dataset.capacityTicks) + 1);
        root.dataset.capacityGap = String(Math.max(Number(root.dataset.capacityGap), now - last));
      }
      last = now;
    }, 25);
    required('#file-input').addEventListener('change', () => {
      root.dataset.capacityTicks = '0'; root.dataset.capacityGap = '0';
      root.dataset.capacityStart = String(performance.now());
      root.dataset.capacityMeasuring = 'true';
      delete root.dataset.capacityInterrupted;
      const mode = root.dataset.capacityMode;
      if (mode === 'cancel' || mode === 'clear') setTimeout(() => {
        const wasPending = required('#file-input').disabled && !required('#cancel-button').hidden;
        root.dataset.capacityInterrupted = JSON.stringify({ mode, wasPending,
          elapsedMs: performance.now() - Number(root.dataset.capacityStart) });
        required(mode === 'cancel' ? '#cancel-button' : '#clear-button').click();
      }, 50);
    }, true);
    return { ready: true };
  }
  if (action === 'arm') { root.dataset.capacityMode = parameters.mode ?? 'normal'; return { armed: true }; }
  if (action === 'preview') {
    await until(() => !required('#file-input').disabled && required('#preview-summary').textContent.includes(parameters.summary), 'capacity preview');
    // Include the final rendering turn in timer-gap measurements.
    await sleep(100);
    const result = snapshot(); root.dataset.capacityMeasuring = 'false';
    // Restore ships enabled (detect-stop-report); this harness never clicks it.
    check(result.fileCount === 0, 'FileList invariant');
    check(result.cards === parameters.cards && result.rows === parameters.rows, `Initial DOM bound: ${result.cards} cards/${result.rows} rows`);
    check(result.heartbeat.ticks > 0 && result.heartbeat.maxGapMs <= parameters.maxGapMs, 'Main-thread heartbeat exceeded stated budget');
    return result;
  }
  if (action === 'paginate-search') {
    const selected = required('#selection-summary').textContent;
    required('[data-testid="show-more-groups"]').click();
    check(document.querySelectorAll('[data-testid="group-card"]').length === 40, 'Expected40 group cards after pagination');
    check(required('#selection-summary').textContent === selected, 'Pagination changed selection');
    const search = required('#group-search');
    const results = [];
    for (const query of ['Capacity group 1999', '/g1999/t9/h24']) {
      const start = performance.now();
      search.value = query; search.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(50);
      check(document.querySelectorAll('[data-testid="group-card"]').length === 1, 'Search failed to reach unrendered last group');
      check(required('#group-list').textContent.includes(query), 'Expected far-end match missing');
      check(required('#selection-summary').textContent === selected, 'Search changed selection');
      results.push({ query, elapsedMs: performance.now() - start, rows: document.querySelectorAll('[data-testid="tab-row"]').length });
    }
    search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true }));
    check(document.querySelectorAll('[data-testid="group-card"]').length === 20, 'Search reset did not reset group pagination');
    return { results, selectionPreserved: true };
  }
  if (action === 'more-tabs') {
    required('[data-testid="show-more-tabs"]').click();
    check(document.querySelectorAll('[data-testid="tab-row"]').length === 200, 'Expected200 rows after pagination');
    return snapshot();
  }
  if (action === 'diagnostics') {
    const summary = required('[data-testid="diagnostic-page-summary"]');
    check(summary.textContent === 'Showing 100 of 150 details.', 'Diagnostics initial page bound');
    check(document.querySelectorAll('.diagnostics li').length === 100, 'Diagnostics rendered hidden rows eagerly');
    const details = required('[data-testid="show-more-diagnostics"]').closest('details');
    details.open = true;
    required('[data-testid="show-more-diagnostics"]').click();
    check(document.querySelectorAll('.diagnostics li').length === 150, 'Diagnostics pagination lost records');
    return { initial: 100, afterMore: 150 };
  }
  if (action === 'huge-display') {
    check(required('#excerpt-note').textContent.includes('shortened'), 'Missing explicit shortened-text explanation');
    const textLengths = [...document.querySelectorAll('#app *')].flatMap(node =>
      [...node.childNodes].filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent.length));
    const ariaLengths = [...document.querySelectorAll('#app [aria-label]')].map(node => node.getAttribute('aria-label').length);
    check(Math.max(...textLengths) <= 600, 'Oversized imported text leaked into a DOM text node');
    check(Math.max(...ariaLengths) <= 600, 'Oversized imported text leaked into aria-label');
    const search = required('#group-search');
    const searchTimings = [];
    for (const query of ['HIDDEN_GROUP_TAIL', 'HIDDEN_URL_TAIL', 'HIDDEN_TITLE_TAIL']) {
      root.dataset.capacityTicks = '0'; root.dataset.capacityGap = '0';
      root.dataset.capacityMeasuring = 'true';
      search.value = query;
      const started = performance.now();
      search.dispatchEvent(new Event('input', { bubbles: true }));
      const synchronousDispatchMs = performance.now() - started;
      // Let the page timer run after the synchronous search/render turn, so its
      // observed gap includes that work rather than measuring only before it.
      await sleep(100);
      root.dataset.capacityMeasuring = 'false';
      const timing = { query, synchronousDispatchMs, elapsedWithSettlingMs: performance.now() - started,
        heartbeatTicks: Number(root.dataset.capacityTicks), maxTimerGapMs: Number(root.dataset.capacityGap),
        timerIntervalMs: 25, settlingWaitMs: 100 };
      searchTimings.push(timing);
      check(document.querySelectorAll('[data-testid="group-card"]').length === 1 && document.querySelectorAll('[data-testid="tab-row"]').length === 1,
        'Search failed to inspect full source beyond displayed excerpt');
      if (parameters.maxGapMs !== undefined) {
        check(timing.heartbeatTicks > 0 && timing.maxTimerGapMs <= parameters.maxGapMs,
          `Huge-string search heartbeat exceeded budget: ${JSON.stringify(timing)}`);
      }
    }
    return { maxTextNodeLength: Math.max(...textLengths), maxAriaLabelLength: Math.max(...ariaLengths), fullSourceSearch: true,
      searchTimings, heartbeatThresholdMs: parameters.maxGapMs ?? null,
      timingBoundary: 'Observed full-source search/render dispatch and page scheduling on this workload only; not a general CPU or allocation bound.' };
  }
  if (action === 'clear') {
    required('#clear-button').click();
    await until(() => required('#clear-button').disabled && !document.querySelector('[data-testid="group-card"]'), 'clear');
    return snapshot();
  }
  if (action === 'interrupted') {
    await until(() => root.dataset.capacityInterrupted && !required('#file-input').disabled, 'pending import interruption');
    const interrupted = JSON.parse(root.dataset.capacityInterrupted);
    check(interrupted.wasPending, 'Import completed before interruption; this run cannot prove pending cancellation');
    // Observe beyond the worker deadline so a stale terminal result would surface.
    const end = performance.now() + parameters.observeMs;
    let samples = 0;
    while (performance.now() < end) {
      check(!document.querySelector('[data-testid="group-card"]'), 'Late worker result repopulated preview');
      check(required('#file-summary').textContent === 'No backup loaded.', 'Stale file identity survived interruption');
      check(required('#file-input').files.length === 0, 'Interrupted FileList retained');
      await sleep(50); samples++;
    }
    root.dataset.capacityMeasuring = 'false';
    return { ...snapshot(), samples, observationMs: parameters.observeMs,
      boundary: 'Real UI reported pending at interruption; worker start/termination is not instrumented.' };
  }
  throw Error(`Unknown action ${action}`);
})().then(value => done({ value }), error => done({ error: String(error), snapshot: document.querySelector('#file-input') ? snapshot() : null }));
