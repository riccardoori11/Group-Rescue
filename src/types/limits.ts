import type { ParseLimits } from './recovery.js';

/** Provisional MVP budgets, not measured browser memory/performance guarantees. */
export const DEFAULT_PARSE_LIMITS: Readonly<ParseLimits> = Object.freeze({
  maxInputBytes: 32 * 1024 * 1024,
  maxExpandedBytes: 128 * 1024 * 1024,
  maxGroups: 2_000,
  maxTabs: 20_000,
  // Firefox keeps full tab history while running, so thousands of tabs are normal
  // input. Byte, depth and time budgets still bound hostile files.
  maxHistoryEntries: 500_000,
  maxJsonValues: 5_000_000,
  maxJsonMembers: 4_000_000,
  maxWindows: 2_000,
  maxDiagnostics: 10_000,
  maxNestingDepth: 128,
  maxDurationMs: 10_000,
});
