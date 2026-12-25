import type {
  Diagnostic, GroupColor, GroupMetadata, PlanValidationResult, PlannedTab,
  RestorePlan, RestoreRequest,
} from '../types/recovery.js';

export function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function diagnostic(code: string, message: string): Diagnostic {
  // Never reflect imported keys, paths, URLs, titles, or exception text here.
  return { code, severity: 'warning', sourcePath: 'restore', message };
}

const colors: ReadonlySet<string> = new Set([
  'grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange',
]);

export function validatePlan(request: RestoreRequest, planId: string): PlanValidationResult {
  const invalid = (code: string, message: string): PlanValidationResult => freeze({
    status: 'invalid', diagnostics: [{ ...diagnostic(code, message), severity: 'error' }],
  });
  // Runtime checks are intentional: TypeScript is not an input validation layer.
  if (!request || !request.group || typeof request.group.key !== 'string' ||
      !request.group.key || !Array.isArray(request.group.tabs) ||
      !Array.isArray(request.selectedTabKeys) ||
      !Array.isArray(request.acknowledgedDefaultContainerKeys)) {
    return invalid('invalid-request', 'The selection does not match the restore contract.');
  }
  const group = request.group;
  if (typeof group.title !== 'string' ||
      (group.color !== undefined && !colors.has(group.color)) ||
      (group.collapsed !== undefined && typeof group.collapsed !== 'boolean')) {
    return invalid('invalid-metadata', 'Group metadata is invalid.');
  }
  const keys = new Set<string>();
  const ordinals = new Set<number>();
  for (const tab of group.tabs) {
    if (!tab || typeof tab.key !== 'string' || !tab.key || keys.has(tab.key) ||
        !Number.isSafeInteger(tab.ordinal) || tab.ordinal < 0 || ordinals.has(tab.ordinal)) {
      return invalid('invalid-occurrences', 'Tab keys and source ordinals must be unique and valid.');
    }
    keys.add(tab.key);
    ordinals.add(tab.ordinal);
  }
  const selected = new Set<string>();
  for (const key of request.selectedTabKeys) {
    if (typeof key !== 'string' || !keys.has(key) || selected.has(key)) {
      return invalid('invalid-selection', 'Selection contains an unknown or repeated occurrence.');
    }
    selected.add(key);
  }
  if (selected.size === 0) return invalid('empty-selection', 'Select at least one eligible tab.');
  const consent = new Set<string>();
  for (const key of request.acknowledgedDefaultContainerKeys) {
    if (typeof key !== 'string' || !keys.has(key) || consent.has(key)) {
      return invalid('invalid-consent', 'Container consent contains an unknown or repeated occurrence.');
    }
    consent.add(key);
  }
  const tabs: PlannedTab[] = [];
  for (const tab of group.tabs) {
    if (!selected.has(tab.key)) continue;
    let url: URL;
    try {
      if (typeof tab.url !== 'string') throw new Error();
      url = new URL(tab.url);
    } catch {
      return invalid('invalid-url', 'A selected occurrence has no valid absolute HTTP or HTTPS URL.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return invalid('unsupported-url', 'Only HTTP and HTTPS occurrences can be restored.');
    }
    // Treat context as an independent authority boundary. In particular, a
    // malformed/omitted discriminant must never be repaired by URL eligibility,
    // an absent container ID, or a generic acknowledgement supplied by the UI.
    const context = tab.sourceContext;
    const container = tab.sourceContainerId;
    if (tab.eligibility === 'invalid-context' ||
        (context !== 'default' && context !== 'container') ||
        (context === 'default' && container !== undefined && container !== 0) ||
        (context === 'container' &&
          (typeof container !== 'number' || !Number.isSafeInteger(container) || container <= 0))) {
      return invalid('invalid-context', 'A selected occurrence has an invalid or inconsistent source context.');
    }
    const fallback = context === 'container';
    if (fallback && !consent.has(tab.key)) {
      return invalid('container-consent-required', 'A selected container tab requires default-context acknowledgement.');
    }
    tabs.push({ key: tab.key, ordinal: tab.ordinal, url: url.href,
      // Bounded: this untrusted text is handed to the browser's tab strip.
      ...(typeof tab.title === 'string' && tab.title ? { title: tab.title.slice(0, 1024) } : {}),
      context: fallback ? 'acknowledged-default-fallback' : 'default' });
  }
  tabs.sort((a, b) => a.ordinal - b.ordinal);
  const metadata: GroupMetadata = {
    title: group.title,
    ...(group.color === undefined ? {} : { color: group.color as GroupColor }),
    ...(group.collapsed === undefined ? {} : { collapsed: group.collapsed }),
  };
  const plan: RestorePlan = { planId, groupKey: group.key, metadata,
    tabs: tabs as [PlannedTab, ...PlannedTab[]] };
  return freeze({ status: 'valid', plan });
}
