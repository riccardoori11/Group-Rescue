# M0 acceptance criteria and M1 verification plan

Prepared 2026-11-13 against the planning baseline. This document defines gates;
it does not certify that M0 or the product is complete. The architect records the
integrated result after reviewing all agents' changes.

## Evidence at this baseline

- **Implemented and rerun:** `node tests/restore-probe.test.mjs` passes six mock
  tests. These exercise the JavaScript experiment, not a production TypeScript
  restorer, decoder or UI.
- **Recorded browser evidence only:** the [independent review](independent-feasibility-review.md)
  reports public-API experiments and native synthetic captures on Firefox
  147.0.4, build 20260213221455, Linux headless. No browser was run for this document.
- **Known experimental defects:** [edge-case output](review-evidence/probe-edge-results.jsonl)
  records cancellation during the final create returning `cancelled:false` and
  continuing to grouping/metadata, and three create attempts after an invalid
  destination response. Cancellation during window creation retains the created
  destination in its result; this is an in-flight side effect to account for,
  not proof that cancellation can revoke native operations.
- **Pending:** packaged-extension import, production retry/lifecycle behavior,
  hostile-input enforcement, reproducible product browser harness, restart
  verification and a supported-browser matrix.

The existing cancellation test intentionally expects grouping after cancellation.
It documents probe behavior; it must not become the production cancellation
oracle if the frozen contract stops subsequent mutations.

## M0: measurable exit gates

M0 establishes contracts, a runnable baseline and executable regression evidence.
It does not require a completed decoder, UI or browser harness. Each gate requires
an artifact or command result, rather than an agent's statement of completion.

| ID | Owner | Required evidence before M0 closes |
| --- | --- | --- |
| M0-01 | Architect, parser, integrator | Shared TypeScript contracts compile and both implementation owners review them. Contracts distinguish collection provenance from inferred lifecycle; occurrence keys from URLs/browser IDs; parse cancellation from invalid input; immutable selected order and consent; ownership conflicts; grouping and metadata outcomes; retry eligibility. |
| M0-02 | Architect | A clean checkout has documented dependency installation, typecheck and test commands, a lockfile if dependencies are introduced, and recorded tool versions. Commands exit successfully. No type stripping presented as type checking. |
| M0-03 | Architect and test engineer | Existing six probe tests remain reproducible. Additional executable cases cover final-create cancellation and destination loss. Record whether each is a passing characterization of the known defect or a passing assertion of corrected behavior. A characterization pass never closes the corresponding M1 requirement. |
| M0-04 | Architect and integrator | Written cancellation policy specifies checks before/after each asynchronous mutation; fulfilled native side effects enter the ledger; no automatic destructive cleanup; destination loss is terminal; uncertain outcomes require reconciliation before retry. Define how page close/reload affects operation ownership. |
| M0-05 | Parser and security auditor | Explicit numerical input/expanded-size, structure/count and elapsed-time limits, their enforcement stages and global-vs-per-record semantics are reviewed. Document pre-allocation checks, worker termination, format classification and unsupported encryption. Post-parse checks alone cannot establish bounded allocation. Performance/memory enforcement remains pending M1 evidence. |
| M0-06 | Test engineer | A synthetic fixture specification identifies the first saved-group scenario, independent expected occurrences, provenance fields and generation steps. A fresh disposable-profile harness plan identifies setup, reset, instrumentation and output requirements below. Actual browser harness implementation is not required for M0. |
| M0-07 | Security auditor and architect | Read-only design review addresses imported data lifetime, URL policy, permission scope, rendering and ownership races. Findings have severity, evidence, owner and disposition. The unresolved atomic ownership race is explicitly retained as a product completion blocker, not waived by planning acceptance. |

## Integrated M0 result — 2026-11-13

M0-01 through M0-07 pass for the foundation scope. Parser and restoration owners
reviewed contract v1; the read-only security reviewer confirmed no M0 blockers
after the three design gaps were resolved. See [contract semantics and review
dispositions](m0-contract-semantics.md) for numerical limits and lifecycle rules.
M0-06 is a fixture/harness specification, not executable browser fixtures.

Verified with Node.js 22.22.0, npm 10.9.4 and pinned TypeScript 7.0.2:

- `npm ci --offline --cache /tmp/group-rescue-npm-cache`: successful lockfile
  installation after the initial registry download. The cache path is local
  verification detail; normal contributors run `npm ci`.
- `npm run check`: strict typecheck, compile-time contract assertions, both mock
  test files and TypeScript build passed.
- Direct test-file execution: six original probe cases and two new known-defect
  characterizations passed. The two characterizations confirm defects remain in
  the experimental probe; production acceptance remains pending.
- `git diff --check`: passed.

No browser was run for M0. No production decoder, controller, UI or extension
package is claimed. The concurrency isolation requirement remains a product
completion blocker until proven; M0 acceptance does not waive it.

## Synthetic fixtures and reproducible harness requirements

The first compressed fixture must come from a fresh disposable Firefox profile
containing a saved group. Its tab history includes a non-final current entry;
its occurrences include two equal HTTP(S) URLs, one other selected eligible tab,
an unselected eligible tab and an unsupported URL. Independent expected output
must specify exact source paths, occurrence keys/order, selected current URLs,
metadata, eligibility and expected diagnostics. Source-format capture may use a
privileged test harness; extension decoding and recovery may not.

For every checked-in fixture or generator, record:

- Synthetic origin, scenario, exact browser version/build/platform, relevant
  preferences, capture/generation command and generator revision.
- Content hash, encoding, source collection/layout, expected outcomes and any
  deliberate corruption. A pure generated unit fixture must say so and must not
  be described as a Firefox capture.
- Sanitization method and validation that no private profile data, authentication,
  real browsing history or user backup is included. Sanitized compressed fixtures
  must be regenerated consistently with their JSON and expected values.

Each browser test must start from a unique temporary profile and self-contained
setup, create its own sentinel windows/groups/pinned tab, install the actual
packaged extension and drive it through supported extension APIs. The harness
must not require a successful earlier run, fixed surviving tab IDs or captures
left under `/tmp/group-rescue-review`. Record installation permissions and keep
privileged observation separate from production capabilities.

Use a local instrumented HTTP server for synthetic URLs and timestamp requests
against restoration and activation. Capture before/after sentinel snapshots,
selection and outcome counts, actual group/tab order, discarded state, operation
ledger and browser build. Logs contain synthetic data only. A run must report
failures and clean up only its disposable process/profile. The existing
[review harness README](review-evidence/README.md) describes historical evidence
and limitations; its scripts are not yet this reproducible runner.

## M1: future acceptance matrix

All rows below are **pending for the production extension** at this baseline.
Mocks provide deterministic failure injection; browser rows require an actual
run of the assembled extension. Earlier API experiments cannot substitute for
that run.

| ID | Layer/scenario | Measurable passing result |
| --- | --- | --- |
| M1-01 | Complete saved-group path, browser | Select a compressed fixture, decode in the packaged worker, preview, select the defined subset and restore one new native group. Exact selected occurrence count/order/current URLs and supported metadata match. Duplicate URLs remain separate tabs. Unselected and unsupported records stay visible and unopened. |
| M1-02 | Parser accounting, unit/integration | Recognized candidate occurrences equal normalized occurrences plus explicitly diagnosed unextractable candidates. Mixed valid/invalid siblings preserve valid records. Invalid explicit history indexes and unsafe current URLs never cause fallback to a convenient earlier URL. No unsupported layout is reported as an ordinary empty backup. |
| M1-03 | Hostile decoding, worker tests | Wrong/truncated magic, malformed raw LZ4 offsets/lengths, inflated size claims, invalid UTF-8/JSON, excessive depth/counts, encrypted wrappers and non-session JSON produce the agreed classification within configured limits. Verify allocation bounds before decompression and responsive worker termination. No network or browser mutation occurs. |
| M1-04 | Selection and containers | Empty eligible selection creates no window. Unsupported schemes cannot enter the restore plan. Non-default source containers require explicit acknowledgement before default-context restoration; backup container IDs are never copied directly into destination identity. |
| M1-05 | Cancellation at each await | Inject before start and during window creation, first/middle/final tab creation, grouping and metadata. Account for any fulfilled in-flight side effect, report cancellation accurately and issue no subsequent mutation contrary to the frozen policy. Never close successful tabs automatically. |
| M1-06 | Destination/anchor loss | Close destination or anchor during each applicable stage. Destination loss stops further creation and prevents any current-window fallback. Anchor loss follows the frozen safe policy without claiming restored tabs remain unloaded unless observed. |
| M1-07 | Partial failures and retry | Fail middle creation, grouping and metadata separately; reconcile actual IDs before retry. Successful occurrences are not recreated; retries restore original selected relative order. Moved/deleted tabs become conflicts, not silent replacements. Rejected/ambiguous API outcomes are not assumed rolled back. |
| M1-08 | Ownership and sentinel isolation, browser | Change focus, move/close a created tab or group, and close the destination around asynchronous boundaries. Compare sentinel URLs/IDs/order/pinned/active/group state. Do not deliberately reclaim moved objects or mutate unrelated windows. Test query/mutation races explicitly; event listeners and prechecks alone are not proof of atomic isolation. An unresolved violation blocks the isolation claim and product completion. |
| M1-09 | Loading, browser | Anchor stays active and ungrouped; created background tabs remain discarded. Instrumented endpoints receive no imported-page request before activation; activating one tab loads only that occurrence in the bounded observation. Report observation duration and network coverage, not a universal no-network claim. |
| M1-10 | Page lifecycle and clear | Close/reload the operation page at each stage and verify the documented interruption policy. No automatic duplicate recovery or crash-resume claim. Clear cancels/terminates parsing as specified and releases application/worker references; storage, logs and URLs contain no raw backup. Do not claim secure memory erasure. |
| M1-11 | Preview privacy | Imported markup is displayed as text, remote icon/image fields trigger no fetch, and diagnostics exclude raw private state. Inspect storage, logs, messages and network using synthetic sensitive markers. |

M1 proves the narrow saved-group path on explicitly recorded builds. Full
collection coverage, historical formats, headed platform/version coverage and
native save/restart behavior remain M2/M3 work under the
[execution plan](architecture-execution-plan.md). They must pass before related
support claims are made. Passing M0 does not relax the isolation requirement or
authorize release of an incomplete recovery workflow.
