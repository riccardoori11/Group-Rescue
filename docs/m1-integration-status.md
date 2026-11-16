# Implementation status — 2026-11-16

M1 remains incomplete. This checkpoint resumes the 2026-11-13 handoff and records
security remediation and the distinction between component evidence and acceptance
of the complete recovery workflow.

## Security contract revision

Commit `350fa2a` introduces contract v2:

- Required `sourceContext` retains default, container and invalid identities.
  Malformed or unreadable source context never becomes an implicit default.
- Restoration validates context independently of URL eligibility. Invalid,
  omitted or inconsistent context rejects even if generic consent was supplied.
- JSON values and object members are bounded globally before object construction,
  including unknown properties. Window candidates and all nested diagnostics have
  additional shared budgets; overflow replaces accumulated output with one safe
  limit result and no groups.

The defaults remain provisional capacity policies. Bounded Node tests do not
establish Firefox heap guarantees or compatibility beyond recorded builds.

## Integration gates

| Gate | Status |
| --- | --- |
| Native collection adapters / shared contract | All five collections implemented in parser 1cadd93, contract v3; targeted security re-review passed |
| Malformed-context parse-to-plan regressions | Independent security re-review: resolved for reviewed revisions |
| Structural/diagnostic amplification regressions | Independent security re-review: resolved for reviewed revisions |
| Main integrated typecheck/build/Node suites | Passed: 197 checks including 20 worker, 18 collection and 23 application checks, zero skips |
| Packaged Firefox module-worker loading/CSP | Passed on Firefox 147.0.4 Linux headless, build 20260213221455 |
| Actual backup → preview → tab selection → native group | Passed through the shipped package (2026-11-16, `packaged-recovery.json`), including an interference stage that stops and reports |
| Page-close/reload | Passed 31 bounded lifecycle checks with explicit test-only holds |
| Maximum-count preview capacity | 16 checks passed on Firefox 147.0.4 Linux headless; synthetic plain JSON at 2,000 groups / 20,000 tabs / 200,000 history entries |
| Broader browser/platform and compressed-size capacity | Not established beyond recorded build/workloads |
| Arbitrary concurrent-user-move isolation | FAILED in recorded controller browser test |

The current architecture owner remains responsible for integration; specialist
branches are submissions, not automatic product acceptance. No release or push
is part of this checkpoint.

The [read-only security re-review](security-reviews/m1-v2.md) records exact hashes,
11 targeted audit scenarios and independently executed parser/worker/security
tests. The assembled main checkout passed `npm run check` on Node22.22.0 with
TypeScript7.0.2: fixture4, parser58, worker10, controller22 and security42, plus
the original6 probe tests and2 known-defect characterizations. Subprocess
restrictions prevented the first sandboxed run from executing the M1 files;
the full check was rerun outside that restriction and exited0. No skipped tests
were counted as passes. Log: `/tmp/group-rescue-main-check-20261115.log`.

Integrated submissions are parser04808df, restorerad9c6da and tests3ff0663.
The check builds before testing and requires the production modules; test-only
missing-module skips cannot make the integrated gate pass. These fixes do not
close any of the unexecuted browser gates above. No new browser test was performed
in this integration turn; preserved browser results identify historical builds.

## Packaged preview implementation

The subsequent preview implementation adds a permission-free temporary extension,
full-page import/preview/selection UI, and an application controller for import
cancellation, stale result suppression, Clear/draining and operation progress.
The normal bootstrap hardcodes restoration off; it has no URL/storage/user toggle.
The application/UI [security review](security-reviews/preview-app.md) records exact
source hashes and independent lifecycle checks with no new confirmed blocker.

The full preview `npm run check` passed 165 checks: previous 144 plus 21 application
tests. Log: `/tmp/group-rescue-preview-check.log`. Build now assembles the local
extension at `dist/manifest.json`; see [preview testing](preview-testing.md).

An actual Firefox 147.0.4 build 20260213221455 Linux headless run passed all 15
packaged-import harness checks. [Results](../tests/evidence/packaged-import-preview.json)
record browser capabilities and exact package/harness hashes; the
[screenshot](../tests/evidence/packaged-import-preview.png) shows the ordinary preview.
The unmodified permission-free extension used the real file input and module
worker under its CSP. A separate disposable extension clone added tabGroups and
an explicit test-only true bootstrap to restore ordinals 0, 2, 3 from the archived
compressed fixture. No test bootstrap was written into the production package.

Observed: correct selected current URLs/order, distinct duplicate tab occurrences,
metadata, discarded state, unchanged sentinels, Clear retaining created tabs, and
only the activated occurrence loading its local instrumented page in the bounded
observation. No fixture-server requests occurred during preview or before activation.
These are bounded local HTTP observations, not global network or compatibility guarantees.

Initial harness iterations incorrectly assumed lazy discarded tabs already had
browsingContext/panel IDs. The final observer handles absent contexts and verifies
distinct native tab object identities plus unique public ledger IDs; no application
source change was needed for those observer failures. Only the corrected run is
reported as passing. Reproduce with `tests/browser/run-import.py` using a new output
directory; no prior profile or run is required.

This establishes the ordinary integrated recovery proof in a disposable test
environment. It does not resolve the separately reproduced concurrent-move race,
enable normal restoration or qualify release. The following section records the
later collection and lifecycle work.

## Collection and lifecycle follow-up

Contract v3 policy 10f170d and reviewed parser 1cadd93 add all four remaining native
collection adapters. Direct window states are associated within their own window;
embedded wrapped copies remain separate, diagnosed candidates. Missing/conflicting
definitions produce explicitly inferred groups without discarding associated tabs
or multiplying their copies. Independent normalized group/tab caps supplement
serialized-input budgets. The UI identifies inferred details and window records.
See [the adapter policy](collection-adapter-policy.md) and
[targeted security review](security-reviews/collections-lifecycle.md).

The lifecycle review also found a real same-import progress bug: an older settled
operation's retained observer could overwrite a newer operation's displayed state.
Commit d0052c4 adds a per-run token, retaining valid current-settled updates while
rejecting old-run callbacks. Independent before/after reproductions and persistent
restore/retry regressions validate the fix.

The assembled `npm run check` passed 187 cases, zero skips: 8 probe, 4 fixture,
60 parser, 10 Node worker, 22 restore, 42 security, 18 collection and 23 application.
Log: `/tmp/group-rescue-collections-check-main-20261116.log`. The collection fixture
is explicitly hand-authored synthetic data; it is not a new Firefox capture.

Actual Firefox 147.0.4 build 20260213221455 Linux headless runs passed:

- [31 document-lifecycle checks](../tests/evidence/document-lifecycle.json): real
  production import/Clear/reload/reopen; held real worker results; held responses
  after native window/tab creation has already fulfilled. Created native IDs are
  retained, reopened pages have fresh empty authority, old commands reject, and
  no automatic continuation or imported endpoint requests were observed.
- [18 preview/recovery checks](../tests/evidence/collections-preview.json): all
  five collection labels, exact occurrences and inferred provenance through the
  real file input/packaged worker/UI, followed by the archived compressed saved
  group's selected-subset recovery in the separate test-only clone.

Both reports identify exact browser/package/harness hashes, verified against the
assembled files. Lifecycle holds exist only in the disposable test clone. The
first lifecycle harness attempt stopped on a protocol-wrapper parsing error; the
corrected runner completed all checks without changing product code or assertions.
The evidence is bounded teardown behavior, not secure erasure, OS worker-shutdown
proof, crash recovery, or arbitrary concurrent-mutation isolation. Native captures
for every historical format, additional platforms/builds and maximum-capacity
benchmarks remain incomplete. (Restore was later enabled; see the decision below.)

## Preview capacity and resource follow-up

The next implementation checkpoint adds pagination for matching groups (20
initially) and each diagnostic list (100 initially), while retaining the existing
100-tab initial page per group. Search scans the entire import; selections and
container acknowledgements survive filtering and expansion. Long displayed
titles/URLs/colors use explicit excerpts without changing recovery values.
Outcome lookup is cached per import rather than rebuilt on every progress event.
Final expansion controls preserve keyboard focus when their buttons disappear.

Native Firefox file reads now use abortable FileReader. External cancellation and
the supervisor deadline abort a pending read and detach its handlers/listeners.
The non-FileReader Node/test fallback remains explicitly non-abortable. The
[read-only resource review](security-reviews/capacity.md) identifies reviewed
hashes, resolved findings and the residual synchronous full-string search cost.

The full integrated check passed 197 cases with zero skips: 8 probe, 4 fixture,
60 parser, 20 worker (including controlled native-reader cases), 22 restore,
42 security, 18 collection and 23 application. Log:
`/tmp/group-rescue-capacity-check-20261116-02.log`. The first sandboxed aggregate
run could not start its required Node subprocesses; the approved rerun passed.
The final UI focus/excerpt adjustment also passed typecheck/build and is covered
by the subsequent actual-browser package hashes.

Actual Firefox 147.0.4 build 20260213221455 Linux headless passed all
[16 capacity checks](../tests/evidence/preview-capacity.json) through the unchanged
production file input, native reader, packaged worker and UI. A deterministic
9,774,841-byte plain JSON input at the default group/tab/history count limits
rendered 20 cards and 200 rows in approximately 646 ms including harness/settling
overhead; the largest observed 25 ms timer gap was 93 ms. One 20,000-tab group
initially rendered only 100 rows. Over-budget group, tab, history and input-size
fixtures were explicitly rejected. Diagnostic expansion exposed all 150 records.

Approximately 1 MiB each of imported name, title, URL and color produced bounded
display text; searches beyond the excerpts took 2–9 ms of synchronous dispatch
in this run. Cancel and Clear acted while import was pending, followed by
10.5 seconds each without stale records; reimport succeeded. No synthetic
endpoint requests occurred, and package/harness hashes matched final files.
No reader/worker-start instrumentation is claimed for those timed interruptions.

This is one synthetic plain-JSON workload on one machine/build. It does not
qualify 32 MiB input or 128 MiB expanded compressed inputs, all combinations of
limits, other platforms, or universal search responsiveness. Sampled summed
Firefox process RSS is recorded with shared-page double counting and no heap
guarantee. Explicit repeated expansion intentionally grows the DOM.

The user asked to defer isolation work during this continuation. No acceptance
waiver or production restore enablement was inferred. Work stopped at this
checkpoint at the user's handoff request; see [HANDOFF.md](../HANDOFF.md).

## Isolation finding and scope boundary

A real controller test moved an owned recovered tab into a sentinel window after
the final ownership query but before the native grouping mutation. Firefox pulled
it back into the destination. Reporting conflict after that effect does not meet
the requirement that unrelated windows remain unchanged. Anchor removal can also
activate/load a recovered page; no unloaded guarantee survives that user action.

The integrator's 2026-11-15 pinned-source investigation found no complete public
API prevention sequence: creation-time inheritance requires an existing group;
first-group creation and later metadata changes lack atomic ownership guards.
More listeners, repeated queries, hidden windows or requests not to interact do
not technically enforce isolation. Automatic compensating moves are prohibited.

The original strict requirement remains in force. The architect requested an
explicit user scope decision: retain the release blocker, or accept a weaker
best-effort policy with a user-interaction restriction. No reply or elapsed time
constitutes authorization to weaken the promise. The independent browser runner
must continue to fail isolation acceptance while the counterexample exists.

**Decision, 2026-11-16:** the user accepted the weaker policy (option 1):
detect, stop and report; no compensating moves; residual race disclosed in the
UI. Restore is enabled in the shipped package with `tabGroups` permission. The
strict-isolation counterexample is now a documented, accepted limitation rather
than a release blocker. See AGENTS.md "Isolation Policy".
