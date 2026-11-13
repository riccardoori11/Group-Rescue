/** Proposed boundary contracts; raw session data never crosses into restoration. */
export type GroupColor =
  | 'grey' | 'blue' | 'red' | 'yellow' | 'green'
  | 'pink' | 'purple' | 'cyan' | 'orange';

export interface Diagnostic {
  code: string;
  severity: 'warning' | 'error';
  /** Structural path only; avoid recording private URLs in logs. */
  sourcePath: string;
  message: string;
}

export interface RecoverableTab {
  /** Import-local structural key, never a URL or a live browser tab ID. */
  key: string;
  sourcePath: string;
  ordinal: number;
  title?: string;
  url?: string;
  eligibility: 'http-https' | 'unsupported-url' | 'missing-url' | 'invalid-history';
  /** Non-default containers require explicit acknowledgement before restore. */
  sourceContainerId?: number;
  diagnostics: Diagnostic[];
}

export interface RecoverableGroup {
  key: string;
  origin: 'saved' | 'open-window' | 'closed-window' | 'window-closed-group';
  /** Keep cross-collection copies visible until equivalence is proven. */
  alternateSourcePaths?: string[];
  sourcePath: string;
  sourceGroupId?: string;
  title: string;
  color?: GroupColor;
  sourceColor?: string;
  collapsed?: boolean;
  tabs: RecoverableTab[];
  diagnostics: Diagnostic[];
}

export interface ParseLimits {
  maxInputBytes: number;
  maxExpandedBytes: number;
  maxGroups: number;
  maxTabs: number;
  maxHistoryEntries: number;
  maxNestingDepth: number;
}

export interface ParseResult {
  status: 'ok' | 'partial' | 'unsupported' | 'invalid' | 'limit-exceeded';
  encoding?: 'json' | 'moz-lz4';
  adapterVersion?: string;
  groups: RecoverableGroup[];
  diagnostics: Diagnostic[];
}

export interface RestoreRequest {
  group: RecoverableGroup;
  selectedTabKeys: string[];
  acknowledgedDefaultContainerKeys: string[];
}

export interface TabOutcome {
  key: string;
  status: 'created' | 'failed' | 'skipped' | 'cancelled';
  browserTabId?: number;
  reason?: string;
}

export interface RestoreResult {
  status: 'complete' | 'partial' | 'cancelled' | 'failed';
  windowId?: number;
  browserGroupId?: number;
  anchorTabId?: number;
  metadataApplied: boolean;
  outcomes: TabOutcome[];
  diagnostics: Diagnostic[];
}

export interface RecoveryParser {
  parse(bytes: Uint8Array, limits: ParseLimits, signal?: AbortSignal): Promise<ParseResult>;
}

export interface GroupRestorer {
  restore(request: RestoreRequest, signal?: AbortSignal): Promise<RestoreResult>;
}
