import type { Diagnostic, GroupCollection, GroupProvenance, ParseLimits, ParseResult, RecoverableGroup, RecoverableTab } from '../types/recovery.js';
import { createDiagnosticFactory, limit, ParseFailure } from './failure.js';
import { normalizeGroup, normalizeTab, own, record } from './normalize.js';
import type { RecordValue, TabSource } from './normalize.js';

type WindowCollection = 'windows' | '_closedWindows';
type Definition = { candidate: RecordValue; path: string };
type Note = { code: string; path: string; message: string; severity?: Diagnostic['severity'] };

/** Collection adapters share normalization, diagnostic capacity, and independent
 * emitted-record counters. Joins index each window once; IDs never cross windows.
 */
export function extractSession(root: unknown, checkpoint: () => void, limits: ParseLimits): ParseResult {
  if (!record(root)) throw new ParseFailure('unsupported', 'unsupported-session-layout', '$', 'The JSON does not contain a supported Firefox session.');
  const version = own(root, 'version');
  if (!Array.isArray(version) || version.length !== 2 || version[0] !== 'sessionrestore' || version[1] !== 1) {
    throw new ParseFailure('unsupported', 'unsupported-session-version', 'version', 'The Firefox session version is not supported.');
  }
  const diagnostic = createDiagnosticFactory(limits.maxDiagnostics);
  const diagnostics: Diagnostic[] = [];
  const groups: RecoverableGroup[] = [];
  let emittedGroups = 0;
  let emittedTabs = 0;
  let damaged = false;
  const report = (code: string, path: string, message: string): void => {
    damaged = true;
    diagnostics.push(diagnostic(code, path, message));
  };
  const emit = (candidate: RecordValue | undefined, key: string, provenance: GroupProvenance,
    sources: Iterable<TabSource>, notes: readonly Note[] = [], inferredId?: string): void => {
    checkpoint();
    if (emittedGroups >= limits.maxGroups) limit('max-emitted-groups');
    emittedGroups++;
    const groupDiagnostics: Diagnostic[] = [];
    const metadata = candidate === undefined ? {
      key, provenance, title: 'Recovered group', sourceGroupId: inferredId!, diagnostics: groupDiagnostics,
    } : normalizeGroup(candidate, key, provenance, groupDiagnostics, diagnostic);
    for (const note of notes) groupDiagnostics.push(diagnostic(note.code, note.path, note.message, note.severity ?? 'warning'));
    const tabs: RecoverableTab[] = [];
    for (const source of sources) {
      checkpoint();
      // This cap is separate from the scanner's once-per-serialized count.
      if (emittedTabs >= limits.maxTabs) limit('max-emitted-tabs');
      emittedTabs++;
      tabs.push(normalizeTab(source, diagnostic));
    }
    if (groupDiagnostics.length || tabs.some(tab => tab.diagnostics.some(item => item.code !== 'unsupported-url'))) damaged = true;
    groups.push({ ...metadata, tabs });
  };
  function* wrappedTabs(tabs: readonly unknown[], groupPath: string): Iterable<TabSource> {
    for (let i = 0; i < tabs.length; i++) {
      const path = `${groupPath}.tabs[${i}]`;
      yield { candidate: tabs[i], sourcePath: path, key: path, ordinal: i, wrapped: true };
    }
  }
  function* directTabs(tabs: readonly TabSource[], groupKey: string): Iterable<TabSource> {
    for (const tab of tabs) yield { ...tab, key: `${groupKey}::${tab.sourcePath}` };
  }
  const wrappedGroup = (candidate: RecordValue, key: string, provenance: GroupProvenance, notes: readonly Note[] = []): void => {
    const tabs = own(candidate, 'tabs');
    const issue: Note[] = Array.isArray(tabs) ? [] : [{ code: 'invalid-group-tabs', path: `${provenance.sourcePath}.tabs`, message: 'The saved group has no supported tab array.', severity: 'error' }];
    emit(candidate, key, provenance, wrappedTabs(Array.isArray(tabs) ? tabs : [], provenance.sourcePath), [...notes, ...issue]);
  };

  const saved = own(root, 'savedGroups');
  if (saved !== undefined && !Array.isArray(saved)) report('invalid-saved-groups', 'savedGroups', 'The saved group collection is malformed.');
  else if (Array.isArray(saved)) {
    for (let i = 0; i < saved.length; i++) {
      checkpoint();
      const path = `savedGroups[${i}]`;
      const candidate: unknown = saved[i];
      if (!record(candidate)) report('invalid-group', path, 'The serialized group cannot be extracted.');
      else wrappedGroup(candidate, path, { collection: 'savedGroups', sourcePath: path, windowLifecycle: 'unknown' });
    }
  }

  const windowGroups = (window: RecordValue, windowPath: string, collection: WindowCollection, windowOrdinal: number): void => {
    const associationCollection: GroupCollection = collection === 'windows' ? 'windows.groups' : '_closedWindows.groups';
    const serialized = own(window, 'groups');
    const definitions: Definition[] = [];
    const definitionsById = new Map<string, Definition[]>();
    if (serialized !== undefined && !Array.isArray(serialized)) report('invalid-group-collection', `${windowPath}.groups`, 'The window group collection is malformed.');
    else if (Array.isArray(serialized)) {
      for (let i = 0; i < serialized.length; i++) {
        checkpoint();
        const path = `${windowPath}.groups[${i}]`;
        const candidate: unknown = serialized[i];
        if (!record(candidate)) { report('invalid-group', path, 'The serialized group cannot be extracted.'); continue; }
        const definition = { candidate, path };
        definitions.push(definition);
        const id = own(candidate, 'id');
        if (typeof id === 'string' && id.length > 0) {
          const matches = definitionsById.get(id);
          if (matches) matches.push(definition);
          else definitionsById.set(id, [definition]);
        }
      }
    }
    const references = new Map<string, TabSource[]>();
    const windowTabs = own(window, 'tabs');
    if (windowTabs !== undefined && !Array.isArray(windowTabs)) report('invalid-window-tabs', `${windowPath}.tabs`, 'The window tab collection is malformed.');
    else if (Array.isArray(windowTabs)) {
      for (let i = 0; i < windowTabs.length; i++) {
        checkpoint();
        const candidate: unknown = windowTabs[i];
        const path = `${windowPath}.tabs[${i}]`;
        if (!record(candidate)) { report('invalid-window-tab', path, 'The serialized window tab is malformed.'); continue; }
        if (!Object.hasOwn(candidate, 'groupId')) continue;
        const id = own(candidate, 'groupId');
        if (typeof id !== 'string' || id.length === 0) { report('invalid-group-reference', `${path}.groupId`, 'The window tab group reference is invalid.'); continue; }
        const source: TabSource = { candidate, sourcePath: path, key: path, ordinal: i, wrapped: false };
        const matches = references.get(id);
        if (matches) matches.push(source);
        else references.set(id, [source]);
      }
    }

    const provenance = (path: string): GroupProvenance => ({ collection: associationCollection, sourcePath: path, windowLifecycle: 'unknown', windowOrdinal });
    for (const definition of definitions) {
      checkpoint();
      const { candidate, path } = definition;
      const id = own(candidate, 'id');
      const validId = typeof id === 'string' && id.length > 0;
      const direct = validId ? references.get(id) ?? [] : [];
      const ambiguous = validId && (definitionsById.get(id)?.length ?? 0) > 1;
      const embedded = own(candidate, 'tabs');
      const hasWrappedTabs = Array.isArray(embedded) && embedded.length > 0;
      const notes: Note[] = [];
      if (!validId) notes.push({ code: 'invalid-group-association-id', path: `${path}.id`, message: 'The window group has no valid association identifier.' });
      if (ambiguous) {
        report('ambiguous-group-id', `${path}.id`, 'Multiple definitions share this window group identifier.');
        // Conflicting direct metadata is consolidated into one inferred group.
        // Own wrapped tabs remain a separate, explicit serialized source.
        if (direct.length > 0 && !hasWrappedTabs) {
          if (embedded !== undefined && !Array.isArray(embedded)) report('invalid-group-tabs', `${path}.tabs`, 'The embedded group tab collection is malformed.');
          continue;
        }
        notes.push({ code: 'ambiguous-group-id', path: `${path}.id`, message: 'This definition shares an ambiguous window group identifier.' });
      }
      if (direct.length > 0 && hasWrappedTabs) {
        const alternate: Note = { code: 'alternate-group-tab-source', path: `${path}.tabs`, message: 'Direct and wrapped tabs are preserved as separate source candidates.' };
        if (!ambiguous) emit(candidate, path, provenance(path), directTabs(direct, path), [...notes, alternate]);
        wrappedGroup(candidate, `${path}::wrapped`, provenance(path), [...notes, alternate]);
      } else if (hasWrappedTabs || (Array.isArray(embedded) && direct.length === 0)) {
        wrappedGroup(candidate, path, provenance(path), notes);
      } else {
        if (embedded !== undefined && !Array.isArray(embedded)) notes.push({ code: 'invalid-group-tabs', path: `${path}.tabs`, message: 'The embedded group tab collection is malformed.', severity: 'error' });
        if (!Array.isArray(windowTabs)) notes.push({ code: 'invalid-window-tabs', path: `${windowPath}.tabs`, message: 'The group has no supported window tab array.', severity: 'error' });
        emit(candidate, path, provenance(path), directTabs(direct, path), notes);
      }
    }

    // Map insertion order follows the first associated source tab. Infer only
    // valid string references; never group arbitrary malformed identity values.
    for (const [id, sources] of references) {
      checkpoint();
      const matches = definitionsById.get(id) ?? [];
      if (matches.length === 1) continue;
      const key = `${sources[0]!.sourcePath}::inferred-group`;
      for (const source of sources) report(matches.length === 0 ? 'orphan-group-reference' : 'ambiguous-group-reference',
        `${source.sourcePath}.groupId`, matches.length === 0 ? 'The window tab has no matching group definition.' : 'The window tab matches conflicting group definitions.');
      emit(undefined, key, { ...provenance(`${windowPath}.tabs`), inferred: true }, directTabs(sources, key), [{
        code: 'inferred-group', path: `${windowPath}.tabs`, message: 'Group membership is recovered without reliable serialized group details.',
      }], id);
    }

    const closed = own(window, 'closedGroups');
    if (closed !== undefined && !Array.isArray(closed)) report('invalid-group-collection', `${windowPath}.closedGroups`, 'The window group collection is malformed.');
    else if (Array.isArray(closed)) {
      const closedCollection: GroupCollection = collection === 'windows' ? 'windows.closedGroups' : '_closedWindows.closedGroups';
      for (let i = 0; i < closed.length; i++) {
        checkpoint();
        const path = `${windowPath}.closedGroups[${i}]`;
        const candidate: unknown = closed[i];
        if (!record(candidate)) report('invalid-group', path, 'The serialized group cannot be extracted.');
        else wrappedGroup(candidate, path, { collection: closedCollection, sourcePath: path, windowLifecycle: 'unknown', windowOrdinal });
      }
    }
  };

  for (const collection of ['windows', '_closedWindows'] as const) {
    const windows = own(root, collection);
    if (windows === undefined && collection === '_closedWindows') continue;
    if (!Array.isArray(windows)) { report('invalid-window-collection', collection, 'The session window collection is missing or malformed.'); continue; }
    for (let i = 0; i < windows.length; i++) {
      checkpoint();
      const path = `${collection}[${i}]`;
      const window: unknown = windows[i];
      if (!record(window)) report('invalid-window', path, 'The serialized window is malformed.');
      else windowGroups(window, path, collection, i);
    }
  }
  if (groups.length === 0 && damaged) return { status: 'invalid', groups: [], diagnostics };
  return { status: damaged ? 'partial' : 'ok', groups, diagnostics };
}
