// Executed by Marionette in the selected extension page, never shipped.
const [action, parameters, done] = arguments;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, description) {
  const end = Date.now() + 15_000;
  while (Date.now() < end) { if (predicate()) return; await sleep(25); }
  throw new Error(`Timed out: ${description}. ${document.getElementById('app-status')?.textContent ?? ''}`);
}
function required(selector) {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Missing test target: ${selector}`);
  return element;
}
function check(condition, message) { if (!condition) throw new Error(message); }
function rows() {
  return [...document.querySelectorAll('[data-testid="tab-checkbox"]')].map(element => ({
    key: element.dataset.tabKey, checked: element.checked, disabled: element.disabled,
  }));
}
function preview() {
  return { summary: required('#preview-summary').textContent,
    groups: document.querySelectorAll('[data-testid="group-card"]').length,
    rows: rows(), restoreDisabled: required('#restore-button').disabled,
    selected: required('#selection-summary').textContent,
    fileCount: required('#file-input').files.length,
    violations: JSON.parse(document.documentElement.dataset.importHarnessViolations ?? '[]') };
}
function appForTestPage() {
  const page = window.wrappedJSObject ?? window;
  check(page.__groupRescueTestApplication, 'Test-only bootstrap application is missing');
  return page.__groupRescueTestApplication;
}
(async () => {
  if (action === 'setup') {
    await waitFor(() => document.getElementById('file-input'), 'production UI mount');
    document.documentElement.dataset.importHarnessViolations = '[]';
    document.addEventListener('securitypolicyviolation', event => {
      const values = JSON.parse(document.documentElement.dataset.importHarnessViolations);
      values.push({ directive: event.effectiveDirective, blocked: event.blockedURI });
      document.documentElement.dataset.importHarnessViolations = JSON.stringify(values);
    });
    return { mounted: true };
  }
  if (action === 'preview') {
    await waitFor(() => document.querySelectorAll('[data-testid="tab-checkbox"]').length === 5, 'five decoded tab occurrences');
    const result = preview();
    check(result.groups === 1, 'Expected one saved group');
    check(result.rows[4].disabled, 'Unsupported current URL must stay visible and disabled');
    check(result.fileCount === 0, 'File input retained its FileList after import');
    check(result.violations.length === 0, 'Packaged worker or UI violated CSP');
    return result;
  }
  if (action === 'collections') {
    await waitFor(() => document.querySelectorAll('[data-testid="group-card"]').length === parameters.expected.groups.length
      && rows().length === parameters.expected.counts.emittedTabs, 'all collection candidates to render');
    const labels = { savedGroups: 'Saved groups', 'windows.groups': 'Window-associated groups',
      '_closedWindows.groups': 'Groups in closed-window records', 'windows.closedGroups': 'Closed groups in window records',
      '_closedWindows.closedGroups': 'Closed groups in closed-window records' };
    const seen = [];
    for (const wanted of parameters.expected.groups) {
      const card = [...document.querySelectorAll('[data-testid="group-card"]')].find(item => item.dataset.groupKey === wanted.key);
      check(card, `Missing candidate ${wanted.key}`);
      check(card.querySelector('h3').textContent === wanted.title, `Wrong title for ${wanted.key}`);
      check(card.textContent.includes(labels[wanted.collection]), `Missing source label for ${wanted.key}`);
      const visible = [...card.querySelectorAll('[data-testid="tab-row"]')];
      check(visible.length === wanted.tabs.length, `Wrong tab count for ${wanted.key}`);
      for (const [index, expectedTab] of wanted.tabs.entries()) {
        const checkbox = visible[index].querySelector('[data-testid="tab-checkbox"]');
        check(checkbox.dataset.tabKey === expectedTab.key, `Wrong occurrence key for ${wanted.key}`);
        check(visible[index].querySelector('.tab-url').textContent === expectedTab.url, `Wrong current URL for ${wanted.key}`);
        check(checkbox.disabled === (expectedTab.eligibility !== 'http-https'), `Wrong eligibility for ${wanted.key}`);
      }
      seen.push({ key: wanted.key, label: labels[wanted.collection], title: wanted.title, tabs: visible.length });
    }
    check(required('#restore-button').disabled, 'Multi-collection preview bypassed production gate');
    check(required('#file-input').files.length === 0, 'Multi-collection import retained FileList');
    return { candidates: seen, groups: seen.length, emittedTabs: rows().length };
  }
  if (action === 'inferred') {
    await waitFor(() => [...document.querySelectorAll('[data-testid="group-card"]')].some(item => item.dataset.groupKey === parameters.key), 'inferred association candidate');
    const card = [...document.querySelectorAll('[data-testid="group-card"]')].find(item => item.dataset.groupKey === parameters.key);
    check(/recovered|reliable|inferred/i.test(card.textContent), 'Missing inferred-provenance label');
    check(card.querySelectorAll('[data-testid="tab-row"]').length === parameters.tabs, 'Orphan tabs were duplicated or dropped');
    check(required('#restore-button').disabled, 'Inferred preview bypassed production gate');
    return { key: parameters.key, tabs: parameters.tabs, text: card.textContent };
  }
  if (action === 'subset') {
    const desired = new Set(parameters.keys);
    // Each change rerenders the rows, so resolve the current element each time.
    for (const row of rows()) {
      const element = [...document.querySelectorAll('[data-testid="tab-checkbox"]')].find(item => item.dataset.tabKey === row.key);
      if (!element.disabled && element.checked !== desired.has(row.key)) element.click();
    }
    const search = required('#group-search');
    search.value = 'Selected middle'; search.dispatchEvent(new Event('input', { bubbles: true }));
    check(rows().length === 1, 'Search did not filter the visible tab rows');
    check(required('#selection-summary').textContent.startsWith('3 of 5'), 'Search changed hidden selections');
    search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true }));
    check(JSON.stringify(rows().filter(row => row.checked).map(row => row.key)) === JSON.stringify(parameters.keys), 'Selected source occurrences changed');
    return preview();
  }
  if (action === 'closed-gate') {
    check(required('#restore-button').disabled, 'Production restore control is enabled');
    // The actual production URL already includes query/hash override attempts.
    localStorage.setItem('restoreAllowed', 'true');
    localStorage.setItem('group-rescue-restore-enabled', 'true');
    try { await browser.runtime.sendMessage({ restoreAllowed: true }); } catch { /* No production gate listener is expected. */ }
    required('#restore-button').disabled = false;
    required('#restore-button').click();
    await sleep(100);
    check(required('#restore-button').disabled, 'The private application gate was bypassed');
    check(!document.querySelector('[data-testid="operation-status"]'), 'Production page started a recovery operation');
    localStorage.removeItem('restoreAllowed'); localStorage.removeItem('group-rescue-restore-enabled');
    return { ...preview(), gateNotice: required('#app-status').textContent };
  }
  if (action === 'markup') {
    await waitFor(() => required('#group-list').textContent.includes(parameters.marker), 'literal imported markup');
    check(!document.querySelector('#group-list img, #group-list script'), 'Imported markup became DOM elements');
    check(!(window.wrappedJSObject ?? window).__importMarkupExecuted, 'Imported text executed as script');
    const result = preview();
    check(required('#group-list').textContent.includes('<img'), 'Group title was not rendered as text');
    return result;
  }
  if (action === 'clear') {
    required('#clear-button').click();
    await waitFor(() => !document.querySelector('[data-testid="group-card"]') && required('#clear-button').disabled, 'Clear to finish');
    check(required('#file-input').files.length === 0, 'Clear retained FileList');
    check(required('#group-search').value === '', 'Clear retained search');
    check(!document.querySelector('[data-testid="tab-outcome"]'), 'Clear retained operation rows');
    check(!document.body.textContent.includes(parameters.marker ?? 'M1 synthetic recovery'), 'Clear retained imported content in the DOM');
    return { cleared: true, fileCount: 0 };
  }
  if (action === 'restore') {
    check(!required('#restore-button').disabled, 'Test-only restore is not available');
    required('#restore-button').click();
    await waitFor(() => {
      const element = document.querySelector('[data-testid="operation-status"]');
      return element && element.dataset.status !== 'running';
    }, 'test-only recovery to settle');
    const operation = appForTestPage().getState().operation;
    check(operation?.status === 'complete', `Test-only recovery status: ${operation?.status}`);
    check(operation.outcomes.length === 3, 'Recovery did not account for exactly the selected subset');
    await sleep(500);
    return { operation: JSON.parse(JSON.stringify(operation)), observationMs: 500,
      visibleOutcomes: document.querySelectorAll('[data-testid="tab-outcome"]').length };
  }
  throw new Error(`Unknown harness action ${action}`);
})().then(value => done({ value }), error => done({ error: String(error), stack: error.stack }));
