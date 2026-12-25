import type { Diagnostic, GroupColor, GroupProvenance, RecoverableGroup, RecoverableTab } from '../types/recovery.js';
import type { DiagnosticFactory } from './failure.js';

export type RecordValue = Record<string, unknown>;
export const record = (value: unknown): value is RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const own = (object: RecordValue, key: string): unknown => Object.hasOwn(object, key) ? object[key] : undefined;
const colors = new Set<string>(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']);

export interface TabSource {
  readonly candidate: unknown;
  readonly sourcePath: string;
  readonly key: string;
  readonly ordinal: number;
  readonly wrapped: boolean;
}

export function normalizeTab(source: TabSource, diagnostic: DiagnosticFactory): RecoverableTab {
  const { candidate, sourcePath, key, ordinal, wrapped } = source;
  const statePath = wrapped ? `${sourcePath}.state` : sourcePath;
  const state = wrapped && record(candidate) ? own(candidate, 'state') : candidate;
  const diagnostics: Diagnostic[] = [];
  const base = { key, sourcePath, ordinal, diagnostics };
  if (!record(state)) {
    diagnostics.push(diagnostic('invalid-tab-state', statePath, wrapped ? 'The saved tab has no supported wrapped state.' : 'The window tab has no supported direct state.'));
    return { ...base, sourceContext: 'invalid', eligibility: 'invalid-context' };
  }
  const container = own(state, 'userContextId');
  const validContainer = typeof container === 'number' && Number.isSafeInteger(container) && container >= 0;
  const sourceContext: RecoverableTab['sourceContext'] = !Object.hasOwn(state, 'userContextId') || container === 0 ?
    'default' : validContainer ? 'container' : 'invalid';
  const containerMetadata = { sourceContext, ...(validContainer ? { sourceContainerId: container } : {}) };
  if (sourceContext === 'invalid') {
    diagnostics.push(diagnostic('invalid-container-id', `${statePath}.userContextId`, 'The source container identifier is invalid.'));
  }
  const eligibility = (otherwise: RecoverableTab['eligibility']): RecoverableTab['eligibility'] =>
    sourceContext === 'invalid' ? 'invalid-context' : otherwise;
  const entries = own(state, 'entries');
  if (!Array.isArray(entries)) {
    diagnostics.push(diagnostic('invalid-history', `${statePath}.entries`, 'The saved tab has no valid history array.'));
    return { ...base, ...containerMetadata, eligibility: eligibility('invalid-history') };
  }
  const index = own(state, 'index');
  // Firefox 147 SessionHistory.collectCommon writes an empty entries array with
  // no index for a blank tab. SessionWriter.write's final shutdown trim computes
  // `tab.index -= lower` on that absent index, which JSON-serializes as null.
  if (entries.length === 0 && (index === undefined || index === null)) {
    diagnostics.push(diagnostic('empty-history', `${statePath}.entries`, 'The tab has no history entries, as Firefox records for a blank tab.', 'warning'));
    return { ...base, ...containerMetadata, eligibility: eligibility('missing-url') };
  }
  // Absence, or the null that the final shutdown trim produces from absence,
  // selects the final entry (Firefox reads `(index || entries.length) - 1`).
  // Zero/floats/strings and out-of-range selections never select another URL.
  if (index === null) {
    diagnostics.push(diagnostic('null-history-index', `${statePath}.index`, 'The history index is null; the final entry is used, as Firefox does.', 'warning'));
  }
  const current = index === undefined || index === null ? entries.length : index;
  if (typeof current !== 'number' || !Number.isSafeInteger(current) || current < 1 || current > entries.length) {
    diagnostics.push(diagnostic('invalid-history-index', `${statePath}.index`, 'The current history entry cannot be resolved.'));
    return { ...base, ...containerMetadata, eligibility: eligibility('invalid-history') };
  }
  const entry = entries[current - 1] as unknown;
  const entryPath = `${statePath}.entries[${current - 1}]`;
  if (!record(entry)) {
    diagnostics.push(diagnostic('invalid-history-entry', entryPath, 'The selected history entry is malformed.'));
    return { ...base, ...containerMetadata, eligibility: eligibility('invalid-history') };
  }
  const title = own(entry, 'title');
  const titleMetadata = typeof title === 'string' ? { title } : {};
  if (title !== undefined && typeof title !== 'string') {
    diagnostics.push(diagnostic('invalid-tab-title', `${entryPath}.title`, 'The selected history title is invalid.', 'warning'));
  }
  const url = own(entry, 'url');
  if (typeof url !== 'string' || url.length === 0) {
    diagnostics.push(diagnostic('missing-url', `${entryPath}.url`, 'The current history entry has no usable URL.', 'warning'));
    return { ...base, ...containerMetadata, ...titleMetadata, eligibility: eligibility('missing-url') };
  }
  let eligible = false;
  try { const parsed = new URL(url); eligible = parsed.protocol === 'http:' || parsed.protocol === 'https:'; } catch { /* visible, never substituted */ }
  if (!eligible) diagnostics.push(diagnostic('unsupported-url', `${entryPath}.url`, 'The current URL is not an absolute HTTP or HTTPS URL.', 'warning'));
  return { ...base, ...containerMetadata, ...titleMetadata, url, eligibility: eligibility(eligible ? 'http-https' : 'unsupported-url') };
}

export function normalizeGroup(candidate: RecordValue, key: string, provenance: GroupProvenance,
  diagnostics: Diagnostic[], diagnostic: DiagnosticFactory): Omit<RecoverableGroup, 'tabs'> {
  const path = provenance.sourcePath;
  const id = own(candidate, 'id');
  const name = own(candidate, 'name');
  const sourceColor = own(candidate, 'color');
  const collapsed = own(candidate, 'collapsed');
  if (typeof id !== 'string') diagnostics.push(diagnostic('invalid-group-id', `${path}.id`, 'The source group identifier is missing or invalid.', 'warning'));
  if (typeof name !== 'string') diagnostics.push(diagnostic('invalid-group-title', `${path}.name`, 'The group title is missing or invalid.', 'warning'));
  let color: GroupColor | undefined;
  if (sourceColor !== undefined) {
    const normalized = sourceColor === 'gray' ? 'grey' : sourceColor;
    if (typeof normalized === 'string' && colors.has(normalized)) color = normalized as GroupColor;
    else diagnostics.push(diagnostic('unknown-group-color', `${path}.color`, 'The source group color is unsupported.', 'warning'));
  }
  if (collapsed !== undefined && typeof collapsed !== 'boolean') diagnostics.push(diagnostic('invalid-group-collapsed', `${path}.collapsed`, 'The collapsed metadata is invalid.', 'warning'));
  return { key, provenance,
    ...(typeof id === 'string' ? { sourceGroupId: id } : {}),
    title: typeof name === 'string' ? name : 'Recovered group',
    ...(typeof sourceColor === 'string' ? { sourceColor } : {}),
    ...(color === undefined ? {} : { color }),
    ...(typeof collapsed === 'boolean' ? { collapsed } : {}),
    diagnostics };
}
