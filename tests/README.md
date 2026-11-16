# Group Rescue verification

The assembled preview also runs `tests/application.test.mjs` (23 controller
lifecycle/gate cases) through `npm run check`. For the actual packaged Firefox
file-input/worker/UI test, see [the import test plan](browser/import-test-plan.md)
and [the resulting evidence](evidence/packaged-import-preview.json). The ordinary
extension stays restore-off; the test-only clone is never shipped in dist.

For large-import preview, see the [capacity test plan](browser/capacity-test-plan.md)
and [16-check actual Firefox report](evidence/preview-capacity.json). It exercises
the production file/reader/worker/UI path at the default group/tab/history count
limits, plus pagination, long display strings and pending cancellation. This
single synthetic workload does not establish browser heap or universal capacity
guarantees. The current full `npm run check` passes 197 checks, zero skips.

Tests own independent fixture expectations and failure injection. Production
source stays in its specialist worktree until the architect integrates it.
Baseline probe tests characterize a JavaScript experiment; they do not certify
the production restoration controller.

## Run the M1 suite

Use Node.js 22 or later. After the production modules have been built in the same
checkout:

```sh
node tests/run-m1.mjs --require-implementations --report /tmp/m1-verification.json
```

Before integration, point to separately built modules instead of copying source:

```sh
GROUP_RESCUE_PARSER_MODULE=/absolute/parser-worktree/dist/session/index.js GROUP_RESCUE_RESTORER_MODULE=/absolute/integrator-worktree/dist/restore/index.js node tests/run-m1.mjs --require-implementations --report /tmp/m1-verification.json
```

Parser exports are `parseSession(bytes, limits, signal?)` and
`WorkerRecoveryParser({workerFactory?})`; the restorer exports
`createGroupRestorer(api)`. An explicitly configured bad module path fails import.
Without implementations, ordinary suite invocation reports skipped acceptance
checks; `--require-implementations` rejects missing modules or skipped checks.
Fixture integrity can be checked alone with `node tests/m1-fixtures.test.mjs`.

The runner executes test files directly and checks their TAP counts, exit status
and subprocess errors. On the development host, sandboxed Node subprocesses
returned EPERM while `node --test` showed only a file-level pass. Empty or
file-only output is not evidence that the assertions ran. Run outside that
restriction if necessary; do not weaken the runner to ignore it.

The report records source, compiled module and contract hashes alongside test
counts. Inspect its date and hashes before using a stored report as current
evidence. Tests and specialist implementations can change independently.

## Layers and coverage

| Suite | Verifies | Evidence limit |
| --- | --- | --- |
| `m1-fixtures.test.mjs` | Provenance/hashes, sanitization, independent occurrence and selection expectations | Archive integrity only |
| `m1-parser.test.mjs` | Compression/UTF-8/JSON classification, history, duplicate occurrences, URLs, malformed siblings and limits | Synchronous test core; not supervised interruption |
| `m1-worker.test.mjs` | Actual compiled worker with Node transport, caller-buffer ownership, preflight, deadlines, cancellation, late results and failures | Node transport does not prove Firefox CSP, module URLs or packaging |
| `m1-restore.test.mjs` | Strict stateful public-API fake, selection/consent, metadata, cancellation, losses, retry, ambiguous effects, locking, clear and snapshot authority | Deterministic mock evidence; not atomic browser isolation |
| `m1-security.test.mjs` | Contract v2 invalid-context parse→plan/forgery checks, pre-graph global structure/window bounds and global diagnostic capacity | Independent regressions for the two ingestion findings; not browser memory benchmarks |

Contract v2 is defined at architect revision `350fa2a`. Each normalized tab has
explicit `sourceContext`; malformed identities retain recoverable URL/title but
are ineligible even with generic consent. Tests set independent small numerical
budgets for exact boundary checks, count unknown data, combine both window
collections and require one terminal limit diagnostic instead of truncated
partial output. A separate generated 500,000-window fixture reproduces the
diagnostic-amplification finding; large input arrays are generated on demand,
not stored as a multi-megabyte archive. The test observes whether whole-input
`JSON.parse` was called when pre-graph limits should reject it. Decoding an
individual string key is allowed by this observation.

Fixture encoding checks use an independent decoder:

```sh
python3 tests/fixtures/verify-lz4.py
GROUP_RESCUE_PARSER_MODULE=/absolute/parser-worktree/dist/session/index.js python3 tests/fixtures/differential-lz4.py
```

These optional checks require Python 3 and system `liblz4`. The differential
generator uses fixed seeds: 120 valid compressed blocks and 4,000 mutated/random
blocks. It compares acceptance and exact output, with an explicit expanded-size
bound. The generator and driver are checked in; they do not depend on `/tmp`
artifacts or a preceding successful run.

## Actual controller browser checks

Use a new output directory on every run:

```sh
python3 tests/browser/run-controller.py --dist /absolute/integrator-worktree/dist --output /tmp/group-rescue-browser-new-run
```

The runner needs headless Firefox, Python 3 and local sockets. It creates a
disposable profile, verifies its identity, packages the compiled controller into
a test extension, creates two sentinel windows with pinned and grouped tabs,
and instruments a local HTTP server. Its extension requests only `tabGroups`;
privileged Marionette access belongs exclusively to test setup/observation.
It terminates only its own process/server and removes its temporary profile.

The browser checks ordinary restoration, duplicate occurrence order, metadata,
discarded tabs, sentinel preservation, native failed-middle retry/order, anchor
loss, bounded loading before/after activation and the ownership-query/mutation
race. Default exit status is nonzero when any acceptance check fails. Explicit
`--characterize-race` mode may successfully reproduce the known defect while
`acceptancePassed` remains false; that is not an isolation pass.

Results are synthetic and collected through a test-only extension result URL.
This transport is not suitable for production imported data. The runner never
installs into the user's regular browser profile.

## Preserved browser failure

`evidence/m1-controller-browser.json` records an actual Firefox 147.0.4 build
20260213221455 Linux headless run. Ten non-race checks passed. **Isolation failed**:
moving a tab into a sentinel after the last ownership query and before native
grouping allowed Firefox to reclaim it. The result contains the intermediate
sentinel state and the tab's final destination. Reporting a conflict afterward
does not undo that mutation. The default browser runner exited 1.

`evidence/integrator-controller-initial.json` and
`evidence/integrator-controller-corrected.json` preserve delegated observations.
The initial native retry exposed collapse being expanded on insertion; the
corrected run verified reapplication. The `integrator-scratch-*` scripts are
archival handoff material with hardcoded paths. Use the durable configurable
runner above for new evidence.

The historical `evidence/m1-verification.json` predates later tests; its recorded
91 passing assertions must not be presented as validation of an altered tree.
New reports should retain their own dates and fingerprints.

The resumed contract v2 run is `evidence/m1-v2-verification.json`: 136 tests
passed with no skips against parser `04808df` and restorer `ad9c6da`, including
42 security checks. Source/build/test/fixture fingerprints are recorded. The
separate `m1-v2-lz4-reference.json` records 10 reference vectors and 4,120 seeded
differential checks. See [the evidence index](evidence/README.md) for their scope.

M1 is not accepted by these reports. The actual packaged
backup→worker→preview→selection→restoration workflow, page teardown, wider build
matrix and the isolation design remain separate acceptance gates.
