import type { Diagnostic, GroupCollection, GroupProvenance, ParseLimits, ParseResult, RecoverableGroup, RecoverableTab } from '../types/recovery.js';
import { createDiagnosticFactory, limit, ParseFailure } from './failure.js';
import { normalizeGroup, normalizeTab, own, record } from './normalize.js';
import type { RecordValue, TabSource } from './normalize.js';

type WindowCollection = 'windows' | '_closedWindows';
type Definition = { candidate: RecordValue; path: string };
type ClosedDefinition = Definition & { collection: GroupCollection };
/** damaging:false marks an informational note that does not make status partial. */
type Note = { code: string; path: string; message: string; severity?: Diagnostic['severity']; damaging?: false };
/** Tab diagnostics that describe ordinary Firefox output rather than damage. */
const NON_DAMAGING_TAB_CODES = new Set(['unsupported-url', 'empty-history', 'null-history-index']);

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
  const groupDamaged: boolean[] = [];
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
    let groupDamage = groupDiagnostics.length > 0;
    for (const note of notes) {
      groupDiagnostics.push(diagnostic(note.code, note.path, note.message, note.severity ?? 'warning'));
      if (note.damaging !== false) groupDamage = true;
    }
    const tabs: RecoverableTab[] = [];
    for (const source of sources) {
      checkpoint();
      // This cap is separate from the scanner's once-per-serialized count.
      if (emittedTabs >= limits.maxTabs) limit('max-emitted-tabs');
      emittedTabs++;
      tabs.push(normalizeTab(source, diagnostic));
    }
    groupDamaged.push(groupDamage || tabs.some(tab => tab.diagnostics.some(item => !NON_DAMAGING_TAB_CODES.has(item.code))));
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

  /** Firefox 147 SessionStore.maybeSaveClosedTab stores a tab closed on its own
   * (not by closing/saving its whole group) in window._closedTabs, with
   * closedInTabGroupId null but TabState.collect's state.groupId intact. When the
   * last tab of a group is closed this way, the group's metadata disappears and
   * these references are the only remaining record of membership.
   */
  const closedTabGroups = (window: RecordValue, windowPath: string, windowOrdinal: number,
    associationCollection: GroupCollection, definitionsById: ReadonlyMap<string, readonly Definition[]>,
    closedDefinitionsById: ReadonlyMap<string, readonly ClosedDefinition[]>): void => {
    const closedTabs = own(window, '_closedTabs');
    const arrayPath = `${windowPath}._closedTabs`;
    if (closedTabs === undefined) return;
    if (!Array.isArray(closedTabs)) { report('invalid-closed-tabs', arrayPath, 'The window closed-tab collection is malformed.'); return; }
    const references = new Map<string, TabSource[]>();
    for (let i = 0; i < closedTabs.length; i++) {
      checkpoint();
      const path = `${arrayPath}[${i}]`;
      const candidate: unknown = closedTabs[i];
      if (!record(candidate)) { report('invalid-closed-tab', path, 'The serialized closed tab is malformed.'); continue; }
      const state = own(candidate, 'state');
      if (!record(state)) { report('invalid-closed-tab', `${path}.state`, 'The closed tab state is malformed, so group membership cannot be determined.'); continue; }
      let id: string | undefined;
      if (Object.hasOwn(state, 'groupId')) {
        const groupId = own(state, 'groupId');
        if (typeof groupId === 'string' && groupId.length > 0) id = groupId;
        else report('invalid-group-reference', `${path}.state.groupId`, 'The closed tab group reference is invalid.');
      }
      // Firefox writes null here for _closedTabs; a string is unexpected but is
      // never silently ignored or allowed to override the tab's own groupId.
      const closedIn = own(candidate, 'closedInTabGroupId');
      if (closedIn !== undefined && closedIn !== null) {
        if (typeof closedIn !== 'string' || closedIn.length === 0) {
          report('invalid-group-reference', `${path}.closedInTabGroupId`, 'The closed tab group reference is invalid.');
        } else if (id === undefined) {
          report('unexpected-closed-tab-group-reference', `${path}.closedInTabGroupId`, 'The closed tab has a closed-group reference without a tab group reference.');
          id = closedIn;
        } else if (closedIn !== id) {
          report('conflicting-group-reference', `${path}.closedInTabGroupId`, 'The closed tab group references disagree; the tab group reference is used.');
        }
      }
      if (id === undefined) continue; // Ungrouped closed tabs stay outside recovery groups.
      const source: TabSource = { candidate, sourcePath: path, key: path, ordinal: i, wrapped: true };
      const matches = references.get(id);
      if (matches) matches.push(source);
      else references.set(id, [source]);
    }
    const closedNote: Note = { code: 'closed-tabs-from-group', path: arrayPath, damaging: false,
      message: 'These tabs were closed individually from a group and are recovered from the window\'s recently closed tabs.' };
    for (const [id, sources] of references) {
      checkpoint();
      // Metadata is borrowed only from an unambiguous definition in the same window.
      const definitions: ClosedDefinition[] = [
        ...(definitionsById.get(id) ?? []).map(item => ({ ...item, collection: associationCollection })),
        ...(closedDefinitionsById.get(id) ?? []),
      ];
      if (definitions.length === 1) {
        const { candidate, path, collection } = definitions[0]!;
        const key = `${path}::closed-tabs`;
        emit(candidate, key, { collection, sourcePath: path, windowLifecycle: 'unknown', windowOrdinal },
          directTabs(sources, key), [closedNote]);
        continue;
      }
      const key = `${sources[0]!.sourcePath}::inferred-group`;
      const notes: Note[] = [closedNote, { code: 'inferred-group', path: arrayPath,
        message: 'Group membership is recovered without reliable serialized group details.' }];
      if (definitions.length > 1) {
        for (const source of sources) report('ambiguous-group-reference', `${source.sourcePath}.state.groupId`, 'The closed tab matches conflicting group definitions.');
      }
      emit(undefined, key, { collection: associationCollection, sourcePath: arrayPath, windowLifecycle: 'unknown', windowOrdinal, inferred: true },
        directTabs(sources, key), notes, id);
    }
  };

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

    const closedDefinitionsById = new Map<string, ClosedDefinition[]>();
    const closed = own(window, 'closedGroups');
    if (closed !== undefined && !Array.isArray(closed)) report('invalid-group-collection', `${windowPath}.closedGroups`, 'The window group collection is malformed.');
    else if (Array.isArray(closed)) {
      const closedCollection: GroupCollection = collection === 'windows' ? 'windows.closedGroups' : '_closedWindows.closedGroups';
      for (let i = 0; i < closed.length; i++) {
        checkpoint();
        const path = `${windowPath}.closedGroups[${i}]`;
        const candidate: unknown = closed[i];
        if (!record(candidate)) { report('invalid-group', path, 'The serialized group cannot be extracted.'); continue; }
        wrappedGroup(candidate, path, { collection: closedCollection, sourcePath: path, windowLifecycle: 'unknown', windowOrdinal });
        const id = own(candidate, 'id');
        if (typeof id === 'string' && id.length > 0) {
          const definition = { candidate, path, collection: closedCollection };
          const matches = closedDefinitionsById.get(id);
          if (matches) matches.push(definition);
          else closedDefinitionsById.set(id, [definition]);
        }
      }
    }
    closedTabGroups(window, windowPath, windowOrdinal, associationCollection, definitionsById, closedDefinitionsById);
  };

  /** One Firefox session object: the root, or the deferred previous session that
   * SessionStore.getCurrentState writes as lastSessionState. */
  const session = (state: RecordValue, prefix: string): void => {
    const saved = own(state, 'savedGroups');
    if (saved !== undefined && !Array.isArray(saved)) report('invalid-saved-groups', `${prefix}savedGroups`, 'The saved group collection is malformed.');
    else if (Array.isArray(saved)) {
      for (let i = 0; i < saved.length; i++) {
        checkpoint();
        const path = `${prefix}savedGroups[${i}]`;
        const candidate: unknown = saved[i];
        if (!record(candidate)) report('invalid-group', path, 'The serialized group cannot be extracted.');
        else wrappedGroup(candidate, path, { collection: 'savedGroups', sourcePath: path, windowLifecycle: 'unknown' });
      }
    }
    for (const collection of ['windows', '_closedWindows'] as const) {
      const windows = own(state, collection);
      const collectionPath = `${prefix}${collection}`;
      if (windows === undefined && collection === '_closedWindows') continue;
      if (!Array.isArray(windows)) { report('invalid-window-collection', collectionPath, 'The session window collection is missing or malformed.'); continue; }
      for (let i = 0; i < windows.length; i++) {
        checkpoint();
        const path = `${collectionPath}[${i}]`;
        const window: unknown = windows[i];
        if (!record(window)) report('invalid-window', path, 'The serialized window is malformed.');
        else windowGroups(window, path, collection, i);
      }
    }
  };

  session(root, '');
  // Written when the previous session was not restored automatically. Its
  // _closedWindows (and their closedGroups) exist nowhere else in the file.
  const last = own(root, 'lastSessionState');
  if (last !== undefined) {
    const lastVersion = record(last) ? own(last, 'version') : undefined;
    if (!record(last)) report('invalid-last-session', 'lastSessionState', 'The previous-session record is malformed.');
    else if (lastVersion !== undefined && !(Array.isArray(lastVersion) && lastVersion.length === 2 && lastVersion[0] === 'sessionrestore' && lastVersion[1] === 1)) {
      report('unsupported-last-session-version', 'lastSessionState.version', 'The previous-session record has an unsupported version and was not extracted.');
    } else {
      if (Object.hasOwn(last, 'lastSessionState')) report('unsupported-nested-session', 'lastSessionState.lastSessionState', 'A nested previous-session record is not supported and was not extracted.');
      session(last, 'lastSessionState.');
    }
  }
  const kept = collapseSharedRecords(groups, diagnostic, checkpoint);
  const status = damaged || kept.some(index => groupDamaged[index]);
  const output = kept.map(index => groups[index]!);
  if (output.length === 0 && status) return { status: 'invalid', groups: [], diagnostics };
  return { status: status ? 'partial' : 'ok', groups: output, diagnostics };
}

/** Firefox 147 SessionStore._saveOpenTabGroupsOnClose converts a closing
 * window's group records in place (TabGroupState.savedInClosedWindow) and
 * _recordSavedTabGroupState pushes the SAME object into _savedGroups. JSON
 * serialization writes that shared object twice (savedGroups[g] and
 * windows|_closedWindows[w].groups[g] with wrapped tabs), and the closed window
 * still holds the direct tabs with groupId. One native group thus yields three
 * candidates. Collapse only candidates with the same native group ID, the same
 * normalized metadata and an identical ordered tab list; any difference keeps
 * every candidate. Inferred and closed-tab candidates are never collapsed.
 */
function collapseSharedRecords(groups: readonly RecoverableGroup[],
  diagnostic: ReturnType<typeof createDiagnosticFactory>, checkpoint: () => void): number[] {
  const rank = (group: RecoverableGroup): number => {
    const collection = group.provenance.collection;
    if (collection === 'savedGroups') return 0; // The record Firefox reopens (openSavedTabGroup).
    if (collection === 'windows.closedGroups' || collection === '_closedWindows.closedGroups') return 1;
    return group.key.endsWith('::wrapped') ? 2 : 3;
  };
  const clusters = new Map<string, number[]>();
  const order: number[][] = [];
  for (let i = 0; i < groups.length; i++) {
    checkpoint();
    const group = groups[i]!;
    if (group.provenance.inferred || group.sourceGroupId === undefined || group.key.endsWith('::closed-tabs') || group.tabs.length === 0) {
      order.push([i]);
      continue;
    }
    const signature = JSON.stringify([group.sourceGroupId, group.title, group.sourceColor ?? null, group.collapsed ?? null,
      group.tabs.map(tab => [tab.url ?? null, tab.title ?? null, tab.sourceContext, tab.sourceContainerId ?? null, tab.eligibility])]);
    const cluster = clusters.get(signature);
    if (cluster) cluster.push(i);
    else { const created = [i]; clusters.set(signature, created); order.push(created); }
  }
  const kept: number[] = [];
  const merge = (set: readonly number[]): void => {
    let best = set[0]!;
    for (const index of set) if (rank(groups[index]!) < rank(groups[best]!)) best = index;
    const target = groups[best]!.diagnostics as Diagnostic[];
    for (const index of set) {
      if (index === best) continue;
      target.push(diagnostic('merged-duplicate-group-source', groups[index]!.key,
        'An identical copy of this group (same group, metadata and tabs) at this source was merged into this candidate.', 'warning'));
    }
    // Notes on the merged copies (e.g. direct/wrapped alternates) no longer
    // apply; the kept candidate's own damage stands.
    kept.push(best);
  };
  for (const cluster of order) {
    if (cluster.length === 1) { kept.push(cluster[0]!); continue; }
    // A unit is one serialized record: its direct and ::wrapped candidates.
    const units = new Map<string, number[]>();
    for (const index of cluster) {
      const path = groups[index]!.provenance.sourcePath;
      const unit = units.get(path);
      if (unit) unit.push(index); else units.set(path, [index]);
    }
    // Only the evidenced shared-object pair is joined: exactly one savedGroups
    // record and one window `groups` record of the same session object. Other
    // equal occurrences (two savedGroups entries, closedGroups, other windows,
    // lastSessionState copies) stay separate candidates.
    const session = (path: string): string => path.startsWith('lastSessionState.') ? 'last' : 'root';
    const all = [...units.values()];
    const saved = all.filter(unit => groups[unit[0]!]!.provenance.collection === 'savedGroups');
    const windowed = all.filter(unit => groups[unit[0]!]!.provenance.collection.endsWith('.groups'));
    let paired: number[] | undefined;
    if (saved.length === 1 && windowed.length === 1 &&
      session(groups[saved[0]![0]!]!.provenance.sourcePath) === session(groups[windowed[0]![0]!]!.provenance.sourcePath)) {
      paired = [...saved[0]!, ...windowed[0]!];
      merge(paired);
    }
    for (const unit of all) {
      if (paired !== undefined && (unit === saved[0] || unit === windowed[0])) continue;
      merge(unit);
    }
  }
  return kept.sort((a, b) => a - b);
}
