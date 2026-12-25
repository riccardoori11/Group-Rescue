import { DEFAULT_PARSE_LIMITS } from '../types/limits.js';
import type { GroupRestorer, ParseLimits, ParseResult, RestoreSnapshot } from '../types/recovery.js';
import type { RecoveryApplication, RecoverySelection, RecoveryViewState } from '../types/application.js';

export interface FileParser {
  parseFile(file: Blob, limits: ParseLimits, signal?: AbortSignal): Promise<ParseResult>;
}
export interface ApplicationOptions {
  readonly parser: FileParser;
  readonly restorer: GroupRestorer;
  /** Product gate. Defaults closed; the shipped bootstrap supplies true. */
  readonly restoreAllowed?: boolean;
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

/** One page owns imported projections and operation authority. No persistence. */
export function createRecoveryApplication(options: ApplicationOptions): RecoveryApplication {
  const listeners = new Set<(state: RecoveryViewState) => void>();
  const restoreAllowed = options.restoreAllowed === true;
  let state: RecoveryViewState = freeze({ phase: 'empty', restoreAllowed });
  let generation = 0;
  let runGeneration = 0;
  let parsing: AbortController | undefined;
  let restoring: AbortController | undefined;
  let restoreWork: Promise<void> | undefined;
  let clearWork: Promise<void> | undefined;

  function publish(next: RecoveryViewState): void {
    state = freeze(next);
    for (const listener of [...listeners]) {
      try { listener(state); } catch { /* Views never own operation bookkeeping. */ }
    }
  }
  function notice(message: string): void { publish({ ...state, notice: message }); }

  function operation(snapshot: RestoreSnapshot, token: number, attempt: number): void {
    if (token !== generation || attempt !== runGeneration || state.phase === 'clearing') return;
    publish({ ...state, operation: snapshot });
  }

  function run(action: (signal: AbortSignal, onProgress: (snapshot: RestoreSnapshot) => void) => Promise<RestoreSnapshot>): Promise<void> {
    const token = generation;
    // Settled controllers retain observers for ownership changes. A new command
    // in the same import must revoke the previous command's view authority too.
    const attempt = ++runGeneration;
    const abort = new AbortController();
    restoring = abort;
    // Acquire the page-level gate before observers can reenter a command.
    const work = Promise.resolve().then(async () => {
      try {
        if (token !== generation) return;
        const result = await action(abort.signal, snapshot => operation(snapshot, token, attempt));
        if (token === generation && attempt === runGeneration) {
          // A settled command ends any command-scoped notice (e.g. "Cancellation requested").
          const { notice: _settled, ...rest } = state;
          publish({ ...rest, phase: 'preview', operation: result });
        }
      } catch {
        if (token === generation && attempt === runGeneration) publish({ ...state, phase: 'preview',
          notice: 'Recovery could not continue. Created browser tabs are retained; inspect the reported result before trying again.' });
      } finally {
        if (restoring === abort) restoring = undefined;
        if (restoreWork === work) restoreWork = undefined;
      }
    });
    restoreWork = work;
    publish({ ...state, phase: 'restoring' });
    return work;
  }

  const app: RecoveryApplication = {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      try { listener(state); } catch { /* Same observer boundary as publish. */ }
      return () => { listeners.delete(listener); };
    },
    async importFile(file) {
      if (state.phase === 'restoring' || state.phase === 'clearing' || restoreWork) {
        notice('Finish or clear the current recovery before importing another backup.');
        return;
      }
      const token = ++generation;
      parsing?.abort();
      const abort = new AbortController();
      parsing = abort;
      publish({ phase: 'parsing', restoreAllowed, fileName: file.name });
      try {
        // Drop prior plans, retry authority and retained progress listeners.
        await options.restorer.clear();
        if (token !== generation || abort.signal.aborted) return;
        const result = await options.parser.parseFile(file, DEFAULT_PARSE_LIMITS, abort.signal);
        if (token !== generation) return;
        publish({ phase: 'preview', restoreAllowed, fileName: file.name, parseResult: result });
      } catch {
        if (token === generation) publish({ phase: 'preview', restoreAllowed, fileName: file.name,
          notice: 'This backup could not be read. Try a copied, supported Firefox session backup.' });
      } finally {
        if (parsing === abort) parsing = undefined;
      }
    },
    async restore(selection: RecoverySelection) {
      if (!restoreAllowed) { notice('Restoration is disabled in this build.'); return; }
      if (state.phase !== 'preview' || restoreWork) return;
      const group = state.parseResult?.groups.find(candidate => candidate.key === selection.groupKey);
      if (!group) { notice('Select a group from the loaded backup.'); return; }
      let prepared;
      try {
        prepared = options.restorer.prepare({ group, selectedTabKeys: [...selection.selectedTabKeys],
          acknowledgedDefaultContainerKeys: [...selection.acknowledgedDefaultContainerKeys] });
      } catch { notice('The selection could not be prepared. Clear the backup and import it again.'); return; }
      if (prepared.status === 'invalid') { notice(prepared.diagnostics[0]?.message ?? 'The selected tabs cannot be restored.'); return; }
      const planId = prepared.plan.planId;
      return run((signal, onProgress) => options.restorer.restore(planId, { signal, onProgress }));
    },
    async retry() {
      if (!restoreAllowed) { notice('Restoration is disabled in this build.'); return; }
      if (state.phase !== 'preview' || restoreWork || !state.operation) return;
      let latest: RestoreSnapshot | undefined;
      try { latest = options.restorer.getSnapshot(state.operation.operationId); }
      catch { notice('The recovery status is unavailable. Clear the backup before starting again.'); return; }
      if (!latest || latest.status === 'complete' || latest.cancellation.requested) {
        notice('This recovery cannot be retried. Its existing browser tabs are retained.'); return;
      }
      const request = { operationId: latest.operationId, expectedRevision: latest.revision };
      return run((signal, onProgress) => options.restorer.retry(request, { signal, onProgress }));
    },
    cancel() {
      parsing?.abort();
      restoring?.abort();
      if (state.phase === 'parsing') {
        // Invalidate before late read/worker results can publish any imported data.
        generation++;
        parsing = undefined;
        publish({ phase: 'empty', restoreAllowed, notice: 'Import cancelled.' });
      } else if (state.phase === 'restoring') notice('Cancellation requested. An in-flight browser action may finish; created tabs will be retained.');
    },
    clear() {
      if (clearWork) return clearWork;
      generation++;
      parsing?.abort();
      restoring?.abort();
      parsing = undefined;
      const pending = Promise.resolve().then(async () => {
        try {
          await options.restorer.clear();
          await restoreWork;
          publish({ phase: 'empty', restoreAllowed });
        } catch {
          // Retain the command gate if authority disposal failed; do not pretend
          // a fresh import/retry is safe while old plans may remain reachable.
          publish({ phase: 'clearing', restoreAllowed,
            notice: 'Recovery could not be cleared. Close this extension page to release its data and retry authority. Created tabs will remain.' });
        } finally { if (clearWork === pending) clearWork = undefined; }
      });
      clearWork = pending;
      // Immediately drop UI/application references to normalized records.
      publish({ phase: 'clearing', restoreAllowed });
      return pending;
    },
  };
  return app;
}
