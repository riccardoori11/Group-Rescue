/** Compile-only contract checks. Runtime validation/ownership still needs tests. */
import type {
  ParseFailureStatus,
  ParseResult,
  PlannedTab,
  RecoverableGroup,
  RestorePlan,
  RetryRequest,
} from '../../src/types/recovery.js';

declare const group: RecoverableGroup;
declare const failureStatus: ParseFailureStatus;
declare const tab: PlannedTab;
declare const plan: RestorePlan;

const emptyFailure: ParseResult = { status: failureStatus, groups: [], diagnostics: [] };
const validSuccess: ParseResult = { status: 'ok', groups: [group], diagnostics: [] };
const validPlan: RestorePlan = {
  planId: 'plan-1', groupKey: 'group-1', metadata: { title: 'Synthetic' }, tabs: [tab],
};
const validRetry: RetryRequest = { operationId: 'operation-1', expectedRevision: 1 };
void [emptyFailure, validSuccess, validPlan, validRetry];

// @ts-expect-error Failed/cancelled parsing cannot expose partially trusted groups.
const failureWithRecords: ParseResult = { status: failureStatus, groups: [group], diagnostics: [] };
void failureWithRecords;

const emptyPlan: RestorePlan = {
  planId: 'plan-2', groupKey: 'group-1', metadata: { title: 'Synthetic' },
  // @ts-expect-error A restore plan must contain at least one tab.
  tabs: [],
};
void emptyPlan;

// @ts-expect-error Planned URL values are immutable through the public contract.
plan.tabs[0].url = 'https://example.invalid/replacement';
// @ts-expect-error The selected occurrence sequence is readonly.
plan.tabs.push(tab);
// @ts-expect-error Plan metadata cannot be changed through the public contract.
plan.metadata.title = 'Replacement';

const callerSuppliedTabId: RetryRequest = {
  operationId: 'operation-1', expectedRevision: 1,
  // @ts-expect-error Retry uses the controller ledger, not caller-supplied browser IDs.
  browserTabId: 42,
};
const callerSuppliedWindowId: RetryRequest = {
  operationId: 'operation-1', expectedRevision: 1,
  // @ts-expect-error Retry cannot nominate a destination window.
  windowId: 7,
};
void [callerSuppliedTabId, callerSuppliedWindowId];

// Excess-property checks protect fresh literals; structural typing is not runtime
// sanitization. The controller must still reject untrusted retry input at runtime.
