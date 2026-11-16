import type { ParseResult, RestoreSnapshot } from './recovery.js';

export interface RecoverySelection {
  readonly groupKey: string;
  readonly selectedTabKeys: readonly string[];
  readonly acknowledgedDefaultContainerKeys: readonly string[];
}

export interface RecoveryViewState {
  readonly phase: 'empty' | 'parsing' | 'preview' | 'restoring' | 'clearing';
  readonly fileName?: string;
  readonly parseResult?: ParseResult;
  readonly operation?: RestoreSnapshot;
  readonly notice?: string;
  /** Product gate, not a preference/URL flag. Shipped bootstrap supplies true. */
  readonly restoreAllowed: boolean;
}

export interface RecoveryApplication {
  getState(): RecoveryViewState;
  /** Immediately publishes current state; observer faults never own bookkeeping. */
  subscribe(listener: (state: RecoveryViewState) => void): () => void;
  importFile(file: File): Promise<void>;
  restore(selection: RecoverySelection): Promise<void>;
  retry(): Promise<void>;
  cancel(): void;
  clear(): Promise<void>;
}
