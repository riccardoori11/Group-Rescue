import type { Diagnostic, ParseFailureStatus, ParseLimits, ParseResult } from '../types/recovery.js';

export class ParseFailure extends Error {
  constructor(readonly status: ParseFailureStatus, readonly code: string,
    readonly sourcePath: string, message: string) { super(message); }
}

export function diagnostic(code: string, sourcePath: string, message: string,
  severity: Diagnostic['severity'] = 'error'): Diagnostic {
  return { code, sourcePath, message, severity };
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
    'maxHistoryEntries', 'maxNestingDepth', 'maxDurationMs'] as const) {
    if (!Number.isSafeInteger(limits?.[key]) || limits[key] <= 0) {
      throw new TypeError(`Parse limit ${key} must be a positive safe integer.`);
    }
  }
}

export function limit(code: string, sourcePath = '$'): never {
  throw new ParseFailure('limit-exceeded', code, sourcePath, 'The backup exceeds the configured processing limit.');
}
