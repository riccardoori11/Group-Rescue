# Group Rescue — safe-stop handoff

## Current checkpoint — 2026-12-27, release preparation

The user approved the permanent ID `group-rescue@riccardoori11`, the MIT license and
release preparation. Added: icon, minimum Firefox 140 (first desktop version with
built-in data consent), "no data collected" declaration, `npm run package`, store
text and screenshots (`docs/release.md`). `run-user-journey.py` passes 13/13 on the
upload zip in Firefox 147.0.4. Not done: submission (the user does it), Mozilla's
validator, and tests on Firefox 140, current release, Windows or macOS.

## Earlier checkpoint — 2026-12-26, false failure after a successful restore

Reproduced in Firefox 147.0.4: a restore finished as `complete`, then opening a
restored tab, or closing the blank tab, republished it as `conflicted`
("Recovery stopped after browser changes"). Ownership listeners stay registered
after settlement to protect Retry, but complete and cancelled operations have no
retry authority to revoke. `group-restorer.ts` now ignores later events for them;
running, partial and failed operations are still tracked.

Also changed: unloaded tabs keep their saved title (bounded to 1024 characters);
the source manifest moved to `src/manifest.source.json` so the repo root cannot be
loaded as an add-on without a background page; empty and failed imports explain
what to do next; stale command notices are dropped when a restore settles.

Parser (`collections/4`, see `src/session/firefox147-serialization.md`): recovers
tabs closed one by one from a group and groups in `lastSessionState`; identical
copies of a closed window's group are listed once. Count limits raised to 500,000
history entries, 5M JSON values and 4M members after measuring synthetic profiles
(2,000 tabs x 50 entries, 76 MB expanded: about 1 s and 500 MB in Node).

Firefox 147.0.4 headless on this build: journey 12/12, import 21/21, lifecycle
31/31, capacity 16/16, interference 4 stages x 1 run (three detected; anchor
navigation still undetected, as documented). Only Linux was tested.

`tests/browser/run-user-journey.py` covers this end to end using Firefox's own
session saves. `tests/evidence/user-journey-before.json` is commit 7e93a9b.

## Earlier checkpoint — 2026-11-16, restore enabled (detect-stop-report)

Work moved from Codex to Claude Code. Specialist definitions were ported from
`codex/agents/*.toml` to `.claude/agents/*.md` (instructions verbatim;
security_auditor limited to read/search/web tools). `codex/` is untouched.

The user accepted option 1 of the feasibility review: absolute prevention of
effects on other windows is impossible with public Firefox APIs, so the product
promise is now **detect interference, stop, report**. Recorded in AGENTS.md
(Isolation Policy) and src/restore/README.md.

Changes (uncommitted, on top of the capacity checkpoint below):
- `manifest.json`: name "Group Rescue", permissions `["tabGroups"]`, new
  description. `scripts/package-extension.mjs` now requires exactly tabGroups.
- `src/app/main.ts`: `restoreAllowed: true`. Controller default stays closed.
- `src/ui/index.ts`: the old "preview build" gate became a "Before you recover"
  notice inside the restore panel disclosing the residual race; conflict copy
  says a tab moved mid-grouping may have been pulled into the recovery window
  and nothing is undone automatically; never-requested tabs are labelled
  "not attempted (recovery stopped)".
- `src/restore/group-restorer.ts`: rows still pending at settlement get a
  `tab-not-attempted` diagnostic (contract types unchanged). Regression asserted
  in `tests/m1-restore.test.mjs` destination/anchor-loss tests.
- Browser harnesses: `run-import.py`/`import-scenario.mjs` now recover through
  the shipped package (no clone) and add an anchor-removal interference stage;
  capacity/lifecycle preconditions updated for the new manifest/gate.

Verification: `npm run check` 197/197 pass. Firefox 147.0.4 headless:
run-import 21/21 (3 consecutive passes) → `tests/evidence/packaged-recovery.json`;
run-capacity 16/16 → `tests/evidence/capacity-restore-enabled.json`;
run-lifecycle passed on the final package → `tests/evidence/lifecycle-restore-enabled.json`.
README.md, docs/preview-testing.md and docs/m1-integration-status.md updated.

Independent security review: `docs/security-reviews/restore-enabled.md`. No
Medium+ defect. L1 (UI understated race effects) fixed in wording; P1
(anchor-navigation detection likely inert without tabs permission) documented;
P2 (single interference shape in browser evidence) open. Recheck after fixes:
197/197 and run-import 21/21 (evidence file refreshed).

Interference coverage (test_engineer, commit 022696e, `run-interference.py`):
anchor removal, group moved to a sentinel window, recovered tab pinned, plus
variants. All 5/5 `conflicted`, pre-existing windows unchanged. A 21-run group-move
timing sweep showed the accepted race actually occurring: the title was written
onto the already-moved group in 4/21 runs, affecting only the extension's own
group, still reported `conflicted`. P1 confirmed: anchor navigation goes
undetected with only `tabGroups` permission (UI says complete; effect stays in
the recovery window).

Still open: broader Firefox versions/platforms and native captures;
search CPU bound; security review of the restore-enabled package; release
prep (release_researcher), signing and AMO listing — none authorized yet.

## Earlier checkpoint — 2026-11-16, capacity hardening

The user resumed development, asked to set the isolation race aside for now,
then requested finishing the current work and preparing this handoff. The
current implementation/verification checkpoint is finished. Stop starting work;
resume implementation only when the user asks. Specialists were notified to
stop further edits/runs. No commits, merges, pushes, installs, resets or discarded
changes occurred during this continuation. Main remains on master at 9594f25.

### Completed in this continuation

- `src/ui/index.ts`: initially show 20 matching groups, up to 100 tabs per group,
  and 100 entries per diagnostic list. Explicit expansion exposes the remaining
  records. Search covers all imported records, resets group pagination, and
  preserves selections/consents. Expansion preserves keyboard focus when the
  final button disappears, including unavailable tab rows.
- Display excerpts cap imported titles at 256, URLs at 512 and colors at 64
  UTF-16 code units, including ellipsis. Full normalized values are unchanged
  for search/recovery. Explicit UI copy explains shortening. Diagnostic text
  and ARIA labels are bounded too.
- Outcome tab lookup is built once per parse result and released on replacement,
  Clear and disposal; it is no longer rebuilt for every progress event.
- `src/session/parser.ts`: native Firefox reads use FileReader; cancellation
  and supervisor deadlines abort pending reads and remove their handlers and
  abort listeners. Node/custom Blob fallback exists only without FileReader
  and is explicitly documented as non-abortable.
- `tests/m1-worker.test.mjs`: nine controlled-reader subcases plus their parent
  cover success, pre-abort/size rejection, cancellation, deadline, safe failures,
  saved late callbacks and replacement reads.
- `tests/browser/run-capacity.py`, `capacity-scenario.mjs`,
  `capacity-test-plan.md`: reproducible synthetic boundary/hostile inputs,
  unchanged production file/worker/UI path, timer and sampled RSS observations,
  exact hashes and disposable-profile cleanup. Generator-only mode is separate
  from actual-browser evidence.
- Independent read-only review saved in `docs/security-reviews/capacity.md`.
  All three resource findings resolved by source inspection except the residual
  synchronous full-source search cost. Final reviewed source hashes:
  parser `3f1f6c576798f03650bbf4087ad3befb743538a0d378915570fab2e178a4810f`,
  UI `0a80e1b28f6dc6fbbf0f35ac274421134fd6165e6db3a942d39e6444a61fe30e`.

### Verification and evidence

`npm run check` PASSED 197 checks, zero skips: probe8, fixture4, parser60,
worker20, restore22, security42, collections18, application23. Log:
`/tmp/group-rescue-capacity-check-20261116-02.log`. Initial sandboxed aggregate
run could not start Node subprocesses; approved execution outside that
restriction passed. Final small UI focus/excerpt adjustments then passed
typecheck/build; the actual browser report covers the final package.

Actual Firefox147.0.4 build20260213221455 Linux headless PASSED all16 capacity
checks. Durable evidence: `tests/evidence/preview-capacity.json`. Original output
with generated synthetic inputs/logs: `/tmp/group-rescue-capacity-architect-20261116-01`.
Verified package, harness and reviewed-source hashes against final files.

- 9,774,841-byte plain JSON at 2000 groups / 20000 tabs / 200000 histories:
  about646ms including harness settling, initial20cards/200rows, max observed
  25ms-timer gap93ms. Single20000-tab group initially100rows.
- Pagination/search reached the last undisplayed group/tab without changing
  selections.150diagnostics initially100, then all150 on expansion.
- Approximately1MiB each of imported name/title/URL/color produced text nodes
  <=512characters and ARIA labels <=269characters. Full-source tail searches
  took2–9ms synchronous dispatch in this sample.
- Group/tab/history count+1 and File.size32MiB+1 explicitly rejected.
- Cancel/Clear at50ms while UI reported pending:10500ms observations each with
  no stale cards/file identity/FileList. Reimport succeeded. No instrumentation
  claim about exact file-reader/worker start time for these timed interruptions.
- No synthetic endpoint requests. Production package unchanged. Runner exited0,
  cleaned owned profile/server; no matching owned Firefox process remained.

Reproduce only if new work needs it, using a NEW output directory:
`python3 tests/browser/run-capacity.py --dist dist --output /tmp/group-rescue-capacity-next-run`.
Architect is the sole browser execution owner; specialists prepare scripts.

### Remaining work and architectural decisions

No new confirmed correctness bug or merge conflict remains in this checkpoint.
Search still lowercases/scans full strings synchronously; the measured workload
does not establish a general CPU/allocation bound. Repeated explicit expansion
intentionally grows DOM. Input32MiB/expanded128MiB limits are per import, not
total browser heap bounds. RSS samples double-count shared pages and can miss
peaks. Native FileReader abort tests use controlled readers; the real browser
run exercised ordinary native reads and pending UI interruption separately.

Broader historical/native format captures, other Firefox builds/platforms,
compressed expansion/maximum-byte workloads and further accessibility testing
remain unfinished. The archived small-fixture recovery/lifecycle reports were
not rerun during this checkpoint; their recorded hashes identify older source.
The new preview-capacity report covers this continuation's changed parser/UI.

The user's instruction to forget isolation for now defers that work; no waiver
of the original guarantee or instruction to enable production restore was
inferred. Normal bootstrap remains `restoreAllowed:false`, manifest permissions[].
No release/signing/publication is authorized. Current restoration prototype and
previous evidence remain preserved. Continue in TypeScript; C++ would not change
the Firefox API limitation and no rewrite was requested.

### Uncommitted changes and worktrees

This continuation is deliberately UNCOMMITTED in the main worktree. Modified:
`HANDOFF.md`, `docs/m1-integration-status.md`, `docs/preview-testing.md`,
`src/session/README.md`, `src/session/parser.ts`, `src/ui/index.ts`,
`tests/README.md`, `tests/evidence/README.md`, `tests/m1-worker.test.mjs`.
New: `docs/security-reviews/capacity.md`, the three `tests/browser/*capacity*`
files listed above, and `tests/evidence/preview-capacity.json`.
Unrelated pre-existing untracked `tool.md` is preserved untouched; do not stage
or delete it automatically. Ignored dist contains the final tested preview.

Worktree HEADs unchanged: main9594f25; integratorad9c6da; frontend7d1fdcf;
auditor7d1fdcf; parser1cadd93; tester3ff0663. Integrator/frontend/parser worktrees
are clean. Auditor has its pre-existing untracked HANDOFF.md. Tester's older
worktree retains the following uncommitted files; they are historical submissions
already reviewed/copied into main where applicable, not new merge instructions:

```text
 M tests/helpers/m1-corpus.mjs
 M tests/run-m1.mjs
?? HANDOFF.md
?? fixtures/collections/
?? tests/application.test.mjs
?? tests/browser/__pycache__/
?? tests/browser/import-scenario.mjs
?? tests/browser/import-test-plan.md
?? tests/browser/lifecycle-bootstrap.mjs
?? tests/browser/lifecycle-plan.md
?? tests/browser/run-import.py
?? tests/browser/run-lifecycle.py
?? tests/collections.test.mjs
?? tests/evidence/collections-verification.json
?? tests/evidence/lifecycle-browser.json
?? tests/fixtures/__pycache__/
```

New delegated work in this continuation was made directly in main with explicit
non-overlapping ownership. No branch merge is needed to recover these changes.
Preserve all other worktree files/caches; do not reset or merge old branches blindly.

## Collection/lifecycle checkpoint — 2026-11-16

User authorized continuing from the packaged preview. Shared policy10f170d bumps
contract to v3 with provenance.inferred and independent emitted group/tab caps.
Reviewed parser1cadd93 is merged: savedGroups, windows.groups, _closedWindows.groups,
windows.closedGroups and _closedWindows.closedGroups. Strict per-window IDs,
actual source paths and stable occurrence keys; inferred groups preserve orphan/
ambiguous references once, without fanout or arbitrary metadata selection.
Direct+embedded copies remain separate warned candidates; lifecycle stays unknown.
Policy: docs/collection-adapter-policy.md. Source audit:
docs/security-reviews/collections-lifecycle.md (exact final hashes).

Real lifecycle/integrity bug fixed in d0052c4: an old settled operation observer
could overwrite a newer operation in the same import. src/app/controller.ts now
guards progress/final/error handlers with a separate run token. Independent
before/after reproductions and restore/retry regression tests verify it while
current settled ownership updates remain visible.

Main full check PASSED187, zero skips: probe8, fixture4, parser60, worker10,
restore22, security42, collections18, application23. Log:
/tmp/group-rescue-collections-check-main-20261116.log.
Actual Firefox147.0.4 build20260213221455 Linux headless:
- document-lifecycle.json:31 checks pass (Clear/reload/close during held real
  worker results and fulfilled native window/tab responses, fresh authority,
  retained native IDs, no automatic continuation).
- collections-preview.json:18 checks pass (all5collections+inferred labels via
  real file/worker/UI, archived compressed selected-subset restoration in the
  separate temporary test clone).
Reports in tests/evidence/ have exact package/harness hashes, verified against
final files. No active owned Firefox/server process remains. Initial lifecycle
runner had protocol-wrapper parsing errors; fixed harness, no app workaround or
weakened assertions. One browser owner at a time is essential; future agents
produce scripts, architect executes unless a single explicit owner is established.

New collection fixture is HAND-AUTHORED synthetic, not a new native capture.
Broader historical input/build/platform coverage and max-capacity measurement
remain unfinished. The strict grouping race remains an actual release blocker;
normal preview still restoreAllowed:false and permissions[]. No user scope
waiver, push, signing or publication. Preview instructions now include collections
fixture and inferred-group behavior. Unrelated untracked tool.md appeared during
work: deliberately untouched/uncommitted; preserve it.

Specialist tests were integrated by explicit reviewed file copy because the old
tester branch predates main's app/browser files (avoids add/add conflicts). Worker
worktrees/artifacts/HANDOFF/cache preserved; no reset/discard. Final tester list:
4fixtures/collections files, collections.test, M1corpus, runM1, application.test,
3lifecycle harness files, 3updated import harness files, unit evidence. Existing
two malformed window corpus inputs retained in addition to new valid cases.

## Packaged preview checkpoint — 2026-11-15

Later user request authorized continuing implementation. A local preview extension
is now built at dist/manifest.json. New src/app controller/bootstrap/background,
src/types/application.ts and src/ui implement file import, preview, search,
individual selection, container consent, progress/results, cancellation and Clear.
Normal bootstrap hardcodes restoreAllowed:false, manifest permissions[]; no URL,
storage or UI bypass. A separate test-only clone can restore in a disposable
profile; that capability is not written into the shipped package.

Full npm run check passed 165 cases: previous 144 plus 21 application lifecycle
checks. Independent app/UI security review has no new confirmed blocker:
docs/security-reviews/preview-app.md. Exact source hashes identify reviewed bytes.

Actual Firefox 147.0.4 build20260213221455 Linux headless passed 15 packaged-import
checks, using real local File input + packaged module worker/CSP + preview UI.
The isolated test clone restored selected ordinals0,2,3, distinct duplicates,
order/metadata/discarded tabs, unchanged ordinary sentinels, Clear retention and
bounded activation loading. Results/screenshot:
tests/evidence/packaged-import-preview.{json,png}.
Harness: tests/browser/run-import.py + import-scenario.mjs; test plan alongside.
Reproduce with a NEW output directory; fixture port43119 must be free.
All disposable processes from final run exited/cleaned up.

Initial harness observers incorrectly assumed lazy tabs had browsingContext or
linkedPanel IDs; corrected with optional context handling and distinct actual
tab DOM identities plus unique public ledger IDs. No app workaround or weakened
duplicate requirement. Only the corrected final run is reported as passing.

Restore remains OFF in normal build; strict isolation race is unresolved and
no scope relaxation was approved. Other group collections, broader lifecycle/
platform coverage and capacity measurements remain. See docs/preview-testing.md
for how to load/test preview, docs/m1-integration-status.md for exact gate status.
No push, signing, publishing or installation in the user's regular Firefox.

## Current resumed checkpoint — 2026-11-15

The user explicitly resumed work; the historical safe-stop instructions below
were superseded for this continuation. All four specialist app tasks were told.
Main now integrates reviewed parser04808df, restorerad9c6da and test submission
3ff0663. Contract-v2 decisions are committed350fa2a. No push/release was performed.

Both original medium security findings are fixed and independently re-reviewed;
see docs/security-reviews/m1-v2.md for exact source hashes and findings. Required
sourceContext prevents silent invalid-container fallback; global JSON values,
members, windows and diagnostics have caps. Independent tests preserve both
exploits and exact bounds, including500k malformed windows and unknown padding.

Main `npm run check` PASSED after integration: strict typecheck/build,136 M1
checks(4 fixture+58 parser+10 Node-worker+22 controller+42 security), plus8 probe
checks, zero skips. Initial sandbox subprocess restrictions caused a failed
attempt; the full rerun outside that restriction exited0. Log preserved at
/tmp/group-rescue-main-check-20261115.log. `check` now builds before tests and
requires implementations so missing modules cannot create false success.

M1 remains INCOMPLETE: actual packaged Firefox worker/CSP loading, full
backup→preview→selection→restoration, lifecycle/platform coverage and isolation
remain open. No new browser run during resumed integration. The old actual
isolationFAIL evidence stays checked in. Current API investigation in
src/restore/isolation-api-options.md found no complete prevention sequence.

Architect asked the user whether to retain strict isolation as a release blocker
or explicitly accept a weaker best-effort policy/interaction restriction.
NO ANSWER RECEIVED at this checkpoint; strict requirement remains in force.
Do not interpret integration of experimental source as approval for release or
weaker guarantees. Next action depends on that scope decision for restoration;
packaging/lifecycle validation remains independently unfinished.

Specialists' local pre-resume handoffs were preserved in /tmp when merging the
now-tracked main handoff; no artifacts discarded. Tester kept its local handoff
and generated pycache untracked; pycache is now ignored in main. Source branch
submissions are complete; always inventory worktrees before continuing.

## Historical safe-stop checkpoint

Checkpoint: 2026-11-13. User requested a safe stop due to usage limits.
Do not resume implementation automatically. No merges, pushes, installs, resets,
or discarded changes were performed during shutdown. Specialists were sent explicit
stop/checkpoint requests. Recheck their status before any future work.

## Goal and ownership

Firefox-only TypeScript extension: locally read user-selected session backups,
preview native groups and individual tabs, reconstruct selected HTTP(S) occurrences
as an OPEN native group in a NEW window. Preserve supported metadata/order and
never modify unrelated windows. Do not promise original saved-group registry,
history/forms/authentication, cross-profile container identities or encrypted input.

Read AGENTS.md, docs/architecture-execution-plan.md,
docs/m0-contract-semantics.md and docs/m0-acceptance-criteria.md first.
Architect/main owns src/types/, orchestration, root build/manifest and integration.
Specialists own src/session/, src/restore/, src/ui/, or tests/ + fixtures/;
security auditor is read-only. Avoid overlapping edits and do not revert others.
No working UI or packaged end-to-end recovery extension exists yet.

## Git checkpoint

Main directory: /home/riccardo/project, branch master.

| Commit | Meaning |
| --- | --- |
| 7d1fdcf | Initial research/architecture baseline |
| 506f070 | M0 contracts, strict TypeScript build/test setup, acceptance criteria (message: first commit) |
| adc624c | Latest master: terminal cancellation policy and getSnapshot accessor |
| 357149e | Separate agents/session_parser implementation; NOT merged, security hold |

Worktrees under /home/riccardo/project/.worktrees/ (ignored by main Git):

| Directory/branch | HEAD at checkpoint | State |
| --- | --- | --- |
| session_parser / agents/session_parser | 357149e | Clean; committed parser awaiting fixes/review |
| firefox_integrator / agents/firefox_integrator | adc624c | Untracked src/restore implementation, not submitted/merged |
| test_engineer / agents/test_engineer | 506f070 | Untracked M1 fixtures/test suite; M0 merged INTO this branch only |
| security_auditor / agents/security_auditor | 7d1fdcf | Clean, read-only review of other worktrees |
| frontend / agents/frontend | 7d1fdcf | Clean, no implementation |

Main was clean before this handoff; HANDOFF.md is intentionally uncommitted.
No frontend, parser, restorer or M1-test submission has merged into master.
No merge conflicts observed. Old untracked test-engineer M0 copies were preserved
by that agent under /tmp/group-rescue-m0-copies-1ik5r_bw before its M0 fast-forward.
There is also a show-current branch at 506f070; do not infer it is new work.

## Completed work and evidence boundary

M0 implemented and reviewed by parser/integrator/security roles:
- src/types/recovery.ts: collection provenance, occurrence keys, parse outcomes,
  consent/selection, immutable plans, operation ledger, metadata stages, ownership,
  cancellation, revision-checked retry, clear and getSnapshot contracts.
- src/types/limits.ts: provisional byte/count/depth/time budgets.
- package.json + lockfile: TypeScript 7.0.2; Node 22+; strict compiler configuration.
- npm run check = typecheck + original/characterization Node tests + TS build.
- Six original probe tests and two known-defect characterizations pass.
- docs/m0-* record acceptance and lifecycle semantics; README has commands.
M0 check/build passed on Node 22.22.0, npm 10.9.4. Latest contract-only typecheck
passed after accessor addition. No new tests were launched for the safe stop.

Parser 357149e contains ONLY src/session/: decoder, scanner, savedGroups adapter,
worker/supervisor, exports, README. Production entry WorkerRecoveryParser, with
parse(bytes, limits, signal?) and parseFile(blob, limits, signal?). parseSession is
synchronous test/worker core, not a production page entry point.
Keep compiled dist/session/ module paths intact; parser.js resolves worker.js via
new URL('./worker.js', import.meta.url). Actual packaged Firefox module-worker/CSP
loading remains untested. No parser browser test claimed.

Parser-agent reports: npm check, 53 independent cases at its checkpoint, 17 Node
worker-bridge scenarios, 120 valid + 4,000 corrupt LZ4 differential cases.
Later tester/auditor reports 56 parser +10 Node-worker cases passing. Passing these
checks did NOT cover the two newly discovered security regressions below.

Test engineer captured a sanitized real native Firefox saved-group fixture,
Firefox 147.0.4 build 20260213221455 Linux, with JSON/LZ4/provenance/hashes.
Uncommitted tests/evidence/m1-verification.json records 4 fixture +56 parser
+10 worker +21 restorer passing tests, source/compiled hashes and exact module
paths. The report references an older uncommitted restorer build (HEAD 506f070
when captured); do not treat its revision alone as the implemented source hash.
Do not equate Node worker tests or capture with packaged backup recovery.

Integrator implemented getSnapshot and retained onProgress beyond settlement;
clears attempt AbortSignal on settlement, observer on retry replacement/clear.
Its README describes validation, scoped mutation, ledger, retry and limitations.
Actual temporary extension smoke tests used Firefox 147.0.4 Linux headless:
ordinary restoration/group metadata/order/duplicates/discarded tabs succeeded;
corrected middle-create retry reapplied collapse after insertion expanded group.
Source hashes and runner must accompany browser claims. These are controller-only
runs, not backup-to-preview-to-selected-group acceptance.

## BLOCKERS / bugs — must not be waived

1. MEDIUM parser security: malformed source container metadata loses identity.
   src/session/parse.ts drops e.g. userContextId:'4' but retains HTTP eligibility;
   current integrator then accepts default context with no acknowledgement.
   Also test null/negative/fractional/other invalid representations. Preserve URL
   and occurrence, explicitly represent invalid/unknown context and fail closed.
   Architect has NOT selected a contract change. Parser proposed preferred new
   invalid-context eligibility (with independent restoration rejection), or a
   conservative existing invalid-history error pending contract design. Absence
   and numeric zero retain native default-context semantics. DO NOT silently
   infer default from malformed metadata.

2. MEDIUM parser security: uncapped window/node/diagnostic amplification.
   scan.ts counts groups/tabs/history but not windows/other nodes or diagnostics.
   Repro 500,000 null windows +one saved group/tab/history, all three counts set1:
   2,500,218-byte input -> partial +500k diagnostics. Auditor measured core278ms,
   +88MiB heap, structuredClone868ms, RSS303MiB in Node. Not browser guarantees.
   Need pre-JSON total-node/member/window limits and bounded result/diagnostic
   accumulation; no silent truncation. Parser suggests explicit maxWindows and
   maxDiagnostics fields; auditor additionally recommends general node/member
   budget. NO shared budget decision or fix has been made yet.
   Reproduction: /tmp/group-rescue-security-parser-review.mjs.
   Parser commit357149e MUST remain on integration hold until both fixes and
   independent regressions pass and security re-review is complete.

3. BLOCKING product isolation violation, demonstrated in actual controller.
   Move a created tab into a sentinel after final ownership query but before
   native grouping: Firefox reclaims it into destination. Controller reports
   conflict after effects; cannot revoke them. No atomic expected-window guard
   exists in these public calls. Event/query reconciliation is mitigation, not
   a proof. Do not compensate with automatic moves or weaken the requirement.
   A concrete architectural/scope decision with user may be necessary. M1 and
   product completion are NOT accepted. Metadata has analogous ownership race.

4. Anchor loss can cause Firefox to activate/load a recovered tab. Controller
   stops and reports conflict; no unloaded guarantee after user removes anchor.
   Browser observation included recovered endpoint and favicon requests.

5. Settled revisions: original contract lacked latest-snapshot retrieval.
   RESOLVED IN CONTRACT adc624c with getSnapshot(operationId), implemented in
   uncommitted restorer; tests still need final evidence against exact source.

Known old JavaScript probe defects remain intentionally characterized: misses
final-create cancellation, keeps trying after destination loss. Production rules
are stronger; probe tests are not production acceptance oracles.

## Architectural decisions already made

- Only HTTP/HTTPS via runtime URL parsing, independent of parser eligibility.
- Source occurrences retain duplicates and source order; no URL/ID deduplication.
- Collection path is fact; windows does not prove open-window lifecycle.
- Controller owns immutable plans/ledgers; retry never accepts UI browser IDs.
- restore/retry share exclusive lock; stale/running/unknown commands reject.
- Cancellation is terminal for the whole operation in v1: ALL retries reject,
  partial effects/history retained; no implicit replacement operation.
- Clear blocks commands, cancels/drains in-flight bookkeeping, invalidates plans
  and retry authority, releases imported references; no browser cleanup/secure erase.
- getSnapshot returns detached readonly latest controller-known state including
  settled events, undefined if unknown/cleared. No browser mutation; retry still
  reconciles and locks. Integrator rejects accessor during clear.
- onProgress retained until retry replacement/clear is integrator policy to
  reconcile with shared docs later; attempt AbortSignal released at settlement.
- A page owns in-memory operation. Page reload/close loses retry authority;
  retain created browser state, no crash-resume/exactly-once promise.
- Parser rejects duplicate JSON member names (including escaped equivalents),
  documented conservative compatibility policy preventing silent overwrites.
- No raw backup persistence, telemetry, remote favicons/previews or raw errors
  in diagnostics. Actual production manifest/UI remain to be built.

## Uncommitted files at shutdown (preserve all)

Main: HANDOFF.md only (created by this checkpoint).
Integrator, all untracked:
- src/restore/README.md
- src/restore/firefox-api.ts
- src/restore/group-restorer.ts
- src/restore/index.ts
- src/restore/plan.ts

Test engineer, all untracked at inventory:
- fixtures/m1/{provenance.json,saved-group.expected.json,saved-group.json,saved-group.jsonlz4}
- tests/browser/{controller-smoke.mjs,run-controller.py}
- tests/evidence/m1-verification.json
- tests/fixtures/{capture-saved-group.js,capture-saved-group.py,decode-reference.mjs,
  differential-lz4.py,m1-scenario.json,reference-vectors.mjs,verify-lz4.py}
- tests/fixtures/__pycache__/capture-saved-group.cpython-314.pyc (generated;
  deliberately preserved; review exclusion later, do not include blindly in commit)
- tests/helpers/{firefox-fake.mjs,m1-corpus.mjs,m1-oracles.mjs,node-worker-bridge.mjs}
- tests/{m1-fixtures.test.mjs,m1-parser.test.mjs,m1-restore.test.mjs,
  m1-worker.test.mjs,run-m1.mjs}
Parser, auditor, frontend: clean at inventory. Re-run status for late checkpoint
notes/files from specialists; their stop acknowledgements may arrive asynchronously.
Ignored dist/ and node_modules/ exist in development worktrees, not submissions.

## Evidence and temporary files

Temporary files are not durable commits; preserve/review relevant synthetic
runners/results into tester-owned paths before relying on them in a future session.
- /tmp/group-rescue-controller-kgkz7y4k/results.json — initial controller run/race
- /tmp/group-rescue-controller-kfrhkq1_/results.json — corrected collapse retry run
- /tmp/group-rescue-security-parser-review.mjs — auditor reproduction
- /tmp/group-rescue-parser-check.mjs — original Node worker bridge checks
- /tmp/group-rescue-parser-budget-check.mjs — provisional synthetic budget timing
- /tmp/group-rescue-lz4-reference-check.py — seeds1/4, 120valid/4000corrupt cases
- tests/fixtures/differential-lz4.py etc. in tester worktree preserve related logic.
No active root-owned browser/build session is known; process listing in the tool
sandbox is not host-wide. Ask specialists' checkpoints/check disposable process
ownership before terminating anything. Never kill the user's regular Firefox.

## Resume sequence (after user authorizes continuation)

1. Read this file and AGENTS.md. Inventory main and ALL worktrees before edits.
2. Read specialist stop/checkpoint replies and any local handoff notes.
3. Decide shared contract/policy for malformed context and node/window/diagnostic
   budgets FIRST; coordinate signatures and tests without overlapping edits.
4. Have parser fix src/session; tester adds independent exploit regressions;
   auditor re-reviews. Keep parser unmerged until blockers pass.
5. Review uncommitted restoration and test submissions, exact source fingerprints,
   accessor behavior, cancellation, collapse retry and race evidence. Do not mark
   isolation passed merely because a known-defect characterization passes.
6. Resolve isolation architecture/scope with concrete options; do not silently
   relax the user's requirement. Integrate only reviewed work when authorized.
7. Assemble manifest/full extension page and packaged module worker, connect
   import/preview/selection. Real end-to-end browser M1 and lifecycle remain pending.
8. Full collection adapters/UI/hardening/security re-review/compatibility/release
   are later milestones, not completed here.

Future verification commands (NOT rerun during safe stop):
Main: npm run check (only foundation/probe suites until integration).
Tester worktree with separately built implementation modules:
GROUP_RESCUE_PARSER_MODULE=/home/riccardo/project/.worktrees/session_parser/dist/session/index.js GROUP_RESCUE_RESTORER_MODULE=/home/riccardo/project/.worktrees/firefox_integrator/dist/restore/index.js node tests/run-m1.mjs --require-implementations --report tests/evidence/m1-verification.json
Inspect runner/browser harness args before launching; use disposable profiles only.
A passing historical report is not a current-source or browser acceptance guarantee.

## Existing app-task IDs (optional coordination, no new tasks during stop)

Architect: 01a1d675-787c-73e2-83b6-1038b345b840
Parser: 01a1d68c-5f67-7890-9978-9f274516fd7f
Integrator: 01a1d68d-442f-7903-9348-4f4573a4d5a0
Tester: 01a1d688-fda7-7713-b5ed-ea9b2ba57eb4
Auditor: 01a1d686-887e-7342-9289-c8cb1ae0f022

## Late checkpoint updates

- Parser acknowledged stopped, clean at357149e, no running processes.
- Integrator created its own untracked .worktrees/firefox_integrator/HANDOFF.md;
  include this in the uncommitted inventory above. It records 22/22 independent
  restorer checks (including accessor), corrected browser retry evidence and
  confirms both of its disposable Firefox runs were terminated by their runners.
- Tester reported preserving seeded 4,120-case differential checks and implementing
  security regressions; these may be incomplete/failing and must not be weakened.
  It had a durable browser run in progress when the stop request arrived. Stop
  instruction reiterated: finish output preservation/own disposable shutdown only,
  no new regressions/tasks/commits. Await final tester checkpoint for run path/state.
- Auditor's final read-only findings are fully recorded above; no source edits.
- No implementation commit/merge was made by architect during this safe stop.
- Auditor confirmed stopped with no running processes. Its sole new untracked file
  is .worktrees/security_auditor/HANDOFF.md (exact cases and evidence). Add it to
  inventory. Extra evidence: /tmp/group-rescue-security-357149e/. Auditor recommends
  a general pre-JSON node/value budget in addition to diagnostics caps; windows
  caps alone leave unknown-property object arrays uncounted.
- Integrator confirmed stopped: HEAD adc624c, six untracked files including its
  handoff, no implementation commit, no intentionally running processes.

## Final tester stop acknowledgement

Tester CONFIRMED STOPPED: agents/test_engineer HEAD506f070; no M1 commit,
no tracked edits/conflicts, no pending tool/process. All its own Firefox/server
processes cleaned up. It created .worktrees/test_engineer/HANDOFF.md with full
30-file untracked inventory and resume commands. Read that local handoff first.
Additional preserved files beyond the earlier inventory include:
- tests/evidence/m1-controller-browser.json: actual durable runner results;
  all10 non-race gates pass, isolation FAIL/race reproduced, runner exit1.
- tests/evidence/integrator-* initial/corrected browser reports and scratch scripts.
Latest direct checks reported: restorer22/22, worker10/10, differential4120/4120.
Aggregate report91pass predates two newer JSON cases and snapshot test; stale
report explicitly documented, not current comprehensive acceptance evidence.
Malformed-context/diagnostic security regressions were NOT added before stopping.
Contractadc624c NOT merged into tester branch. All active implementation/review
specialists have now acknowledged safe stop. No further implementation authorized
by this checkpoint. All changes preserved, no shutdown merges/pushes/installs.

## Resumed — 2026-11-15

The user explicitly resumed work and requested notifying the specialists. The safe
stop instructions above are historical; current authorized work continues without
resetting/discarding saved artifacts. All four app-task specialists were notified.
Master was a2f5552 (user committed this handoff); worktree source remains preserved.

Architect decision: contract v2 adds required sourceContext discriminator and
invalid-context eligibility; malformed context must remain visible and fail closed
in both parser and planner. New global maxJsonValues=2,000,000,
maxJsonMembers=1,000,000, maxWindows=2,000 and maxDiagnostics=10,000 supplement byte,
depth/domain/time limits. See updated contract semantics for exact enforcement.
Parser + integrator implement in their exclusive source areas; tester adds
independent regression coverage; auditor rechecks fixes. No old finding is closed
by a specification change. The isolation violation remains a product blocker;
integrator is researching alternate public API sequences without weakening scope.
