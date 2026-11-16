# Verification evidence

Reports describe specific source bytes and environments. A passing mock/core
suite does not establish browser isolation or completion of M1.

| Artifact | Result | Scope |
| --- | --- | --- |
| `m1-v2-verification.json` | 136 passed, zero skipped; implementation fingerprints unchanged during execution | Contract v2: fixture 4, synchronous parser 58, Node worker 10, mocked restorer 22, security 42 |
| `m1-v2-lz4-reference.json` | 10 archive/encoding vectors and 4,120 seeded differential comparisons passed | System liblz4 compared with exact output/acceptance; generated unit inputs, not browser evidence |
| `m1-verification.json` | Historical 91 passing checks | Earlier contract v1 run; superseded for current test coverage |
| `m1-controller-browser.json` | Ten ordinary checks passed; **isolation failed** | Actual disposable Firefox 147.0.4 build 20260213221455 Linux headless controller test extension |
| `integrator-controller-initial.json` | Historical native observations, including retry collapse conflict and isolation failure | Delegated controller experiment |
| `integrator-controller-corrected.json` | Native retry fixed; isolation still failed | Delegated corrected controller experiment |
| `packaged-import-preview.json` | 15 packaged-browser checks passed | Actual permission-free preview with real worker/file input; separate disposable test-only clone restores selected subset; isolation remains blocked |
| `packaged-import-preview.png` | Screenshot from the same run | Ordinary preview UI with synthetic fixture, default restore gate closed |
| `collections-verification.json` | 156 component checks, zero skips | Extended parser and all five collection locations, before the integrated application suite |
| `collections-preview.json` | 18 actual Firefox checks passed | All collection/inferred labels through real preview/worker, plus isolated saved-group subset restoration |
| `document-lifecycle.json` | 31 actual Firefox checks passed | Clear/reload/close with explicit test-only response holds; created state retained, fresh authority on reopen |
| `preview-capacity.json` | 16 actual Firefox checks passed | Production import at 2,000 groups / 20,000 tabs / 200,000 histories; bounded initial DOM, long-string search, limit rejection and pending cancellation |

The v2 aggregate report identifies parser commit `04808df` and restorer commit
`ad9c6da`, plus hashes for compiled modules, TypeScript source, shared contracts,
test source and fixture inputs. It was run with both implementations required.
The runner rejects missing/empty TAP output, failures/cancellation and changed
implementation fingerprints. Use the report's full hashes when comparing builds;
commit IDs alone cannot describe an uncommitted build.

Contract v2 security checks explicitly cover malformed native contexts, independent
planner validation, large malformed-window input, pre-JSON values/members/windows
limits, and diagnostic capacity across root/group/tab output. These are tests of
the agreed safety rules, not benchmarks or browser memory-capacity guarantees.

The browser report remains historical after the v2 planner/scanner changes.
It is retained as an honest reproduction of a product blocker: native grouping
can reclaim a tab that was moved to another window between ownership query and
mutation. A conflict reported afterward does not reverse that mutation. No new
browser run or packaged backup importer/preview/selection acceptance is claimed
by the v2 reports.

The later packaged preview report DOES exercise the real import/preview/selection
flow on Firefox 147.0.4 build 20260213221455 Linux headless. It records exact
package/harness hashes and distinguishes the shipped permission-free, restore-off
bootstrap from a separate temporary test-only restore-on clone. It proves an
ordinary integrated recovery scenario in that isolated clone, not resolution of
the separately reproduced arbitrary-concurrent-move isolation failure. Bounded
local HTTP observations do not establish a universal no-network guarantee.

`integrator-scratch-controller-smoke.py` and `.mjs` are preserved handoff scripts
with hardcoded paths. They are archival material; use the configurable
`tests/browser/run-controller.py` for future runs. The current browser harness
accepts v2 normalized records; its historical reports retain the actual hashes
of the earlier code that ran.

The collection/lifecycle reports use Firefox147.0.4 build20260213221455 Linux
headless and record exact package/harness hashes. The multi-collection fixture
is explicitly synthetic; no new historical-layout native capture is implied.
Lifecycle native effects were already fulfilled before test wrappers held their
responses. The observer owns no controller/continuation. These are bounded
teardown observations, not a claim of parent-side pre-effect cancellation,
crash-resume, secure erasure or proof of OS worker shutdown. (Superseded: restore
is now enabled under the 2026-11-16 detect-stop-report decision; see below.)

The capacity report covers final UI/parser changes on the same Firefox build.
Fixtures are generated plain JSON, not captured or compressed backups. Input,
package and harness hashes are recorded. Timer gaps describe scheduling for this
workload only; sampled summed process RSS counts shared pages more than once
and is not unique memory or a JavaScript heap bound. Native-reader unit evidence
is separate from the timed browser interruption observations.

## Restore enabled — detect-stop-report (2026-11-16)

`packaged-recovery.json`: `run-import.py` against the shipped package
(permissions `["tabGroups"]`, gate true), Firefox 147.0.4 build 20260213221455
Linux headless. 21 checks pass: preview/markup/collections/inferred, ordinary
recovery (order, duplicates, metadata, discarded until activation, sentinels
unchanged), and an anchor-removal interference recovery that settled
`conflicted`, reported never-requested tabs as not attempted, created no
replacement anchor and left every pre-existing window unchanged. Passed in four
consecutive runs as the build evolved (not-attempted reporting, then the
security-review wording fix); this file is from the final package. It does not cover a move inside the
final-query/native-group window, which remains possible and is disclosed.

`capacity-restore-enabled.json`: `run-capacity.py` rerun on the same package
after the gate/UI change; all checks pass. The earlier `preview-capacity.json`
describes the preview-only package and is retained unchanged.

`lifecycle-restore-enabled.json`: `run-lifecycle.py` rerun on the final
restore-enabled package; all checks pass.

## Interference stages through the shipped package (P2, P1)

`interference-restore-enabled.json`: `run-interference.py`, 5 runs x 7 stages, a fresh
disposable Firefox 147.0.4 (build 20260213221455, Linux headless) per stage, shipped
package unchanged (hash-checked), real UI click. Every watcher hit its window
(35/35). Anchor removal, group moved to sentinel-0 (`adoptTabGroup`) and first
recovered tab pinned all settled `conflicted` with the conflict notice; rows never
requested read "not attempted (recovery stopped)" at row level; no pre-existing
tab, group or pin changed (a moved recovered group is the only addition). The pinned
tab stayed pinned (no later `tabs.group` ran). Anchor navigation to a harness-served
URL was NOT detected in 5/5 runs (status `complete`, group intact): P1 is confirmed
for `tabGroups`-only permission. The `-after-title`, `-after-color` and
`tab-pinned-before-grouping` variants were also detected in 5/5.

`interference-group-move-sweep.json`: 21 runs moving the recovered group 2 to 35 ms
after it appears. All settled `conflicted`, but in 4/21 (12 and 18 ms delays) the
group title was written onto the already-moved group in sentinel-0 after the move,
so the accepted metadata race does occur in Firefox 147. Pre-existing sentinel
tabs, groups and pinning were unchanged in all runs. Interference is produced by
the harness; this is a characterization, not a proof of isolation, and says nothing
about other platforms. See `tests/browser/interference-test-plan.md`.
