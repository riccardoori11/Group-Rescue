import type { Diagnostic, ParseFailureStatus, ParseLimits, ParseResult } from '../types/recovery.js';

export class ParseFailure extends Error {
  constructor(readonly status: ParseFailureStatus, readonly code: string,
    readonly sourcePath: string, message: string) { super(message); }
}

export function diagnostic(code: string, sourcePath: string, message: string,
  severity: Diagnostic['severity'] = 'error'): Diagnostic {
  return { code, sourcePath, message, severity };
}

export type DiagnosticFactory = typeof diagnostic;

/** One shared counter for every diagnostic in the normalized import. Overflow
 * discards accumulated output; failureResult supplies its single replacement.
 */
export function createDiagnosticFactory(maxDiagnostics: number): DiagnosticFactory {
  let count = 0;
  return (...args: Parameters<DiagnosticFactory>): Diagnostic => {
    if (count >= maxDiagnostics) limit('max-diagnostics');
    count++;
    return diagnostic(...args);
  };
}

export function failureResult(error: unknown, encoding?: 'json' | 'moz-lz4'): ParseResult {
  const failure = error instanceof ParseFailure ? error :
    new ParseFailure('invalid', 'parser-failure', '$', 'The backup could not be processed.');
  return { status: failure.status, groups: [],
    ...(encoding === undefined ? {} : { encoding }),
    diagnostics: [diagnostic(failure.code, failure.sourcePath, failure.message)] };
}

export function validateLimits(limits: ParseLimits): void {
  for (const key of ['maxInputBytes', 'maxExpandedBytes', 'maxGroups', 'maxTabs',
    'maxHistoryEntries', 'maxJsonValues', 'maxJsonMembers', 'maxWindows',
    'maxDiagnostics', 'maxNestingDepth', 'maxDurationMs'] as const) {
    if (!Number.isSafeInteger(limits?.[key]) || limits[key] <= 0) {
      throw new TypeError(`Parse limit ${key} must be a positive safe integer.`);
    }
  }
}

export function limit(code: string, sourcePath = '$'): never {
  throw new ParseFailure('limit-exceeded', code, sourcePath, 'The backup exceeds the configured processing limit.');
}
