import type { ParseLimits } from './recovery.js';

/** Provisional MVP budgets, not measured browser memory/performance guarantees. */
export const DEFAULT_PARSE_LIMITS: Readonly<ParseLimits> = Object.freeze({
  maxInputBytes: 32 * 1024 * 1024,
  maxExpandedBytes: 128 * 1024 * 1024,
  maxGroups: 2_000,
  maxTabs: 20_000,
  maxHistoryEntries: 200_000,
  maxJsonValues: 2_000_000,
  maxJsonMembers: 1_000_000,
  maxWindows: 2_000,
  maxDiagnostics: 10_000,
  maxNestingDepth: 128,
  maxDurationMs: 10_000,
});
