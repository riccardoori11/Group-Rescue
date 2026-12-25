/** Contract v3. Raw Firefox state never crosses into restoration. */
export const RECOVERY_CONTRACT_VERSION = 3 as const;

export type GroupColor =
  | 'grey' | 'blue' | 'red' | 'yellow' | 'green'
  | 'pink' | 'purple' | 'cyan' | 'orange';

export interface Diagnostic {
  readonly code: string;
  readonly severity: 'warning' | 'error';
  /** Structural path only; never put private URLs or raw state in diagnostics. */
  readonly sourcePath: string;
  /** Safe application-authored text, not raw browser errors or imported content. */
  readonly message: string;
}

export type GroupCollection =
  | 'savedGroups' | 'windows.groups' | '_closedWindows.groups'
  | 'windows.closedGroups' | '_closedWindows.closedGroups';

export interface GroupProvenance {
  readonly collection: GroupCollection;
  readonly sourcePath: string;
  /** Collection location alone does not prove whether a window was open. */
  readonly windowLifecycle: 'unknown' | 'open' | 'closed';
  readonly windowOrdinal?: number; // zero-based
  /** Tabs retain a known group reference but its serialized definition is
   * missing/ambiguous. sourcePath is a real source array, never an invented node.
   */
  readonly inferred?: true;
}

export interface RecoverableTab {
  /** Unique among tabs in this import; never a URL or a live browser ID. */
  readonly key: string;
  readonly sourcePath: string;
  readonly ordinal: number; // zero-based source order
  readonly title?: string;
  readonly url?: string;
  readonly eligibility: 'http-https' | 'unsupported-url' | 'missing-url' | 'invalid-history' | 'invalid-context';
  /** Required even for malformed tabs. Invalid/unknown context must not become
   * default through omission. The planner independently checks this discriminant
   * and its consistency with sourceContainerId, regardless of URL eligibility.
   */
  readonly sourceContext: 'default' | 'container' | 'invalid';
  /** Nonzero IDs require explicit consent to restore in the default context. */
  readonly sourceContainerId?: number;
  readonly diagnostics: readonly Diagnostic[];
}

export interface RecoverableGroup {
  readonly key: string;
  readonly provenance: GroupProvenance;
  readonly sourceGroupId?: string;
  readonly title: string;
  readonly color?: GroupColor;
  readonly sourceColor?: string;
  readonly collapsed?: boolean;
  /** Preserve duplicate occurrences and separate cross-collection candidates. */
  readonly tabs: readonly RecoverableTab[];
  readonly diagnostics: readonly Diagnostic[];
}

/** Positive finite safe integers, validated before work begins. */
export interface ParseLimits {
  readonly maxInputBytes: number;
  /** Applies to plain JSON too; checked before allocating declared output size. */
  readonly maxExpandedBytes: number;
  /** Count serialized candidates once globally before eligibility filtering.
   * Include invalid/unsupported occurrences; do not recount tabs per adapter.
   * maxGroups/maxTabs ALSO cap emitted normalized records using independent
   * counters, including inferred groups, checked before normalization/allocation.
   */
  readonly maxGroups: number;
  readonly maxTabs: number;
  readonly maxHistoryEntries: number;
  /** All JSON values, including root/containers/primitives in unknown fields. */
  readonly maxJsonValues: number;
  /** All object member occurrences globally, including unknown/duplicate keys. */
  readonly maxJsonMembers: number;
  /** Serialized windows/_closedWindows candidates, including malformed values. */
  readonly maxWindows: number;
  /** Total diagnostics across result, groups and tabs; never silently truncate. */
  readonly maxDiagnostics: number;
  /** Object/array nesting only, with root depth 1. */
  readonly maxNestingDepth: number;
  /** Wall-clock budget from invocation, enforced by the worker supervisor. */
  readonly maxDurationMs: number;
}

export type ParseFailureStatus = 'unsupported' | 'invalid' | 'limit-exceeded' | 'cancelled';
/** ok: complete supported traversal (ineligible visible tabs are allowed).
 * partial: recoverable records coexist with damaged/unsupported siblings.
 * Unknown whole layouts are unsupported, never an ordinary empty success.
 * Deadline expiry is limit-exceeded; caller abort is cancelled.
 */
export type ParseResult = {
  readonly encoding?: 'json' | 'moz-lz4';
  readonly adapterVersion?: string;
  readonly diagnostics: readonly Diagnostic[];
} & (
  | { readonly status: 'ok' | 'partial'; readonly groups: readonly RecoverableGroup[] }
  | { readonly status: ParseFailureStatus; readonly groups: readonly [] }
);

export interface RecoveryParser {
  /** Bad limits reject; untrusted input and cancellation produce classified results. */
  parse(bytes: Uint8Array, limits: ParseLimits, signal?: AbortSignal): Promise<ParseResult>;
}

export interface RestoreRequest {
  readonly group: RecoverableGroup;
  readonly selectedTabKeys: readonly string[];
  readonly acknowledgedDefaultContainerKeys: readonly string[];
}

export interface PlannedTab {
  readonly key: string;
  readonly ordinal: number;
  readonly url: string;
  /** Saved label shown while the restored tab is still unloaded. */
  readonly title?: string;
  readonly context: 'default' | 'acknowledged-default-fallback';
}

export interface GroupMetadata {
  readonly title: string;
  readonly color?: GroupColor;
  readonly collapsed?: boolean;
}

/** Readonly is a compile-time guard, not runtime validation or deep freezing. */
export interface RestorePlan {
  readonly planId: string;
  readonly groupKey: string;
  readonly metadata: GroupMetadata;
  /** Nonempty, original relative order; repeated URLs retain distinct keys. */
  readonly tabs: readonly [PlannedTab, ...PlannedTab[]];
}

export type PlanValidationResult =
  | { readonly status: 'valid'; readonly plan: RestorePlan }
  | { readonly status: 'invalid'; readonly diagnostics: readonly Diagnostic[] };

export type RestoreStage =
  | 'preflight' | 'window' | 'creating' | 'grouping'
  | 'metadata' | 'reconciling' | 'settled';
export type Ownership = 'owned' | 'lost' | 'uncertain';
export interface OwnedBrowserObject {
  readonly id: number;
  readonly ownership: Ownership;
}

export interface TabOutcome {
  readonly key: string;
  readonly creation: 'pending' | 'created' | 'failed' | 'cancelled' | 'uncertain';
  readonly browserTabId?: number;
  readonly presence: 'not-created' | 'owned' | 'moved' | 'removed' | 'unknown';
  readonly grouping: 'pending' | 'grouped' | 'failed' | 'uncertain';
  /** Only failed creation with reconciled absence may be retried automatically.
   * Cancelled never-attempted tabs are not resumable in contract v1.
   */
  readonly retryableCreation: boolean;
  readonly diagnostics: readonly Diagnostic[];
}

export type StepOutcome = 'not-requested' | 'pending' | 'applied' | 'failed' | 'uncertain';
export interface RestoreSnapshot {
  readonly operationId: string;
  /** Increases on each published update; stale retry commands are rejected. */
  readonly revision: number;
  readonly planId: string;
  readonly stage: RestoreStage;
  readonly status: 'running' | 'complete' | 'partial' | 'cancelled' | 'failed' | 'conflicted';
  readonly destination?: OwnedBrowserObject;
  readonly anchor?: OwnedBrowserObject;
  readonly group?: OwnedBrowserObject;
  readonly grouping: StepOutcome;
  readonly metadata: Readonly<Record<keyof GroupMetadata, StepOutcome>>;
  readonly cancellation: {
    readonly requested: boolean;
    readonly observedAt?: RestoreStage;
  };
  /** Exactly one entry per planned occurrence, including work not attempted. */
  readonly outcomes: readonly TabOutcome[];
  readonly diagnostics: readonly Diagnostic[];
}

export interface RetryRequest {
  readonly operationId: string;
  readonly expectedRevision: number;
}

export interface RestoreOptions {
  readonly signal?: AbortSignal;
  /** Readonly snapshots; observer failures must not interrupt recovery bookkeeping. */
  readonly onProgress?: (snapshot: RestoreSnapshot) => void;
}

export interface GroupRestorer {
  /** Returns a detached readonly snapshot of the latest controller-known state,
   * including events after settlement. Unknown/cleared IDs return undefined.
   * Does not mutate browser state or replace retry's ownership reconciliation.
   */
  getSnapshot(operationId: string): RestoreSnapshot | undefined;
  /** Pure browser-wise: parses URLs and allows only http:/https:, independent of
   * parser eligibility. Rejects invalid/missing/inconsistent sourceContext;
   * validates unique keys, consent and order before mutation.
   * Stores a defensive frozen copy under an opaque planId; never trusts UI live IDs.
   */
  prepare(request: RestoreRequest): PlanValidationResult;
  /** Consumes a known plan once. Duplicate starts and simultaneous operations reject. */
  restore(planId: string, options?: RestoreOptions): Promise<RestoreSnapshot>;
  /** Controller-owned ledger is authoritative. Unknown/stale/running/cancelled
   * operation requests reject. Cancellation is terminal in contract v1; retain
   * the last snapshot and never reset its cancellation history for a retry.
   * Uses the same exclusive operation lock as restore. Reconcile first; no mutation
   * of lost/uncertain objects, nor adoption/recreation of moved or deleted tabs.
   */
  retry(request: RetryRequest, options?: RestoreOptions): Promise<RestoreSnapshot>;
  /** Requests cancellation, drains in-flight bookkeeping, then invalidates all
   * plans/retry authority and releases imported references. No browser cleanup.
   * New commands reject while clearing. This is not secure memory erasure.
   */
  clear(): Promise<void>;
}
