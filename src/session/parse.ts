import type { Diagnostic, GroupColor, ParseLimits, ParseResult, RecoverableGroup, RecoverableTab } from '../types/recovery.js';
import { decodeMozLz4, hasMagic, isEncrypted, MOZ_LZ4_MAGIC } from './decode.js';
import { createDiagnosticFactory, failureResult, limit, ParseFailure, validateLimits } from './failure.js';
import type { DiagnosticFactory } from './failure.js';
import { scanJson } from './scan.js';

export const ADAPTER_VERSION = 'firefox-sessionrestore-v1-savedGroups/2';
type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const own = (object: RecordValue, key: string): unknown => Object.hasOwn(object, key) ? object[key] : undefined;
const colors = new Set<string>(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']);

function tab(candidate: unknown, sourcePath: string, ordinal: number, diagnostic: DiagnosticFactory): RecoverableTab {
  const diagnostics: Diagnostic[] = [];
  const base = { key: sourcePath, sourcePath, ordinal, diagnostics };
  if (!record(candidate) || !record(own(candidate, 'state'))) {
    diagnostics.push(diagnostic('invalid-tab-state', `${sourcePath}.state`, 'The saved tab has no supported wrapped state.'));
    return { ...base, sourceContext: 'invalid', eligibility: 'invalid-context' };
  }
  const state = own(candidate, 'state') as RecordValue;
  const container = own(state, 'userContextId');
  const validContainer = typeof container === 'number' && Number.isSafeInteger(container) && container >= 0;
  const sourceContext: RecoverableTab['sourceContext'] = !Object.hasOwn(state, 'userContextId') || container === 0 ?
    'default' : validContainer ? 'container' : 'invalid';
  const containerMetadata = { sourceContext, ...(validContainer ? { sourceContainerId: container } : {}) };
  if (sourceContext === 'invalid') {
    diagnostics.push(diagnostic('invalid-container-id', `${sourcePath}.state.userContextId`, 'The source container identifier is invalid.'));
  }
  const eligibility = (otherwise: RecoverableTab['eligibility']): RecoverableTab['eligibility'] =>
    sourceContext === 'invalid' ? 'invalid-context' : otherwise;
  const entries = own(state, 'entries');
  if (!Array.isArray(entries)) {
    diagnostics.push(diagnostic('invalid-history', `${sourcePath}.state.entries`, 'The saved tab has no valid history array.'));
    return { ...base, ...containerMetadata, eligibility: eligibility('invalid-history') };
  }
  const index = own(state, 'index');
  // Only absence permits the documented last-entry fallback. Zero/null/floats
  // and out-of-range explicit selections must never select another URL.
  const current = index === undefined ? entries.length : index;
  if (typeof current !== 'number' || !Number.isSafeInteger(current) || current < 1 || current > entries.length) {
    diagnostics.push(diagnostic('invalid-history-index', `${sourcePath}.state.index`, 'The current history entry cannot be resolved.'));
    return { ...base, ...containerMetadata, eligibility: eligibility('invalid-history') };
  }
  const entry = entries[current - 1] as unknown;
  const entryPath = `${sourcePath}.state.entries[${current - 1}]`;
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

function group(candidate: RecordValue, ordinal: number, checkpoint: () => void, diagnostic: DiagnosticFactory): RecoverableGroup {
  const path = `savedGroups[${ordinal}]`;
  const diagnostics: Diagnostic[] = [];
  const id = own(candidate, 'id');
  const name = own(candidate, 'name');
  const sourceColor = own(candidate, 'color');
  const collapsed = own(candidate, 'collapsed');
  const tabs = own(candidate, 'tabs');
  const normalizedTabs: RecoverableTab[] = [];
  if (typeof id !== 'string') diagnostics.push(diagnostic('invalid-group-id', `${path}.id`, 'The source group identifier is missing or invalid.', 'warning'));
  if (typeof name !== 'string') diagnostics.push(diagnostic('invalid-group-title', `${path}.name`, 'The group title is missing or invalid.', 'warning'));
  let color: GroupColor | undefined;
  if (sourceColor !== undefined) {
    const normalized = sourceColor === 'gray' ? 'grey' : sourceColor;
    if (typeof normalized === 'string' && colors.has(normalized)) color = normalized as GroupColor;
    else diagnostics.push(diagnostic('unknown-group-color', `${path}.color`, 'The source group color is unsupported.', 'warning'));
  }
  if (collapsed !== undefined && typeof collapsed !== 'boolean') diagnostics.push(diagnostic('invalid-group-collapsed', `${path}.collapsed`, 'The collapsed metadata is invalid.', 'warning'));
  if (Array.isArray(tabs)) {
    for (let i = 0; i < tabs.length; i++) { checkpoint(); normalizedTabs.push(tab(tabs[i], `${path}.tabs[${i}]`, i, diagnostic)); }
  } else diagnostics.push(diagnostic('invalid-group-tabs', `${path}.tabs`, 'The saved group has no supported tab array.'));
  return { key: path, provenance: { collection: 'savedGroups', sourcePath: path, windowLifecycle: 'unknown' },
    ...(typeof id === 'string' ? { sourceGroupId: id } : {}),
    title: typeof name === 'string' ? name : 'Recovered group',
    ...(typeof sourceColor === 'string' ? { sourceColor } : {}),
    ...(color === undefined ? {} : { color }),
    ...(typeof collapsed === 'boolean' ? { collapsed } : {}),
    tabs: normalizedTabs, diagnostics };
}

function extract(root: unknown, checkpoint: () => void, limits: ParseLimits): ParseResult {
  const diagnostic = createDiagnosticFactory(limits.maxDiagnostics);
  if (!record(root)) throw new ParseFailure('unsupported', 'unsupported-session-layout', '$', 'The JSON does not contain a supported Firefox session.');
  const version = own(root, 'version');
  if (!Array.isArray(version) || version.length !== 2 || version[0] !== 'sessionrestore' || version[1] !== 1) {
    throw new ParseFailure('unsupported', 'unsupported-session-version', 'version', 'The Firefox session version is not supported.');
  }
  const diagnostics: Diagnostic[] = [];
  const groups: RecoverableGroup[] = [];
  let deferred = false;
  let damaged = false;
  // Explicitly acknowledge deferred layouts. Collection location never implies
  // an open window, and unsupported groups are never reported as empty success.
  for (const collection of ['windows', '_closedWindows'] as const) {
    const windows = own(root, collection);
    if (windows === undefined && collection === '_closedWindows') continue;
    if (!Array.isArray(windows)) {
      damaged = true;
      diagnostics.push(diagnostic('invalid-window-collection', collection, 'The session window collection is missing or malformed.'));
      continue;
    }
    for (let i = 0; i < windows.length; i++) {
      checkpoint();
      const window: unknown = windows[i];
      if (!record(window)) {
        damaged = true;
        diagnostics.push(diagnostic('invalid-window', `${collection}[${i}]`, 'The serialized window is malformed.'));
        continue;
      }
      for (const field of ['groups', 'closedGroups'] as const) {
        const candidates = own(window, field);
        if (candidates === undefined || (Array.isArray(candidates) && candidates.length === 0)) continue;
        if (!Array.isArray(candidates)) {
          damaged = true;
          diagnostics.push(diagnostic('invalid-group-collection', `${collection}[${i}].${field}`, 'The window group collection is malformed.'));
          continue;
        }
        deferred = true;
        diagnostics.push(diagnostic('unsupported-group-layout', `${collection}[${i}].${field}`, 'Window-associated groups require a future collection adapter.', 'warning'));
      }
      // A groupId without definitions must not disappear as ordinary empty data.
      const tabs = own(window, 'tabs');
      if (Array.isArray(tabs) && tabs.some((value: unknown) => record(value) && own(value, 'groupId') !== undefined) &&
          (!Array.isArray(own(window, 'groups')) || (own(window, 'groups') as unknown[]).length === 0)) {
        deferred = true;
        diagnostics.push(diagnostic('unsupported-group-association', `${collection}[${i}].tabs`, 'Window tab group associations require a future collection adapter.', 'warning'));
      }
    }
  }
  const saved = own(root, 'savedGroups');
  if (saved !== undefined && !Array.isArray(saved)) {
    damaged = true;
    diagnostics.push(diagnostic('invalid-saved-groups', 'savedGroups', 'The saved group collection is malformed.'));
  } else if (Array.isArray(saved)) {
    for (let i = 0; i < saved.length; i++) {
      checkpoint();
      const candidate: unknown = saved[i];
      if (!record(candidate)) {
        damaged = true;
        diagnostics.push(diagnostic('invalid-group', `savedGroups[${i}]`, 'The serialized group cannot be extracted.'));
      } else {
        const normalized = group(candidate, i, checkpoint, diagnostic);
        if (normalized.diagnostics.length || normalized.tabs.some(value => value.diagnostics.some(d => d.severity === 'error' || d.code !== 'unsupported-url'))) damaged = true;
        groups.push(normalized);
      }
    }
  }
  // A sessionrestore-v1 envelope with valid windows and no group collections is
  // a supported empty session. Damaged whole inputs and deferred-only layouts
  // return no groups as required by the failure branch of contract v1.
  if (groups.length === 0 && deferred) return { status: 'unsupported', groups: [], diagnostics };
  if (groups.length === 0 && damaged) return { status: 'invalid', groups: [], diagnostics };
  return { status: damaged || deferred ? 'partial' : 'ok', groups, diagnostics };
}

/** Test/worker core. Production callers must use WorkerRecoveryParser: this
 * synchronous function cannot interrupt JSON.parse or a stalled event loop.
 */
export function parseSession(bytes: Uint8Array, limits: ParseLimits, signal?: AbortSignal): ParseResult {
  validateLimits(limits);
  const started = performance.now();
  const checkpoint = (): void => {
    if (signal?.aborted) throw new ParseFailure('cancelled', 'cancelled', '$', 'Backup processing was cancelled.');
    if (performance.now() - started >= limits.maxDurationMs) limit('max-duration');
  };
  let encoding: 'json' | 'moz-lz4' | undefined;
  try {
    checkpoint();
    if (bytes.byteLength > limits.maxInputBytes) limit('max-input-bytes');
    if (isEncrypted(bytes)) throw new ParseFailure('unsupported', 'encrypted-backup', '$', 'Encrypted Mozilla backups are not supported.');
    let decoded = bytes;
    if (hasMagic(bytes, MOZ_LZ4_MAGIC)) {
      encoding = 'moz-lz4';
      decoded = decodeMozLz4(bytes, limits.maxExpandedBytes, checkpoint);
    } else {
      // Recognizable damaged Mozilla headers are invalid, never encryption.
      if (bytes.length > 0 && bytes.length < MOZ_LZ4_MAGIC.length && bytes.every((value, i) => value === MOZ_LZ4_MAGIC[i])) {
        throw new ParseFailure('invalid', 'truncated-moz-lz4-header', '$', 'The Mozilla LZ4 signature is truncated.');
      }
      if (bytes[0] === 0x6d && bytes[1] === 0x6f && bytes[2] === 0x7a) throw new ParseFailure('invalid', 'invalid-mozilla-header', '$', 'The Mozilla backup signature is invalid.');
      encoding = 'json';
      if (bytes.byteLength > limits.maxExpandedBytes) limit('max-expanded-bytes');
    }
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(decoded); }
    catch (error) {
      if (error instanceof RangeError) limit('allocation-limit');
      throw new ParseFailure('invalid', 'invalid-utf8', '$', 'The backup is not valid UTF-8.');
    }
    checkpoint();
    // Unknown binary encodings are not guessed through an alternate decoder.
    const first = text.trimStart()[0];
    if (first !== '{' && first !== '[' && text.length > 0 && /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) {
      throw new ParseFailure('unsupported', 'unsupported-encoding', '$', 'The backup encoding is not supported.');
    }
    scanJson(text, limits, checkpoint);
    checkpoint();
    const root: unknown = JSON.parse(text);
    checkpoint();
    const result = extract(root, checkpoint, limits);
    checkpoint();
    return { ...result, encoding, adapterVersion: ADAPTER_VERSION };
  } catch (error) {
    if (error instanceof RangeError) return failureResult(new ParseFailure('limit-exceeded', 'allocation-limit', '$', 'The backup exceeds available allocation limits.'), encoding);
    return failureResult(error, encoding);
  }
}
