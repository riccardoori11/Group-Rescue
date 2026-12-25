import type { ParseLimits } from '../types/recovery.js';
import { ParseFailure, limit } from './failure.js';

type Role = 'root' | 'session' | 'windows' | 'window' | 'groups' | 'group' | 'tabs' |
  'wrapped-tabs' | 'wrapped-tab' | 'tab' | 'history' | 'other';
type Frame = { kind: 'object' | 'array'; role: Role; state: 'first' | 'key' | 'value' | 'comma'; key: string; keys: Set<string> };

/** Syntax-aware preflight before JSON.parse allocates the object graph. Iterative
 * stack bounds object/array depth without relying on the JS call stack.
 * Counts serialized candidates even when malformed or in deferred adapters.
 */
export function scanJson(text: string, limits: ParseLimits, checkpoint: () => void): void {
  let at = 0;
  let groups = 0;
  let tabs = 0;
  let history = 0;
  let values = 0;
  let members = 0;
  let windows = 0;
  const stack: Frame[] = [];
  const invalid = (): never => { throw new ParseFailure('invalid', 'invalid-json', '$', 'The backup is not valid JSON.'); };
  const whitespace = (): void => {
    while (at < text.length && /[\x20\t\n\r]/.test(text[at]!)) {
      at++;
      if ((at & 0x3fff) === 0) checkpoint();
    }
  };
  const string = (key: boolean): string => {
    const start = at++;
    while (at < text.length) {
      const char = text.charCodeAt(at++);
      if ((at & 0x3fff) === 0) checkpoint();
      if (char === 34) return key ? JSON.parse(text.slice(start, at)) as string : '';
      if (char < 32) invalid();
      if (char === 92) {
        const escape = text[at++];
        if (escape === 'u') {
          for (let i = 0; i < 4; i++) {
            if (at >= text.length || !/[0-9a-fA-F]/.test(text[at++]!)) invalid();
          }
        } else if (escape === undefined || !'"\\/bfnrt'.includes(escape)) invalid();
      }
    }
    return invalid();
  };
  const childRole = (parent: Frame): Role => {
    if (parent.kind === 'array') {
      switch (parent.role) {
        case 'windows': if (++windows > limits.maxWindows) limit('max-windows'); return 'window';
        case 'groups': if (++groups > limits.maxGroups) limit('max-groups'); return 'group';
        case 'tabs': if (++tabs > limits.maxTabs) limit('max-tabs'); return 'tab';
        case 'wrapped-tabs': if (++tabs > limits.maxTabs) limit('max-tabs'); return 'wrapped-tab';
        case 'history': if (++history > limits.maxHistoryEntries) limit('max-history-entries'); return 'other';
        default: return 'other';
      }
    }
    if (parent.role === 'root' || parent.role === 'session') {
      if (parent.key === 'savedGroups') return 'groups';
      if (parent.key === 'windows' || parent.key === '_closedWindows') return 'windows';
      // The deferred previous session has the same collections; only one level.
      if (parent.role === 'root' && parent.key === 'lastSessionState') return 'session';
    }
    if (parent.role === 'window') {
      if (parent.key === 'groups' || parent.key === 'closedGroups') return 'groups';
      if (parent.key === 'tabs') return 'tabs';
      // Closed-tab wrappers ({state, ...}) are read for group references.
      if (parent.key === '_closedTabs') return 'wrapped-tabs';
    }
    if (parent.role === 'group' && parent.key === 'tabs') return 'wrapped-tabs';
    if (parent.role === 'wrapped-tab' && parent.key === 'state') return 'tab';
    if (parent.role === 'tab' && parent.key === 'entries') return 'history';
    return 'other';
  };
  const value = (role: Role): void => {
    whitespace();
    // Every value consumes capacity, including root, containers, primitives,
    // and unknown fields. Check before any container/string construction.
    if (++values > limits.maxJsonValues) limit('max-json-values');
    const char = text[at];
    if (char === '{' || char === '[') {
      if (stack.length + 1 > limits.maxNestingDepth) limit('max-nesting-depth');
      stack.push({ kind: char === '{' ? 'object' : 'array', role, state: 'first', key: '', keys: new Set() });
      at++;
    } else if (char === '"') string(false);
    else if (char === '-' || (char !== undefined && char >= '0' && char <= '9')) {
      if (char === '-') at++;
      if (text[at] === '0') at++;
      else {
        if (text[at] === undefined || text[at]! < '1' || text[at]! > '9') invalid();
        while (text[at] !== undefined && text[at]! >= '0' && text[at]! <= '9') { at++; if ((at & 0x3fff) === 0) checkpoint(); }
      }
      if (text[at] === '.') {
        at++;
        const start = at;
        while (text[at] !== undefined && text[at]! >= '0' && text[at]! <= '9') { at++; if ((at & 0x3fff) === 0) checkpoint(); }
        if (at === start) invalid();
      }
      if (text[at] === 'e' || text[at] === 'E') {
        at++;
        if (text[at] === '+' || text[at] === '-') at++;
        const start = at;
        while (text[at] !== undefined && text[at]! >= '0' && text[at]! <= '9') { at++; if ((at & 0x3fff) === 0) checkpoint(); }
        if (at === start) invalid();
      }
    } else if (text.startsWith('true', at)) at += 4;
    else if (text.startsWith('false', at)) at += 5;
    else if (text.startsWith('null', at)) at += 4;
    else invalid();
  };
  value('root');
  while (stack.length > 0) {
    checkpoint();
    whitespace();
    const frame = stack[stack.length - 1]!;
    const closing = frame.kind === 'object' ? '}' : ']';
    if (frame.state === 'first' && text[at] === closing) { at++; stack.pop(); continue; }
    if (frame.state === 'comma') {
      if (text[at] === closing) { at++; stack.pop(); continue; }
      if (text[at++] !== ',') invalid();
      frame.state = frame.kind === 'object' ? 'key' : 'value';
      continue;
    }
    if (frame.kind === 'object' && (frame.state === 'first' || frame.state === 'key')) {
      if (text[at] !== '"') invalid();
      // Bound decoded keys and duplicate-detection sets before allocation.
      // Duplicate/escaped member occurrences also consume this global budget.
      if (++members > limits.maxJsonMembers) limit('max-json-members');
      frame.key = string(true);
      // JSON.parse otherwise silently overwrites duplicate members, potentially
      // losing valid serialized groups/tabs. Reject ambiguity rather than hide it.
      if (frame.keys.has(frame.key)) throw new ParseFailure('invalid', 'duplicate-json-member', '$', 'The JSON contains ambiguous duplicate object members.');
      frame.keys.add(frame.key);
      whitespace();
      if (text[at++] !== ':') invalid();
      frame.state = 'value';
    }
    frame.state = 'comma';
    value(childRole(frame));
  }
  whitespace();
  if (at !== text.length) invalid();
}
