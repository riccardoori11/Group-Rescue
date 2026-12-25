import type {
  GroupMetadata, GroupRestorer, PlanValidationResult, RestoreOptions,
  RestorePlan, RestoreRequest, RestoreSnapshot, RestoreStage, RetryRequest,
} from '../types/recovery.js';
import type { FirefoxEvent, FirefoxRestoreApi, FirefoxTab } from './firefox-api.js';
import { diagnostic, freeze, validatePlan } from './plan.js';

type Mutable<T> = T extends object ? { -readonly [P in keyof T]: Mutable<T[P]> } : T;
type State = Mutable<RestoreSnapshot>;
type Field = keyof GroupMetadata;
const fields: readonly Field[] = ['title', 'color', 'collapsed'];
const validId = (id: unknown): id is number => Number.isSafeInteger(id) && (id as number) >= 0;

interface Operation {
  readonly plan: RestorePlan;
  readonly state: State;
  live: Map<number, FirefoxTab>;
  conflict: boolean;
  ambiguous: boolean;
  options: RestoreOptions;
  readonly removed: Set<number>;
  readonly detached: Set<number>;
  readonly removedWindows: Set<number>;
  readonly removedGroups: Set<number>;
  rejectedCreateEvents?: Set<number>;
  groupingMutation?: boolean;
}

/** In-memory authority owned by one durable extension page. The caller must keep
 * the page alive until settlement; no persistence or crash-resume is attempted.
 */
export class FirefoxGroupRestorer implements GroupRestorer {
  private readonly plans = new Map<string, RestorePlan>();
  private readonly operations = new Map<string, Operation>();
  private active: Operation | undefined;
  private running: Promise<RestoreSnapshot> | undefined;
  private clearing: Promise<void> | undefined;
  private clearRequested = false;
  private readonly unsubscribe: (() => void)[] = [];

  constructor(private readonly api: FirefoxRestoreApi) {}

  prepare(request: RestoreRequest): PlanValidationResult {
    this.assertAvailable();
    const result = validatePlan(request, crypto.randomUUID());
    if (result.status === 'valid') this.plans.set(result.plan.planId, result.plan);
    return result;
  }

  /** Architect-approved contract addition: no query, publication or revision bump. */
  getSnapshot(operationId: string): RestoreSnapshot | undefined {
    this.assertAvailable();
    const op = this.operations.get(operationId);
    return op ? freeze(structuredClone(op.state)) as RestoreSnapshot : undefined;
  }

  async restore(planId: string, options: RestoreOptions = {}): Promise<RestoreSnapshot> {
    this.assertIdle();
    const plan = this.plans.get(planId);
    if (!plan) return Promise.reject(new Error('Unknown or consumed restore plan.'));
    // Consumption and lock acquisition happen synchronously, before any await.
    this.plans.delete(planId);
    const state: State = {
      operationId: crypto.randomUUID(), planId, revision: 0,
      stage: 'preflight', status: 'running', grouping: 'pending',
      metadata: { title: 'pending', color: plan.metadata.color === undefined ? 'not-requested' : 'pending',
        collapsed: plan.metadata.collapsed === undefined ? 'not-requested' : 'pending' },
      cancellation: { requested: false },
      outcomes: plan.tabs.map(tab => ({ key: tab.key, creation: 'pending', presence: 'not-created',
        grouping: 'pending', retryableCreation: false, diagnostics: [] })),
      diagnostics: [],
    };
    const op: Operation = { plan, state, options, live: new Map(), conflict: false, ambiguous: false,
      removed: new Set(), detached: new Set(), removedWindows: new Set(), removedGroups: new Set() };
    this.operations.set(state.operationId, op);
    return this.start(op, false);
  }

  async retry(request: RetryRequest, options: RestoreOptions = {}): Promise<RestoreSnapshot> {
    this.assertIdle();
    const op = this.operations.get(request.operationId);
    if (!op || request.expectedRevision !== op.state.revision) {
      return Promise.reject(new Error('Unknown operation or stale retry revision.'));
    }
    if (op.state.status === 'complete' || op.state.cancellation.requested) {
      return Promise.reject(new Error('Complete or cancelled operations cannot be retried.'));
    }
    op.options = options;
    return this.start(op, true);
  }

  clear(): Promise<void> {
    if (this.clearing) return this.clearing;
    this.clearRequested = true;
    if (this.active) this.observeCancellation(this.active);
    // Schedule disposal after setting the gate, including synchronous observer reentry.
    this.clearing = Promise.resolve().then(async () => {
      await this.running;
      for (const dispose of this.unsubscribe.splice(0)) {
        try { dispose(); } catch { /* Disposal must still release all imported references. */ }
      }
      this.plans.clear();
      this.operations.clear();
      this.active = undefined;
      this.clearRequested = false;
      this.clearing = undefined;
    });
    return this.clearing;
  }

  private assertAvailable(): void {
    if (this.clearRequested) throw new Error('The recovery controller is clearing.');
  }

  private assertIdle(): void {
    this.assertAvailable();
    if (this.active || this.running) throw new Error('A recovery operation is already running.');
  }

  private start(op: Operation, retry: boolean): Promise<RestoreSnapshot> {
    this.active = op;
    // Defer entry so an observer calling clear() always sees the drain promise.
    const run = Promise.resolve().then(async () => {
      try {
        this.listen();
        op.state.status = 'running';
        this.publish(op);
        await this.execute(op, retry);
      } catch {
        // Unexpected adapter faults cannot grant permission for more mutations.
        op.ambiguous = true;
        this.note(op, 'controller-interrupted', 'Recovery stopped after an unexpected API or controller failure.');
      }
      if (op.state.destination) await this.reconcile(op);
      this.observeCancellation(op);
      for (const row of op.state.outcomes) {
        if (row.creation !== 'pending') continue;
        // Every issued create leaves 'pending' inside its try block, so a row still
        // pending here never had a creation request. Contract v3 reports it as
        // failed (not retryable); the diagnostic keeps the report truthful.
        row.creation = op.state.cancellation.requested ? 'cancelled' : 'failed';
        if (row.creation === 'failed') row.diagnostics.push(diagnostic('tab-not-attempted',
          'Not attempted: recovery stopped before this tab was created.'));
        // Never-attempted work is deliberately not automatically retryable.
      }
      this.settle(op);
      const result = this.publish(op);
      // Continue publishing ownership invalidations while retry authority exists.
      // Otherwise callers would have no way to learn the new expectedRevision.
      // Release the attempt's signal; clear() releases the observer and plan.
      op.options = op.options.onProgress ? { onProgress: op.options.onProgress } : {};
      // Queries may include other windows: never retain their object projections
      // between commands, and never expose them through a snapshot.
      op.live.clear();
      const known = new Set(op.state.outcomes.map(row => row.browserTabId));
      known.add(op.state.anchor?.id);
      for (const id of op.removed) if (!known.has(id)) op.removed.delete(id);
      for (const id of op.detached) if (!known.has(id)) op.detached.delete(id);
      for (const id of op.removedWindows) if (id !== op.state.destination?.id) op.removedWindows.delete(id);
      for (const id of op.removedGroups) if (id !== op.state.group?.id) op.removedGroups.delete(id);
      return result;
    });
    this.running = run;
    void run.finally(() => {
      this.active = undefined;
      this.running = undefined;
    });
    return run;
  }

  private publish(op: Operation): RestoreSnapshot {
    op.state.revision++;
    const snapshot = freeze(structuredClone(op.state)) as RestoreSnapshot;
    try { op.options.onProgress?.(snapshot); } catch { /* Observers never own bookkeeping. */ }
    return snapshot;
  }

  private note(op: Operation, code: string, message: string): void {
    if (!op.state.diagnostics.some(item => item.code === code)) {
      op.state.diagnostics.push(diagnostic(code, message));
    }
  }

  private conflict(op: Operation, code: string, message: string): void {
    op.conflict = true;
    this.note(op, code, message);
  }

  private observeCancellation(op: Operation): boolean {
    if ((this.clearRequested || op.options.signal?.aborted) && !op.state.cancellation.requested) {
      op.state.cancellation = { requested: true, observedAt: op.state.stage };
    }
    return op.state.cancellation.requested;
  }

  private allowed(op: Operation): boolean {
    return !this.observeCancellation(op) && !op.conflict && !op.ambiguous &&
      (!op.state.destination || op.state.destination.ownership === 'owned') &&
      (!op.state.anchor || op.state.anchor.ownership === 'owned') &&
      (!op.state.group || op.state.group.ownership === 'owned');
  }

  private async ready(op: Operation, stage: RestoreStage): Promise<boolean> {
    if (!this.allowed(op)) return false;
    await this.reconcile(op);
    op.state.stage = stage;
    this.publish(op);
    return this.allowed(op);
  }

  private async execute(op: Operation, retry: boolean): Promise<void> {
    if (retry) {
      // Even a previously conflicted operation is read-only reconciled, never reclaimed.
      await this.reconcile(op);
      if (!this.allowed(op) || !op.state.destination || !op.state.anchor) return;
    } else {
      if (!this.allowed(op)) return;
      op.state.stage = 'window';
      this.publish(op);
      if (!this.allowed(op)) return;
      try {
        const win = await this.api.windows.create({ url: 'about:blank', type: 'normal',
          incognito: false, focused: false });
        // Fulfilled effects are entered before observing cancellation.
        if (validId(win.id)) {
          op.state.destination = { id: win.id, ownership: op.removedWindows.has(win.id) ? 'lost' : 'owned' };
          const tab = win.tabs?.length === 1 ? win.tabs[0] : undefined;
          if (tab && validId(tab.id) && tab.windowId === win.id) {
            op.state.anchor = { id: tab.id, ownership: 'owned' };
          } else {
            op.ambiguous = true;
            this.note(op, 'unknown-anchor', 'The new window did not return one identifiable blank anchor.');
          }
        } else {
          op.ambiguous = true;
          this.note(op, 'unknown-destination', 'Window creation returned no usable destination identity.');
        }
      } catch {
        op.ambiguous = true;
        this.note(op, 'window-create-uncertain', 'Window creation failed without establishing whether a window was created.');
      }
      this.observeCancellation(op);
      this.publish(op);
      if (op.state.destination) await this.reconcile(op);
    }
    if (!this.allowed(op) || !op.state.destination || !op.state.anchor) return;
    for (let i = 0; i < op.plan.tabs.length; i++) {
      const row = op.state.outcomes[i]!;
      if (retry ? !row.retryableCreation : row.creation !== 'pending') continue;
      if (!await this.ready(op, 'creating')) return;
      const before = new Set(op.live.keys());
      const tab = op.plan.tabs[i]!;
      // Insert before the next surviving source occurrence. No tabs.move, sorting
      // or rebuilding successful tabs is necessary for failed-middle retry.
      const successor = op.state.outcomes.slice(i + 1).find(item =>
        item.presence === 'owned' && item.browserTabId !== undefined);
      const previous = op.state.outcomes.slice(0, i).reverse().find(item =>
        item.presence === 'owned' && item.browserTabId !== undefined);
      const index = successor?.browserTabId !== undefined
        ? op.live.get(successor.browserTabId)!.index
        : previous?.browserTabId !== undefined ? op.live.get(previous.browserTabId)!.index + 1
          : op.live.get(op.state.anchor.id)!.index + 1;
      row.retryableCreation = false;
      op.rejectedCreateEvents = new Set();
      let rejected = false;
      // Recheck after observer/reconciliation, immediately before issuing mutation.
      if (!this.allowed(op)) return;
      // Firefox can expand an existing collapsed group when inserting a tab.
      // This is an expected structural side effect, verified in Firefox 147;
      // reconcile it as metadata needing reapplication, not as a user edit.
      const reconcileCollapse = !!op.state.group && op.state.metadata.collapsed === 'applied';
      if (reconcileCollapse) op.state.metadata.collapsed = 'pending';
      try {
        const created = await this.api.tabs.create({ windowId: op.state.destination.id,
          index, url: tab.url, active: false, discarded: true,
          ...(tab.title === undefined ? {} : { title: tab.title }) });
        if (validId(created.id) && !before.has(created.id)) {
          row.creation = 'created';
          row.browserTabId = created.id;
          row.presence = created.windowId === op.state.destination.id ? 'owned' : 'moved';
          if (row.presence === 'moved') this.conflict(op, 'created-tab-moved', 'A created tab left the destination.');
        } else {
          row.creation = 'uncertain';
          row.presence = 'unknown';
          op.ambiguous = true;
        }
      } catch {
        rejected = true;
        row.creation = 'uncertain';
        row.presence = 'unknown';
        row.diagnostics.push(diagnostic('tab-create-rejected', 'Tab creation was rejected; its effects require reconciliation.'));
      }
      this.observeCancellation(op);
      this.publish(op);
      const reconciled = await this.reconcile(op, reconcileCollapse ? 'collapsed' : undefined);
      if (rejected) {
        const newIds = [...op.live.keys()].some(id => !before.has(id));
        if (reconciled && !newIds && op.rejectedCreateEvents.size === 0) {
          row.creation = 'failed';
          row.presence = 'not-created';
          row.retryableCreation = true;
        } else {
          op.ambiguous = true;
          this.note(op, 'tab-create-uncertain', 'A rejected creation has ambiguous effects; automatic recreation is blocked.');
        }
      }
      delete op.rejectedCreateEvents;
      this.publish(op);
      if (!this.allowed(op)) return;
    }
    if (!await this.ready(op, 'grouping')) return;
    const candidates = op.state.outcomes.filter(row => row.creation === 'created' && row.presence === 'owned');
    const ungrouped = candidates.filter(row => row.grouping !== 'grouped');
    if (ungrouped.length) {
      const tabIds = ungrouped.map(row => row.browserTabId!);
      let rejected = false;
      if (!this.allowed(op)) return;
      const reconcileCollapse = !!op.state.group && op.state.metadata.collapsed === 'applied';
      if (reconcileCollapse) op.state.metadata.collapsed = 'pending';
      op.groupingMutation = true;
      try {
        const id = await this.api.tabs.group(op.state.group
          ? { groupId: op.state.group.id, tabIds }
          : { createProperties: { windowId: op.state.destination.id }, tabIds });
        if (!validId(id) || (op.state.group && id !== op.state.group.id)) {
          op.ambiguous = true;
          op.state.grouping = 'uncertain';
        } else {
          op.state.group = { id, ownership: op.removedGroups.has(id) ? 'lost' : 'owned' };
          op.state.grouping = 'applied';
        }
      } catch {
        rejected = true;
        op.state.grouping = 'failed';
      }
      this.observeCancellation(op);
      this.publish(op);
      await this.reconcile(op, reconcileCollapse ? 'collapsed' : undefined);
      delete op.groupingMutation;
      if (rejected && !op.state.group && candidates.some(row =>
        row.browserTabId !== undefined && (op.live.get(row.browserTabId)?.groupId ?? -1) !== -1)) {
        op.ambiguous = true;
        op.state.grouping = 'uncertain';
        this.note(op, 'group-create-uncertain', 'Grouping was rejected after possible effects; no group is adopted automatically.');
      }
      for (const row of ungrouped) {
        if (row.grouping !== 'grouped') row.grouping = op.ambiguous ? 'uncertain' : 'failed';
      }
      this.publish(op);
    }
    if (!this.allowed(op) || !op.state.group || op.state.grouping !== 'applied') return;
    for (const field of fields) {
      if (op.state.metadata[field] === 'not-requested' || op.state.metadata[field] === 'applied') continue;
      if (!await this.ready(op, 'metadata')) return;
      let rejected = false;
      if (!this.allowed(op)) return;
      try {
        await this.api.tabGroups.update(op.state.group.id, { [field]: op.plan.metadata[field] });
        op.state.metadata[field] = 'pending'; // Reconcile the actual field value below.
      } catch {
        rejected = true;
        op.state.metadata[field] = 'failed';
      }
      this.observeCancellation(op);
      this.publish(op);
      const ok = await this.reconcile(op, field);
      if (!ok) op.state.metadata[field] = 'uncertain';
      if (rejected) this.note(op, 'metadata-rejected', 'A group metadata update was rejected; per-field state records its reconciled result.');
      this.publish(op);
      if (!this.allowed(op)) return;
    }
  }

  /** Read-only global identity reconciliation, with permanent event tombstones.
   * Queries cannot make the following mutation atomic: see README acceptance gate.
   */
  private async reconcile(op: Operation, attemptedField?: Field): Promise<boolean> {
    op.state.stage = 'reconciling';
    this.observeCancellation(op);
    const destination = op.state.destination;
    if (!destination) return false;
    try {
      const windows = await this.api.windows.getAll({ populate: false });
      this.observeCancellation(op);
      if (!windows.some(win => win.id === destination.id) || op.removedWindows.has(destination.id)) {
        destination.ownership = 'lost';
        if (op.state.anchor) op.state.anchor.ownership = 'lost';
        if (op.state.group) op.state.group.ownership = 'lost';
        this.conflict(op, 'destination-lost', 'The destination window was removed; recovery has stopped.');
      } else if (destination.ownership !== 'lost') destination.ownership = 'owned';
      const tabs = await this.api.tabs.query({});
      this.observeCancellation(op);
      if (tabs.some(tab => !validId(tab.id) || !validId(tab.windowId) ||
          !Number.isSafeInteger(tab.index) || typeof tab.active !== 'boolean' ||
          typeof tab.pinned !== 'boolean' || !Number.isInteger(tab.groupId)) ||
          new Set(tabs.map(tab => tab.id)).size !== tabs.length) throw new Error();
      // Drop all sensitive/unknown extension fields, even if a test harness or a
      // future caller has broader permissions than production.
      op.live = new Map(tabs.map(tab => [tab.id!, { id: tab.id!, windowId: tab.windowId,
        index: tab.index, active: tab.active, pinned: tab.pinned, groupId: tab.groupId }]));
      const anchor = op.state.anchor;
      if (anchor) {
        const tab = op.live.get(anchor.id);
        if (anchor.ownership === 'lost' || op.removed.has(anchor.id) || op.detached.has(anchor.id) ||
            !tab || tab.windowId !== destination.id || !tab.active || tab.pinned || tab.groupId !== -1) {
          anchor.ownership = 'lost';
          this.conflict(op, 'anchor-lost', 'The blank active ungrouped anchor was lost or changed; no replacement is created.');
        } else anchor.ownership = 'owned';
      }
      for (const row of op.state.outcomes) {
        if (row.browserTabId === undefined) continue;
        const tab = op.live.get(row.browserTabId);
        // Never clear loss merely because a user later moves a tab back.
        if (row.presence === 'moved' || row.presence === 'removed') continue;
        if (!tab || op.removed.has(row.browserTabId)) {
          row.presence = 'removed';
          row.retryableCreation = false;
          this.conflict(op, 'tab-removed', 'A created occurrence was removed; it will not be recreated.');
        } else if (tab.windowId !== destination.id || op.detached.has(row.browserTabId)) {
          row.presence = 'moved';
          row.retryableCreation = false;
          this.conflict(op, 'tab-moved', 'A created occurrence was moved; it will not be reclaimed.');
        } else {
          row.presence = 'owned';
          if (tab.pinned || tab.active) this.conflict(op, 'tab-changed', 'A recovered tab was activated or pinned during recovery.');
          if (op.state.group && tab.groupId === op.state.group.id) row.grouping = 'grouped';
          else if (row.grouping === 'grouped' || tab.groupId !== -1) {
            row.grouping = 'uncertain';
            this.conflict(op, 'tab-group-changed', 'A created occurrence changed group membership outside this operation.');
          }
        }
      }
      const owned = op.state.outcomes.filter(row => row.presence === 'owned' && row.browserTabId !== undefined);
      const indexes = owned.map(row => op.live.get(row.browserTabId!)!.index);
      if (indexes.some((index, i) => i > 0 && index <= indexes[i - 1]!)) {
        this.conflict(op, 'tab-order-changed', 'The selected occurrence order was changed outside this operation.');
      }
      const group = op.state.group;
      if (group) {
        if (op.removedGroups.has(group.id)) group.ownership = 'lost';
        const actual = await this.api.tabGroups.get(group.id);
        this.observeCancellation(op);
        if (actual.id !== group.id || actual.windowId !== destination.id || group.ownership === 'lost') {
          group.ownership = 'lost';
          this.conflict(op, 'group-lost', 'The native group was removed or moved outside the destination.');
        } else {
          group.ownership = 'owned';
          const ids = new Set(owned.map(row => row.browserTabId));
          if (tabs.some(tab => tab.groupId === group.id && !ids.has(tab.id))) {
            this.conflict(op, 'foreign-group-member', 'The native group contains a tab not owned by this operation.');
          }
          op.state.grouping = owned.length > 0 && owned.every(row => row.grouping === 'grouped') ? 'applied' : 'failed';
          for (const field of fields) {
            if (field === attemptedField) {
              op.state.metadata[field] = actual[field] === op.plan.metadata[field] ? 'applied' : 'failed';
            } else if (op.state.metadata[field] === 'applied' && actual[field] !== op.plan.metadata[field]) {
              op.state.metadata[field] = 'uncertain';
              this.conflict(op, 'metadata-changed', 'Previously applied metadata was changed outside this operation.');
            }
          }
        }
      }
      this.publish(op);
      return true;
    } catch {
      // A query rejection is not proof of deletion. Retain uncertain authority.
      if (destination.ownership !== 'lost') destination.ownership = 'uncertain';
      if (op.state.anchor && op.state.anchor.ownership !== 'lost') op.state.anchor.ownership = 'uncertain';
      if (op.state.group && op.state.group.ownership !== 'lost') op.state.group.ownership = 'uncertain';
      for (const row of op.state.outcomes) {
        if (row.presence === 'owned') row.presence = 'unknown';
      }
      this.note(op, 'reconciliation-failed', 'Browser state could not be reconciled; no uncertain object may be mutated.');
      this.publish(op);
      return false;
    }
  }

  private settle(op: Operation): void {
    const s = op.state;
    s.stage = 'settled';
    if (op.conflict) s.status = 'conflicted';
    else if (s.cancellation.requested) s.status = 'cancelled';
    else if (!op.ambiguous && s.destination?.ownership === 'owned' && s.anchor?.ownership === 'owned' &&
      s.group?.ownership === 'owned' && s.grouping === 'applied' &&
      fields.every(field => s.metadata[field] === 'applied' || s.metadata[field] === 'not-requested') &&
      s.outcomes.every(row => row.creation === 'created' && row.presence === 'owned' && row.grouping === 'grouped')) {
      s.status = 'complete';
    } else s.status = s.outcomes.some(row => row.creation === 'created') ? 'partial' : 'failed';
  }

  private listen(): void {
    if (this.unsubscribe.length) return;
    const on = <A extends unknown[]>(event: FirefoxEvent<A>, listener: (...args: A) => void): void => {
      event.addListener(listener);
      this.unsubscribe.push(() => event.removeListener(listener));
    };
    const each = (callback: (op: Operation) => boolean): void => {
      for (const op of this.operations.values()) {
        // Complete and cancelled operations can never be retried, so there is no
        // authority left to revoke. The user now owns that window: using it must
        // not rewrite a truthful final result as a conflict.
        if (op !== this.active && (op.state.status === 'complete' || op.state.status === 'cancelled')) continue;
        if (!callback(op)) continue;
        if (op.state.status !== 'running') this.settle(op);
        this.publish(op);
      }
    };
    const tabLoss = (id: number, removed: boolean): void => each(op => {
      const row = op.state.outcomes.find(item => item.browserTabId === id);
      const anchor = op.state.anchor?.id === id;
      if (op === this.active || row || anchor) (removed ? op.removed : op.detached).add(id);
      if (!row && !anchor) return false;
      if (row) { row.presence = removed ? 'removed' : 'moved'; row.retryableCreation = false; }
      if (anchor && op.state.anchor) op.state.anchor.ownership = 'lost';
      this.conflict(op, anchor ? 'anchor-lost' : removed ? 'tab-removed' : 'tab-moved',
        'A tracked browser object was removed or moved; it will not be reclaimed.');
      return true;
    });
    on(this.api.tabs.onCreated, tab => { if (validId(tab.id)) this.active?.rejectedCreateEvents?.add(tab.id); });
    on(this.api.tabs.onActivated, info => each(op => {
      if (!op.state.anchor || info.windowId !== op.state.destination?.id || info.tabId === op.state.anchor.id) return false;
      op.state.anchor.ownership = 'lost';
      this.conflict(op, 'anchor-lost', 'The blank anchor stopped being active; recovery has stopped.');
      return true;
    }));
    on(this.api.tabs.onRemoved, id => tabLoss(id, true));
    on(this.api.tabs.onDetached, id => tabLoss(id, false));
    on(this.api.tabs.onAttached, (id, info) => {
      if ([...this.operations.values()].some(op => op.state.destination &&
          info.newWindowId !== op.state.destination.id && (op.state.anchor?.id === id ||
          op.state.outcomes.some(row => row.browserTabId === id)))) tabLoss(id, false);
    });
    // Own grouping may emit moves; outside that interval a tracked same-window
    // move revokes ordering authority. In-flight event attribution is not atomic.
    on(this.api.tabs.onMoved, id => each(op => {
      if (op.groupingMutation || !op.state.outcomes.some(row => row.browserTabId === id)) return false;
      this.conflict(op, 'tab-order-changed', 'A created occurrence was moved outside this operation.');
      return true;
    }));
    on(this.api.tabs.onUpdated, (id, changes, tab) => each(op => {
      if (op.state.anchor?.id === id && (!tab.active || tab.pinned || tab.groupId !== -1 ||
          tab.windowId !== op.state.destination?.id ||
          // Best effort only: with just tabGroups permission Firefox likely omits
          // changeInfo.url, so anchor navigation is not reliably detected (README).
          ('url' in changes && changes.url !== 'about:blank'))) {
        op.state.anchor.ownership = 'lost';
        this.conflict(op, 'anchor-lost', 'The active blank anchor was changed; recovery has stopped.');
        return true;
      }
      const row = op.state.outcomes.find(item => item.browserTabId === id);
      if (row?.grouping === 'grouped' && !op.groupingMutation && tab.groupId !== op.state.group?.id) {
        row.grouping = 'uncertain';
        this.conflict(op, 'tab-group-changed', 'A created occurrence changed group membership outside this operation.');
        return true;
      }
      return false;
    }));
    on(this.api.windows.onRemoved, id => each(op => {
      if (op === this.active || op.state.destination?.id === id) op.removedWindows.add(id);
      if (op.state.destination?.id !== id) return false;
      op.state.destination.ownership = 'lost';
      this.conflict(op, 'destination-lost', 'The destination window was removed; recovery has stopped.');
      return true;
    }));
    on(this.api.tabGroups.onRemoved, group => each(op => {
      if (op === this.active || op.state.group?.id === group.id) op.removedGroups.add(group.id);
      if (op.state.group?.id !== group.id) return false;
      op.state.group.ownership = 'lost';
      this.conflict(op, 'group-lost', 'The native group was removed; it will not be recreated.');
      return true;
    }));
    const groupChange = (group: { id: number; windowId: number }): void => each(op => {
      if (op.state.group?.id !== group.id || group.windowId === op.state.destination?.id) return false;
      op.state.group.ownership = 'lost';
      this.conflict(op, 'group-lost', 'The native group was moved; it will not be reclaimed.');
      return true;
    });
    on(this.api.tabGroups.onMoved, groupChange);
    on(this.api.tabGroups.onUpdated, groupChange);
  }
}
