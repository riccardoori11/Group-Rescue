import type { RecoveryApplication, RecoveryViewState } from '../types/application.js';
import { copyInstructions, limitations, noGroupsOutcome } from './guidance.js';
import type { BackupDetails } from './guidance.js';
import type {
  Diagnostic, GroupCollection, GroupColor, RecoverableGroup, RecoverableTab, RestoreSnapshot,
} from '../types/recovery.js';

const collectionNames: Readonly<Record<GroupCollection, string>> = {
  savedGroups: 'Saved groups',
  'windows.groups': 'Window-associated groups',
  '_closedWindows.groups': 'Groups in closed-window records',
  'windows.closedGroups': 'Closed groups in window records',
  '_closedWindows.closedGroups': 'Closed groups in closed-window records',
};
/** Closed-tab and previous-session sources share a collection but differ by path. */
function sourceLabel(group: RecoverableGroup): string {
  const { collection, sourcePath } = group.provenance;
  const closedTabs = group.key.endsWith('::closed-tabs') || sourcePath.endsWith('._closedTabs');
  return `${sourcePath.startsWith('lastSessionState.') ? 'Previous session · ' : ''}${closedTabs ? 'Tabs closed from a group' : collectionNames[collection]}`;
}
const colors = new Set<GroupColor>(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']);
const titleLimit = 256;
const urlLimit = 512;
const colorLimit = 64;

function excerpt(value: string, limit: number): string {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function matches(value: string | undefined, term: string): boolean {
  return value !== undefined && value.toLocaleLowerCase().includes(term);
}

function eligible(tab: RecoverableTab): boolean {
  if (tab.eligibility !== 'http-https') return false;
  if (tab.sourceContext === 'default') return tab.sourceContainerId === undefined || tab.sourceContainerId === 0;
  return tab.sourceContext === 'container' && typeof tab.sourceContainerId === 'number' &&
    Number.isSafeInteger(tab.sourceContainerId) && tab.sourceContainerId > 0;
}

function unavailableReason(tab: RecoverableTab): string {
  if (tab.sourceContext === 'invalid' || tab.eligibility === 'invalid-context') return 'Unavailable: original browsing context is invalid or unknown.';
  if (tab.eligibility === 'invalid-history') return 'Unavailable: the current history entry could not be identified.';
  if (tab.eligibility === 'missing-url') return 'Unavailable: no current URL was found.';
  if (tab.eligibility === 'unsupported-url') return 'Unavailable: only HTTP and HTTPS URLs can be restored.';
  return 'Unavailable: source browsing context is inconsistent.';
}

/** Text-only view. It owns selection state; application/controller own recovery. */
export function mountRecoveryUI(root: HTMLElement, app: RecoveryApplication): () => void {
  const document = root.ownerDocument;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className !== undefined) element.className = className;
    return element;
  };
  const button = (id: string, label: string, className = 'button'): HTMLButtonElement => {
    const element = make('button', label, className);
    element.id = id;
    element.dataset.testid = id;
    element.type = 'button';
    return element;
  };
  const selections = new Map<string, Set<string>>();
  const consents = new Map<string, Set<string>>();
  const shownCounts = new Map<string, number>();
  const pageSize = 100;
  const groupPageSize = 20;
  let shownGroups = groupPageSize;
  let sourceTabs = new Map<string, RecoverableTab>();
  let diagnosticSequence = 0;
  let diagnosticViews = new WeakMap<readonly Diagnostic[], { id: number; shown: number; open: boolean }>();
  let activeGroupKey: string | undefined;
  let query = '';
  let localError: string | undefined;
  let disposed = false;
  let state: RecoveryViewState = app.getState();
  let lastResult: RecoveryViewState['parseResult'];
  let lastFileName: string | undefined;
  let lastPhase: RecoveryViewState['phase'] = 'empty';
  let lastBusy = false;
  let shownOutcomes = pageSize;
  let lastOperationId: string | undefined;
  let outcomesOpen: boolean | undefined;
  let noticeText: string | undefined;
  let noticePhase: RecoveryViewState['phase'] | undefined;
  // Optional parser-supplied facts (last update, window/tab counts). Nothing
  // provides them yet; assign here when ParseResult grows such a field.
  const backupDetails = (_result: NonNullable<RecoveryViewState['parseResult']>): BackupDetails | undefined => undefined;

  const shell = make('main', undefined, 'app-shell');
  const header = make('header', undefined, 'page-header');
  const brand = make('p', 'Firefox session recovery', 'eyebrow');
  const title = make('h1', 'Group Rescue');
  header.append(brand, title, make('p', 'Find the groups you need. Choose the tabs you want to recover.', 'lede'));

  const gate = make('aside', undefined, 'callout');
  gate.id = 'restore-gate';
  gate.dataset.testid = 'restore-gate';
  const gateTitle = make('strong');
  const gateText = make('p');
  gate.append(gateTitle, gateText);
  function renderGate(): void {
    gateTitle.textContent = state.restoreAllowed ? 'Before you recover' : 'Restoration unavailable';
    gateText.textContent = state.restoreAllowed
      ? 'Recovery opens a new window and adds your tabs one step at a time. Avoid moving, closing, pinning or regrouping tabs until it finishes. If Firefox reports a change, recovery stops and lists what happened. A change made at the exact moment Firefox groups or styles the tabs can still take effect: a tab may be pulled into the recovery window, or a recovered group you moved may receive tabs or its name and color in its new window. Nothing is moved back automatically.'
      : 'You can inspect backups and choose tabs. Restoration is disabled in this build.';
  }

  const importSection = make('section', undefined, 'panel import-panel');
  importSection.setAttribute('aria-labelledby', 'import-heading');
  const importHeading = make('h2', '1. Choose a backup copy');
  importHeading.id = 'import-heading';
  const guidance = copyInstructions(make);
  const limits = limitations(make);
  const localNote = make('p', 'Files stay on this device. Group Rescue reads saved, window-associated and closed groups from supported, unencrypted Firefox backups. Recovered groups with missing or conflicting details are clearly marked.', 'muted');
  const fileLabel = make('label', 'Firefox session backup');
  fileLabel.htmlFor = 'file-input';
  const fileInput = make('input');
  fileInput.type = 'file';
  fileInput.id = 'file-input';
  fileInput.dataset.testid = 'file-input';
  // Deliberately no `accept` attribute: upgrade.jsonlz4-<build> names have no
  // usable extension, and the parser recognizes content rather than file names.
  fileInput.setAttribute('aria-describedby', 'file-guidance');
  localNote.id = 'file-guidance';
  const fileSummary = make('p', 'No backup loaded.', 'file-summary');
  fileSummary.id = 'file-summary';
  const importActions = make('div', undefined, 'actions');
  const cancelButton = button('cancel-button', 'Cancel');
  const clearButton = button('clear-button', 'Clear loaded backup', 'button secondary');
  importActions.append(cancelButton, clearButton);
  importSection.append(importHeading, guidance, limits, localNote, fileLabel, fileInput, fileSummary, importActions);

  const statusRegion = make('div', undefined, 'status-region');
  statusRegion.id = 'app-status';
  statusRegion.dataset.testid = 'app-status';
  statusRegion.setAttribute('role', 'status');
  statusRegion.setAttribute('aria-live', 'polite');
  const errorRegion = make('div', undefined, 'error-region');
  errorRegion.id = 'app-error';
  errorRegion.tabIndex = -1;
  errorRegion.setAttribute('role', 'alert');

  const previewSection = make('section', undefined, 'preview-section');
  previewSection.setAttribute('aria-labelledby', 'preview-heading');
  const previewHeading = make('h2', '2. Preview and select tabs');
  previewHeading.id = 'preview-heading';
  const previewSummary = make('p', undefined, 'muted');
  previewSummary.id = 'preview-summary';
  const parseDiagnostics = make('div');
  parseDiagnostics.id = 'parse-diagnostics';
  const noGroups = make('div');
  noGroups.id = 'no-groups';
  const searchLabel = make('label', 'Search loaded groups and tabs');
  searchLabel.htmlFor = 'group-search';
  const search = make('input');
  search.id = 'group-search';
  search.dataset.testid = 'group-search';
  search.type = 'search';
  search.placeholder = 'Group name, tab title or URL';
  search.setAttribute('aria-describedby', 'search-note');
  const searchNote = make('p', 'Searching does not change your selections.', 'muted compact');
  searchNote.id = 'search-note';
  const excerptNote = make('p', 'Long names and URLs are shortened in this preview. Search checks their full text; recovery retains the original URL.', 'muted compact');
  excerptNote.id = 'excerpt-note';
  const groupList = make('div', undefined, 'group-list');
  groupList.id = 'group-list';
  previewHeading.tabIndex = -1;
  previewSection.append(previewHeading, previewSummary, parseDiagnostics, noGroups, searchLabel, search, searchNote, excerptNote, groupList);

  const restoreSection = make('section', undefined, 'panel restore-panel');
  restoreSection.setAttribute('aria-labelledby', 'restore-heading');
  const restoreHeading = make('h2', '3. Recover one selected group');
  restoreHeading.id = 'restore-heading';
  const selectionSummary = make('p');
  selectionSummary.id = 'selection-summary';
  selectionSummary.setAttribute('aria-live', 'polite');
  const restoreNote = make('p', 'Recovery creates an open native group in a new window. Keep this page open until it finishes. Closing or reloading it loses retry controls; tabs already created are kept.', 'muted');
  const restoreButton = button('restore-button', 'Restore selected tabs in a new window', 'button primary');
  const consentNote = make('p', undefined, 'muted');
  consentNote.id = 'consent-note';
  restoreButton.setAttribute('aria-describedby', 'consent-note restore-gate');
  restoreSection.append(restoreHeading, selectionSummary, consentNote, restoreNote, gate, restoreButton);

  const resultSection = make('section', undefined, 'panel result-panel');
  resultSection.id = 'recovery-result';
  resultSection.dataset.testid = 'recovery-result';
  resultSection.setAttribute('aria-labelledby', 'result-heading');
  const retryButton = button('retry-button', 'Retry failed work', 'button secondary');
  const footer = make('footer', 'Imported backup data is kept in memory. Clear the loaded backup when you finish.', 'page-footer');
  shell.append(header, importSection, statusRegion, errorRegion, previewSection, restoreSection, resultSection, footer);
  root.replaceChildren(shell);

  function diagnostics(values: readonly Diagnostic[], label: string, openByDefault = false): HTMLElement | undefined {
    if (!values.length) return undefined;
    let view = diagnosticViews.get(values);
    if (!view) {
      view = { id: diagnosticSequence++, shown: pageSize, open: openByDefault };
      diagnosticViews.set(values, view);
    }
    const record = view;
    const details = make('details', undefined, 'diagnostics');
    details.append(make('summary', `${label} (${values.length})`));
    details.open = record.open;
    details.addEventListener('toggle', () => { record.open = details.open; });
    const content = make('div');
    details.append(content);
    const draw = (fallbackId?: string): void => {
      const activeId = document.activeElement instanceof HTMLElement ? document.activeElement.id : '';
      content.replaceChildren();
      const list = make('ul');
      for (const [index, value] of values.slice(0, record.shown).entries()) {
        const item = make('li');
        item.id = `diagnostic-${record.id}-${index}`;
        item.tabIndex = -1;
        item.append(make('span', excerpt(value.message, urlLimit)), make('span', ` ${excerpt(value.sourcePath, titleLimit)} · ${excerpt(value.code, colorLimit)}`, 'diagnostic-source'));
        list.append(item);
      }
      content.append(list);
      if (values.length > pageSize) {
        const count = make('p', `Showing ${Math.min(record.shown, values.length)} of ${values.length} details.`, 'muted compact');
        count.dataset.testid = 'diagnostic-page-summary';
        content.append(count);
      }
      if (record.shown < values.length) {
        const more = button(`show-more-diagnostics-${record.id}`, `Show ${Math.min(pageSize, values.length - record.shown)} more details`, 'text-button');
        more.dataset.testid = 'show-more-diagnostics';
        more.addEventListener('click', () => {
          const firstNew = record.shown;
          record.shown += pageSize;
          draw(`diagnostic-${record.id}-${firstNew}`);
        });
        content.append(more);
      }
      // The initial fragment is not mounted yet; focus recovery matters only
      // for an explicit expansion of an already-mounted diagnostic list.
      if (fallbackId) restoreFocus(activeId, fallbackId);
    };
    draw();
    return details;
  }

  function restoreFocus(activeId: string, fallbackId?: string): void {
    const focused = activeId ? document.getElementById(activeId) : null;
    const fallback = fallbackId ? document.getElementById(fallbackId) : null;
    if (focused instanceof HTMLElement && root.contains(focused)) focused.focus({ preventScroll: true });
    else if (fallback instanceof HTMLElement && root.contains(fallback)) fallback.focus({ preventScroll: false });
  }

  function selectedGroup(): RecoverableGroup | undefined {
    return state.parseResult?.groups.find(group => group.key === activeGroupKey);
  }

  function resetSelection(): void {
    selections.clear();
    consents.clear();
    shownCounts.clear();
    shownGroups = groupPageSize;
    diagnosticViews = new WeakMap();
    diagnosticSequence = 0;
    activeGroupKey = undefined;
    query = '';
    search.value = '';
  }

  function initializeSelection(): void {
    const groups = state.parseResult?.groups ?? [];
    const keys = new Set(groups.map(group => group.key));
    for (const key of selections.keys()) if (!keys.has(key)) { selections.delete(key); consents.delete(key); }
    for (const group of groups) {
      if (!selections.has(group.key)) {
        selections.set(group.key, new Set(group.tabs.filter(eligible).map(tab => tab.key)));
        consents.set(group.key, new Set());
      }
    }
    if (!activeGroupKey || !keys.has(activeGroupKey)) activeGroupKey = groups.find(group => group.tabs.some(eligible))?.key ?? groups[0]?.key;
  }

  function renderSelection(): void {
    const group = selectedGroup();
    const selected = group?.tabs.filter(tab => selections.get(group.key)?.has(tab.key)) ?? [];
    const needsConsent = selected.filter(tab => tab.sourceContext === 'container' && !consents.get(group!.key)?.has(tab.key)).length;
    selectionSummary.textContent = group ? `${selected.length} of ${group.tabs.length} tabs selected in “${excerpt(group.title || 'Untitled group', titleLimit)}”.` : 'Choose a group to inspect its selection.';
    consentNote.textContent = needsConsent ? `${needsConsent} selected container tab${needsConsent === 1 ? ' needs' : 's need'} explicit acknowledgement below before restoration.` :
      'Duplicate URLs remain separate tabs. Your selection is restored in its original order.';
    const busy = state.phase === 'parsing' || state.phase === 'restoring' || state.phase === 'clearing';
    restoreButton.disabled = !state.restoreAllowed || busy || !selected.length || needsConsent > 0;
    restoreButton.setAttribute('aria-describedby', 'consent-note restore-gate');
    renderGate();
    restoreSection.hidden = !state.parseResult?.groups.length;
  }

  function renderGroups(fallbackId?: string): void {
    const activeId = document.activeElement instanceof HTMLElement ? document.activeElement.id : '';
    groupList.replaceChildren();
    const groups = state.parseResult?.groups ?? [];
    const term = query.trim().toLocaleLowerCase();
    const busy = state.phase === 'parsing' || state.phase === 'restoring' || state.phase === 'clearing';
    const matchingGroups = groups.map((group, groupIndex) => {
      const groupMatch = !term || matches(group.title, term);
      const visibleTabs = group.tabs.map((tab, tabIndex) => ({ tab, tabIndex })).filter(({ tab }) =>
        groupMatch || matches(tab.title, term) || matches(tab.url, term));
      return { group, groupIndex, groupMatch, visibleTabs };
    }).filter(value => value.groupMatch || value.visibleTabs.length > 0);
    if (groups.length) {
      const summary = make('p', `Showing ${Math.min(shownGroups, matchingGroups.length)} of ${matchingGroups.length} ${term ? 'matching ' : ''}groups${term ? ` (${groups.length} loaded)` : ''}.`, 'muted compact');
      summary.id = 'group-page-summary';
      summary.dataset.testid = 'group-page-summary';
      summary.setAttribute('role', 'status');
      groupList.append(summary);
    }
    for (const { group, groupIndex, groupMatch, visibleTabs } of matchingGroups.slice(0, shownGroups)) {
      const card = make('section', undefined, 'group-card');
      card.dataset.testid = 'group-card';
      card.dataset.groupKey = group.key;
      const headingId = `group-title-${groupIndex}`;
      card.setAttribute('aria-labelledby', headingId);
      const groupHeader = make('div', undefined, 'group-header');
      const radio = make('input');
      radio.type = 'radio';
      radio.name = 'recovery-group';
      radio.id = `group-select-${groupIndex}`;
      radio.dataset.testid = 'group-select';
      radio.dataset.groupKey = group.key;
      radio.checked = activeGroupKey === group.key;
      radio.disabled = busy;
      radio.setAttribute('aria-label', `Choose group ${excerpt(group.title || 'Untitled group', titleLimit)}`);
      radio.addEventListener('change', () => { if (radio.checked) { activeGroupKey = group.key; renderGroups(); renderSelection(); } });
      const color = group.color !== undefined && colors.has(group.color) ? group.color : 'grey';
      const swatch = make('span', undefined, `group-color color-${color}`);
      swatch.setAttribute('aria-hidden', 'true');
      const heading = make('h3');
      heading.id = headingId;
      const groupLabel = make('label');
      groupLabel.htmlFor = radio.id;
      groupLabel.append(swatch, make('span', excerpt(group.title || 'Untitled group', titleLimit)));
      heading.append(groupLabel);
      groupHeader.append(radio, heading);
      const available = group.tabs.filter(eligible).length;
      const windowRecord = group.provenance.windowOrdinal === undefined ? '' : ` · Window record ${group.provenance.windowOrdinal + 1}`;
      const metadata = make('p', `${sourceLabel(group)}${windowRecord} · ${group.tabs.length} tabs · ${available} available · ${group.tabs.length - available} unavailable`, 'muted compact');
      const appearance = make('p', `Color: ${excerpt(group.color ?? group.sourceColor ?? 'unspecified', colorLimit)} · ${group.collapsed === true ? 'Originally collapsed' : group.collapsed === false ? 'Originally expanded' : 'Collapse state unavailable'}`, 'muted compact');
      card.append(groupHeader, metadata, appearance);
      if (group.provenance.inferred) card.append(make('p',
        'Recovered without reliable group details. The tab references were preserved; the original name, color or collapse state may be unavailable.', 'callout'));
      const groupWarnings = diagnostics(group.diagnostics, 'Group warnings');
      if (groupWarnings) card.append(groupWarnings);
      const controls = make('div', undefined, 'actions compact');
      const selectAll = button(`select-all-${groupIndex}`, 'Select all available in group', 'text-button');
      const selectNone = button(`select-none-${groupIndex}`, 'Deselect entire group', 'text-button');
      selectAll.disabled = busy || available === 0;
      selectNone.disabled = busy || !selections.get(group.key)?.size;
      selectAll.addEventListener('click', () => {
        selections.set(group.key, new Set(group.tabs.filter(eligible).map(tab => tab.key)));
        activeGroupKey = group.key;
        renderGroups(); renderSelection();
      });
      selectNone.addEventListener('click', () => { selections.get(group.key)?.clear(); renderGroups(); renderSelection(); });
      controls.append(selectAll, selectNone);
      card.append(controls);
      if (term && !groupMatch) card.append(make('p', `${visibleTabs.length} matching tabs shown. Hidden selections are preserved.`, 'muted compact'));
      const list = make('ul', undefined, 'tab-list');
      const shown = shownCounts.get(group.key) ?? pageSize;
      for (const { tab, tabIndex } of visibleTabs.slice(0, shown)) {
        const item = make('li', undefined, 'tab-row');
        item.id = `tab-row-${groupIndex}-${tabIndex}`;
        item.tabIndex = -1;
        item.dataset.testid = 'tab-row';
        item.dataset.tabKey = tab.key;
        const checkbox = make('input');
        checkbox.type = 'checkbox';
        checkbox.id = `tab-${groupIndex}-${tabIndex}`;
        checkbox.dataset.testid = 'tab-checkbox';
        checkbox.dataset.tabKey = tab.key;
        checkbox.checked = selections.get(group.key)?.has(tab.key) ?? false;
        checkbox.disabled = busy || !eligible(tab);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) { selections.get(group.key)?.add(tab.key); activeGroupKey = group.key; }
          else selections.get(group.key)?.delete(tab.key);
          renderGroups(); renderSelection();
        });
        const text = make('div', undefined, 'tab-copy');
        const label = make('label', tab.title ? excerpt(tab.title, titleLimit) : tab.url ? excerpt(tab.url, urlLimit) : `Tab ${tab.ordinal + 1}`, 'tab-title');
        label.htmlFor = checkbox.id;
        text.append(label);
        if (tab.url) text.append(make('p', excerpt(tab.url, urlLimit), 'tab-url'));
        if (!eligible(tab)) text.append(make('p', unavailableReason(tab), 'unavailable-reason'));
        if (tab.sourceContext === 'container' && eligible(tab)) {
          const consentLabel = make('label', undefined, 'container-consent');
          const consent = make('input');
          consent.type = 'checkbox';
          consent.id = `context-${groupIndex}-${tabIndex}`;
          consent.dataset.testid = 'container-consent';
          consent.dataset.tabKey = tab.key;
          consent.checked = consents.get(group.key)?.has(tab.key) ?? false;
          consent.disabled = busy || !selections.get(group.key)?.has(tab.key);
          consent.addEventListener('change', () => {
            if (consent.checked) consents.get(group.key)?.add(tab.key);
            else consents.get(group.key)?.delete(tab.key);
            renderSelection();
          });
          consentLabel.append(consent, make('span', `Original container ${tab.sourceContainerId}: I acknowledge restoring this tab in the default browsing context.`));
          text.append(consentLabel);
        }
        const tabWarnings = diagnostics(tab.diagnostics, 'Tab warnings');
        if (tabWarnings) text.append(tabWarnings);
        item.append(checkbox, text);
        list.append(item);
      }
      if (!group.tabs.length) list.append(make('li', 'No recoverable tabs were found in this group.', 'muted'));
      card.append(list);
      if (visibleTabs.length > pageSize) {
        const pageSummary = make('p', `Showing ${Math.min(shown, visibleTabs.length)} of ${visibleTabs.length} ${term ? 'matching ' : ''}tabs. Selection controls apply to the whole group, including tabs not shown yet.`, 'muted compact');
        pageSummary.setAttribute('role', 'status');
        card.append(pageSummary);
        if (shown < visibleTabs.length) {
          const showMore = button(`show-more-${groupIndex}`, `Show ${Math.min(pageSize, visibleTabs.length - shown)} more tabs`, 'text-button');
          showMore.dataset.testid = 'show-more-tabs';
          showMore.disabled = busy;
          showMore.addEventListener('click', () => {
            shownCounts.set(group.key, shown + pageSize);
            renderGroups(`tab-row-${groupIndex}-${visibleTabs[shown]?.tabIndex ?? 0}`);
          });
          card.append(showMore);
        }
      }
      groupList.append(card);
    }
    if (matchingGroups.length > shownGroups) {
      const more = button('show-more-groups', `Show ${Math.min(groupPageSize, matchingGroups.length - shownGroups)} more groups`, 'text-button');
      more.dataset.testid = 'show-more-groups';
      more.disabled = busy;
      more.addEventListener('click', () => {
        const firstNew = matchingGroups[shownGroups];
        shownGroups += groupPageSize;
        renderGroups(firstNew ? `group-select-${firstNew.groupIndex}` : undefined);
      });
      groupList.append(more);
    }
    if (groups.length && matchingGroups.length === 0) groupList.append(make('p', 'No groups or tabs match this search. Your selections are unchanged.', 'empty-state'));
    restoreFocus(activeId, fallbackId);
  }

  function renderOperation(operation: RestoreSnapshot | undefined, fallbackId?: string): void {
    const activeId = document.activeElement instanceof HTMLElement ? document.activeElement.id : '';
    resultSection.hidden = operation === undefined;
    resultSection.replaceChildren();
    if (!operation) { lastOperationId = undefined; shownOutcomes = pageSize; outcomesOpen = undefined; return; }
    if (operation.operationId !== lastOperationId) { shownOutcomes = pageSize; outcomesOpen = undefined; }
    lastOperationId = operation.operationId;
    const labels: Readonly<Record<RestoreSnapshot['status'], string>> = {
      running: 'Recovery in progress', complete: 'Recovery complete', partial: 'Recovery partially completed',
      cancelled: 'Recovery cancelled', failed: 'Recovery failed', conflicted: 'Recovery stopped after browser changes',
    };
    const heading = make('h2', labels[operation.status]);
    heading.id = 'result-heading';
    heading.dataset.testid = 'operation-status';
    heading.dataset.status = operation.status;
    const created = operation.outcomes.filter(tab => tab.creation === 'created').length;
    const grouped = operation.outcomes.filter(tab => tab.presence === 'owned' && tab.grouping === 'grouped').length;
    const failed = operation.outcomes.filter(tab => tab.creation === 'failed').length;
    const progress = make('progress');
    progress.max = Math.max(1, operation.outcomes.length);
    progress.value = operation.outcomes.filter(tab => tab.creation !== 'pending').length;
    progress.setAttribute('aria-label', 'Tab creation accounted for');
    const summary = make('p', `${created} tab creations succeeded · ${grouped} tabs currently grouped · ${failed} creation failures`);
    summary.setAttribute('role', 'status');
    summary.setAttribute('aria-live', 'polite');
    resultSection.append(heading, progress, summary);
    if (operation.cancellation.requested) resultSection.append(make('p', 'Cancellation stops further work. Tabs already created are kept. Cancelled operations cannot be retried.', 'muted'));
    if (operation.status === 'complete') resultSection.append(make('p', 'Your group is in the new window. Its tabs load when you open them. You can close the blank tab there.'));
    if (operation.status === 'conflicted') resultSection.append(make('p', 'The recovery window or its tabs changed before recovery was finished, so it cannot continue. Check the tab outcomes below and your other windows: a change made during a grouping or styling step may still have taken effect, such as a tab pulled into the recovery window or a moved recovered group receiving tabs, name or color in another window. This page never moves, closes or replaces tabs to undo that.', 'callout'));
    const details = make('details', undefined, 'outcome-details');
    details.open = outcomesOpen ?? operation.status !== 'running';
    details.addEventListener('toggle', () => { outcomesOpen = details.open; });
    details.append(make('summary', `Individual tab outcomes (${operation.outcomes.length})`));
    const list = make('ul', undefined, 'outcome-list');
    for (const [index, outcome] of operation.outcomes.slice(0, shownOutcomes).entries()) {
      const tab = sourceTabs.get(outcome.key);
      const item = make('li');
      item.id = `outcome-${index}`;
      item.tabIndex = -1;
      item.dataset.testid = 'tab-outcome';
      item.dataset.tabKey = outcome.key;
      item.append(make('strong', tab?.title ? excerpt(tab.title, titleLimit) : tab?.url ? excerpt(tab.url, urlLimit) : 'Selected tab'),
        make('p', `Creation: ${outcome.diagnostics.some(item => item.code === 'tab-not-attempted') ? 'not attempted (recovery stopped)' : { pending: 'not attempted yet', created: 'created', failed: 'failed', cancelled: 'not attempted (cancelled)', uncertain: 'result unconfirmed' }[outcome.creation]} · Location: ${{ 'not-created': 'no created tab', owned: 'recovery window', moved: 'moved outside recovery', removed: 'removed', unknown: 'unconfirmed' }[outcome.presence]} · Grouping: ${{ pending: 'not grouped yet', grouped: 'grouped', failed: 'failed', uncertain: 'unconfirmed' }[outcome.grouping]}`, 'muted compact'));
      const warnings = diagnostics(outcome.diagnostics, 'Outcome details');
      if (warnings) item.append(warnings);
      list.append(item);
    }
    details.append(list);
    if (operation.outcomes.length > pageSize) {
      details.append(make('p', `Showing ${Math.min(shownOutcomes, operation.outcomes.length)} of ${operation.outcomes.length} outcomes.`, 'muted compact'));
      if (shownOutcomes < operation.outcomes.length) {
        const showMore = button('show-more-outcomes', `Show ${Math.min(pageSize, operation.outcomes.length - shownOutcomes)} more outcomes`, 'text-button');
        showMore.dataset.testid = 'show-more-outcomes';
        showMore.addEventListener('click', () => {
          const firstNew = shownOutcomes;
          shownOutcomes += pageSize;
          renderOperation(state.operation, `outcome-${firstNew}`);
        });
        details.append(showMore);
      }
    }
    resultSection.append(details);
    const metadata = make('p', `Group name: ${operation.metadata.title} · Color: ${operation.metadata.color} · Collapsed state: ${operation.metadata.collapsed}`, 'muted');
    resultSection.append(metadata);
    const warnings = diagnostics(operation.diagnostics, 'Recovery details');
    if (warnings) resultSection.append(warnings);
    const retryable = operation.status !== 'running' && operation.status !== 'complete' && operation.status !== 'conflicted' &&
      !operation.cancellation.requested && (operation.outcomes.some(tab => tab.retryableCreation) || operation.grouping === 'failed' ||
      Object.values(operation.metadata).some(value => value === 'failed'));
    retryButton.disabled = !state.restoreAllowed || state.phase !== 'preview' || !retryable;
    resultSection.append(retryButton);
    if (fallbackId) restoreFocus(activeId, fallbackId);
  }

  /** Moves focus only when the control the user was on has vanished or been disabled. */
  function focusLost(): boolean {
    const active = document.activeElement;
    return !(active instanceof HTMLElement) || active === document.body || !root.contains(active) ||
      (active as HTMLElement & { disabled?: boolean }).disabled === true || active.hidden !== false;
  }
  function manageFocus(failedImport: boolean): void {
    if (!focusLost() && document.activeElement !== fileInput) return;
    if (lastPhase === 'parsing' && state.phase === 'preview') {
      // Reading finished: the file input was disabled while it ran.
      if (failedImport) errorRegion.focus();
      else if (!previewSection.hidden) previewHeading.focus();
    } else if ((lastPhase === 'parsing' || lastPhase === 'clearing' || lastPhase === 'preview' || lastPhase === 'restoring') && state.phase === 'empty') {
      // Cancel or Clear removed the control that had focus.
      if (!fileInput.disabled) fileInput.focus();
    }
  }

  function render(next: RecoveryViewState): void {
    if (disposed) return;
    state = next;
    const busy = state.phase === 'parsing' || state.phase === 'restoring' || state.phase === 'clearing';
    const newImport = (state.phase === 'parsing' && lastPhase !== 'parsing') || state.fileName !== lastFileName;
    const newResult = state.parseResult !== undefined && state.parseResult !== lastResult;
    const cleared = (state.phase === 'empty' || state.phase === 'clearing') && !state.parseResult;
    if (state.parseResult !== lastResult || cleared) {
      sourceTabs.clear();
      if (!cleared) for (const group of state.parseResult?.groups ?? []) {
        for (const tab of group.tabs) sourceTabs.set(tab.key, tab);
      }
    }
    if (newImport || newResult || cleared) resetSelection();
    initializeSelection();
    fileInput.disabled = busy;
    if (cleared) fileInput.value = '';
    fileSummary.textContent = state.fileName ? `Loaded copy: ${excerpt(state.fileName, titleLimit)}` : 'No backup loaded.';
    clearButton.disabled = state.phase === 'clearing' || (!state.fileName && !state.parseResult && !state.operation && state.phase === 'empty');
    cancelButton.hidden = state.phase !== 'parsing' && state.phase !== 'restoring';
    cancelButton.disabled = state.phase === 'clearing';
    // A notice describes the phase it was raised in. The controller copies it
    // into later states, so drop it once the phase moves on.
    if (state.notice !== noticeText || noticePhase === undefined) { noticeText = state.notice; noticePhase = state.phase; }
    const notice = state.notice !== undefined && noticePhase === state.phase ? state.notice : undefined;
    // A thrown import (as opposed to a classified parse result) is an error.
    const failedImport = state.phase === 'preview' && !state.parseResult && state.fileName !== undefined && notice !== undefined;
    const statuses = { empty: 'Choose a local backup copy to begin.', parsing: 'Reading and checking your backup…', preview: 'Backup inspection finished.', restoring: 'Recovering selected tabs. Keep this page open.', clearing: 'Cancelling active work and clearing imported data…' };
    statusRegion.textContent = failedImport ? statuses.preview : notice ?? statuses[state.phase];
    const errorText = localError ?? (failedImport ? notice : undefined);
    errorRegion.hidden = errorText === undefined;
    errorRegion.textContent = errorText ?? '';
    previewSection.hidden = state.parseResult === undefined || state.phase === 'parsing' || state.phase === 'clearing';
    const hasGroups = (state.parseResult?.groups.length ?? 0) > 0;
    search.hidden = searchLabel.hidden = searchNote.hidden = excerptNote.hidden = !hasGroups;
    if (state.parseResult) {
      const result = state.parseResult;
      const totalTabs = result.groups.reduce((total, group) => total + group.tabs.length, 0);
      const resultLabels = { ok: 'Backup parsed.', partial: 'Some records need attention.', unsupported: 'This backup format or group layout is not supported.', invalid: 'This backup could not be read safely.', 'limit-exceeded': 'The backup exceeds the current processing limits.', cancelled: 'Backup inspection was cancelled.' };
      const failure = result.status !== 'ok' && result.status !== 'partial';
      previewSummary.textContent = failure ? resultLabels[result.status] : `${resultLabels[result.status]} ${result.groups.length} groups · ${totalTabs} tab occurrences.`;
      if (result !== lastResult) {
        parseDiagnostics.replaceChildren();
        noGroups.replaceChildren();
        // Warnings on a clean import stay folded; anything worse is shown open.
        const warnings = diagnostics(result.diagnostics, result.status === 'ok' ? 'Import warnings' : 'Import problems and warnings', result.status !== 'ok');
        if (warnings) parseDiagnostics.append(warnings);
        if (result.groups.length === 0) noGroups.append(noGroupsOutcome(make, result, state.fileName === undefined ? undefined : excerpt(state.fileName, titleLimit), backupDetails(result)));
      }
    } else { parseDiagnostics.replaceChildren(); noGroups.replaceChildren(); }
    if (state.parseResult !== lastResult || newImport || cleared || busy !== lastBusy) renderGroups();
    renderSelection();
    renderOperation(state.operation);
    manageFocus(failedImport);
    lastResult = state.parseResult;
    lastPhase = state.phase;
    lastFileName = state.fileName;
    lastBusy = busy;
  }

  function invoke(action: () => Promise<void>, message: string): void {
    localError = undefined;
    errorRegion.hidden = true;
    void action().catch(() => {
      if (disposed) return;
      localError = message;
      errorRegion.textContent = message;
      errorRegion.hidden = false;
    });
  }

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    // Release the input's FileList reference and permit selecting the same copy
    // again. The application owns the current read until it settles/cancels.
    fileInput.value = '';
    invoke(() => app.importFile(file), 'The backup could not be processed. Choose another copy or clear the loaded data.');
  });
  search.addEventListener('input', () => { query = search.value; shownCounts.clear(); shownGroups = groupPageSize; renderGroups(); });
  cancelButton.addEventListener('click', () => {
    try { app.cancel(); }
    catch { localError = 'Cancellation could not be requested. Keep this page open and review its status.'; render(state); }
  });
  clearButton.addEventListener('click', () => invoke(() => app.clear(), 'Loaded data could not be cleared yet. Wait for active work to stop and try again.'));
  restoreButton.addEventListener('click', () => {
    if (restoreButton.disabled) return;
    const group = selectedGroup();
    if (!group) return;
    invoke(() => app.restore({ groupKey: group.key,
      selectedTabKeys: group.tabs.filter(tab => selections.get(group.key)?.has(tab.key)).map(tab => tab.key),
      acknowledgedDefaultContainerKeys: group.tabs.filter(tab => selections.get(group.key)?.has(tab.key) && consents.get(group.key)?.has(tab.key)).map(tab => tab.key),
    }), 'Recovery could not start. Review the selected tabs and any container acknowledgements.');
  });
  retryButton.addEventListener('click', () => { if (!retryButton.disabled) invoke(() => app.retry(), 'Retry could not continue. Review the current browser state and recovery details.'); });
  const unsubscribe = app.subscribe(render);
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    selections.clear(); consents.clear(); shownCounts.clear();
    sourceTabs.clear(); diagnosticViews = new WeakMap();
    state = { phase: 'empty', restoreAllowed: false };
    lastResult = undefined;
    fileInput.value = '';
    groupList.replaceChildren(); resultSection.replaceChildren();
    root.replaceChildren();
  };
}
