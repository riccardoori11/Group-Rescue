# Local Firefox session parser

Production entry point, after `npm run build`:

```ts
import { WorkerRecoveryParser } from './session/index.js';
import { DEFAULT_PARSE_LIMITS } from './types/limits.js';

const parser = new WorkerRecoveryParser();
const controller = new AbortController();
const result = await parser.parseFile(file, DEFAULT_PARSE_LIMITS, controller.signal);
// Alternatively: parser.parse(bytes, limits, signal).
// controller.abort() aborts this invocation's file read and terminates its worker.
```

`WorkerRecoveryParser(options?: WorkerParserOptions)` implements contract v3
`RecoveryParser`. Each invocation uses a fresh local module worker; it neither
persists imported bytes nor touches browser windows, tabs, storage or the network.
`parseFile(file: Blob, limits: ParseLimits, signal?: AbortSignal)` additionally
checks `file.size` before reading and covers reading with the supervisor deadline.
In Firefox, reading uses native `FileReader`; cancellation and the supervisor
deadline abort a pending read and release its load/error/abort handlers. Reader
success and failure also remove handlers and the internal abort listener. The
supervisor remains authoritative for cancellation/deadline classification.
Only environments without `FileReader` (Node/custom Blob tests) fall back to
`Blob.arrayBuffer()`: that fallback cannot abort the underlying read, and a late
result is ignored after settling. This fallback is not the Firefox resource
guarantee.
Byte input is copied to an exact-sized native Uint8Array for transfer; the caller's
buffer is not detached. Supply the page's cancellation signal when clearing an
import or beginning a replacement import. Concurrent calls are independent.

## Packaging and integration

Keep the emitted `dist/session/` modules together at their relative paths in the
extension package. The default factory constructs
`new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })` from
`parser.js`. The worker imports only packaged local modules. Bundlers must retain
or rewrite this URL and its module dependency graph; no inline/blob/remote worker
or UI-thread fallback is provided. The extension page's policy must permit its
own local module worker. The earlier packaged run documented in
`docs/preview-testing.md` covers the saved-group baseline, not this collection
adapter revision; rerun the actual package after integration.

The optional test seam is
`{ workerFactory: (url: URL) => ParserWorker }`, where `ParserWorker` is the
`onmessage`, `onerror`, `onmessageerror`, `postMessage`, and `terminate` subset of
the Web Worker interface. `parseSession(bytes, limits, signal?)` is the synchronous
worker/test core; do not call it from production page code. It cannot preempt
JSON.parse, allocations, or a blocked event loop. Production deadlines are enforced
by the supervisor from invocation, including reading, worker startup and copying.
The first observed terminal result remains authoritative, and all terminal paths
remove listeners/timers, abort any pending native file read, and terminate the worker.

No shared contracts, fixtures, tests, UI, restorer or production manifest are
changed by this parser submission. The architect must integrate the test engineer's
collection suite, preserve all emitted worker modules (including extract.js and
normalize.js), label inferred records in the UI, and rerun packaged import.
Restoration must independently validate URLs and container consent. All consumers
must build against contract v3; v1 limits/tabs and consumers that hide inferred
provenance are insufficient.

## Supported data and accounting

- Plain strict UTF-8 JSON (a leading UTF-8 BOM is accepted by TextDecoder).
- Exact `mozLz40\0` + little-endian uint32 + raw LZ4, including overlapping
  matches and extended lengths. The advertised output size is checked before
  allocation and every write is bounded. Exact size equality is required; this
  is intentionally stricter than Firefox's advertised-size handling.
- Session envelope `version: ["sessionrestore", 1]`, with a `windows` array.
  All five researched group collections are implemented; see the table below.
- Structural group/tab keys preserve original occurrence identity. Ordinals are
  original zero-based indexes in the containing window or wrapped tab array.
  Duplicate URLs and separate serialized sources remain distinct. Provenance
  lifecycle is `unknown` for both window collections, never inferred from location.
- Group ID/name/color/collapsed and current history title/URL/container ID are
  normalized into fresh contract records. `gray` maps to `grey`; unknown string
  colors stay in `sourceColor` with a warning. Unknown/private fields, icons,
  form data and non-current history do not cross the boundary.
- Every tab has explicit `sourceContext`: an absent native container ID or numeric
  zero means `default`, and a positive safe integer means `container` with that
  `sourceContainerId`. Explicit malformed IDs and unreadable wrapped state mean
  `invalid`, never default. Invalid-context tabs have `invalid-context` eligibility
  even if their current URL is HTTP(S); independently recoverable URL/title are
  retained. Malformed IDs are not coerced or repaired by generic consent.
- An absent history index, or the `null` that Firefox's final shutdown write
  produces from an absent index (warning `null-history-index`), selects the final
  entry. `entries: []` without an index is a Firefox blank tab: a visible
  `missing-url` tab with the non-damaging warning `empty-history`. Explicit zero,
  fractions, negatives, strings and out-of-range indexes produce visible
  `invalid-history` tabs when context is valid. Unsupported/invalid current URLs
  stay visible; no earlier history URL is substituted. Runtime URL parsing with exact http:/https:
  protocol checks controls eligibility.
- Malformed tab candidates remain visible. Non-object group candidates have
  structural diagnostics at their exact original indexes. Valid siblings survive
  as `partial`. Ineligible URL warnings alone permit `ok`; damaged metadata or
  histories produce `partial`. Missing/non-array wrapped group tabs produce a
  visible diagnosed group with no extractable tabs.

| Metadata collection | Tab source |
| --- | --- |
| savedGroups[g] | savedGroups[g].tabs[t].state |
| windows[w].groups[g] | Exact same-window groupId association against windows[w].tabs[t]; own wrapped tabs when present |
| _closedWindows[w].groups[g] | Exact same-window groupId association against _closedWindows[w].tabs[t]; own wrapped tabs when present |
| windows[w].closedGroups[g] | windows[w].closedGroups[g].tabs[t].state |
| _closedWindows[w].closedGroups[g] | _closedWindows[w].closedGroups[g].tabs[t].state |
| (same-window definition, or inferred) | windows[w]/_closedWindows[w]._closedTabs[i].state, by exact state.groupId |
| lastSessionState.* | All of the above under the deferred previous session, path-prefixed |

Firefox 147 evidence, the closed-tab and lastSessionState adapters, and the
collapsing of the shared closed-window/savedGroups record are described in
`firefox147-serialization.md` (adapter `collections/4`). Closed-tab candidates
borrow metadata only from exactly one same-window `groups`/`closedGroups`
definition (key `${definitionPath}::closed-tabs`). Otherwise they are inferred
(key `${firstClosedTabPath}::inferred-group`, sourcePath `…_closedTabs`). Their
collection value is the window association collection, because contract v3 has
no closed-tab collection.

Saved/wrapped groups keep their actual metadata path as group key and provenance
sourcePath; wrapped tab keys/sourcePaths remain the real wrapper paths. A direct
window tab keeps its actual window.tabs[t] path and original window ordinal, with
key `${groupPath}::${tabPath}`. Its diagnostics point to direct entries/index/
userContextId, never an invented `.state` path.

Hydrated group.tabs wrappers can coexist with direct tabs in either window
collection. Direct data stays in the groupPath candidate; a nonempty wrapped
alternative stays in `${groupPath}::wrapped`, with the same real metadata
sourcePath, actual wrapper tab paths, and alternate-source warnings on both.
Wrapped-only data uses groupPath. Sources are never concatenated, URL-deduplicated
or silently substituted when a selected state/history is malformed.

Window associations use per-window Maps with exact nonempty string IDs, indexed
once rather than rescanning tabs for each definition. Equal IDs in other windows
or collections do not join. Missing/ambiguous definitions produce one inferred
group per valid reference within the window. It has `provenance.inferred: true`,
the real window.tabs array as sourcePath, windowOrdinal, an application-authored
fallback title, and no invented color/collapsed metadata. Its key is
`${firstAssociatedTabPath}::inferred-group`; each tab key qualifies that inferred
key and retains the actual tab sourcePath. The sourceGroupId remains data, never
part of generated keys, titles or diagnostic messages.

Conflicting definition paths and orphan/ambiguous reference occurrences receive
explicit diagnostics. Duplicate definitions with associated tabs are consolidated
into this diagnosed inferred candidate, not multiplied into repeated tab copies;
their own wrapped sources, if present, remain separate. Duplicate definitions with
no associated tabs remain diagnosed serialized candidates. Malformed/empty/non-
string references are individually diagnosed without coercion or grouping together
arbitrary values. Ungrouped tabs stay outside recovery groups. Inferred repairs
always make status partial, even when every current URL is eligible.

Traversal order is savedGroups, then each windows record's serialized groups
(wrapped alternatives adjacent), inferred groups in first-tab order, closedGroups,
closed-tab candidates, and then _closedWindows in the same order, then
lastSessionState. After traversal, identical copies of the shared Firefox record
(same ID, metadata and ordered tabs) are collapsed as documented in
firefox147-serialization.md; differing copies always remain separate. In-group tab order always follows its
original source array, independently of metadata definition or checkbox order.

The iterative JSON preflight checks grammar, object/array depth (root 1), and
global serialized candidate counts before JSON.parse constructs the object graph.
It counts groups in saved/window/closed-group arrays, tabs in window tab arrays
and group wrapped-tab arrays, and history entries in their direct/wrapped states.
Eligibility never reduces counts. Candidate arrays count each
element even when null or malformed. Duplicate JSON object members are rejected
as `duplicate-json-member` to avoid silent last-member overwrites. Escaped member
names are decoded before identifying collections or duplicates.

Contract v2 additionally enforces `maxJsonValues` (every value including root,
objects, arrays, primitives and unknown fields), `maxJsonMembers` (every object
member occurrence, before decoding its key or storing it in duplicate-detection
sets), and `maxWindows` (all elements of root windows/_closedWindows arrays,
including malformed candidates). These counters are global across the input.
At the exact boundary the data can still pass; exceeding it returns one safe
limit diagnostic with no groups. Duplicate/escaped member occurrences consume
member capacity before duplicate-member rejection.

`maxDiagnostics` is enforced by a single shared diagnostic factory for all
top-level, group and tab diagnostics, before constructing each diagnostic record.
Overflow discards all accumulated output and returns `limit-exceeded`, empty
groups and one replacement `max-diagnostics` diagnostic. Results are never
silently truncated. The one terminal failure diagnostic replaces earlier output
and is not appended beyond the configured cap. All four new numerical limits
are required positive finite safe integers, validated before file reading or
worker creation along with the original limits.

Contract v3 also applies independent maxGroups/maxTabs counters to every emitted
group/tab, including inferred and alternate candidates, before normalization of
the next output record. Inferred groups do not invent serialized candidates but
consume emitted capacity. Overflow is `max-emitted-groups` or `max-emitted-tabs`,
returns no groups and one safe diagnostic, and never silently truncates output.
The scanner's existing once-per-serialized counts remain independent.

## Classification and remaining limitations

Known exact `mozEnc0\0` encryption is `unsupported` (`encrypted-backup`). Unknown
bytes are never guessed to be encrypted. Bad known signatures, raw blocks, UTF-8,
JSON, and damaged whole sessions are `invalid` with stage-specific safe codes.
Unknown session versions/envelopes are `unsupported`, never ordinary empty
success. Known damaged-only collections are invalid; valid siblings survive as
partial. Historical versions, encrypted state, unsupported layouts and recovering
ungrouped tabs are not supported. Only explicitly evidenced direct versus wrapped
shapes are extracted; no JSON/LZ4 salvage or guessed association is attempted.

Configured size/count/depth/deadline failures are `limit-exceeded`; explicit abort
is `cancelled`. Whole-input failures contain no groups. Invalid numerical budgets
reject as programmer errors. Allocation RangeErrors are classified as resource
limits where observable; fatal runtime/process exhaustion cannot be made catchable.
Messages and diagnostic paths are application-authored and omit raw exception
text, URLs and imported content. Worker startup/runtime failures use a generic
`worker-failure` diagnostic; production worker loading has no synchronous fallback.

Byte limits bound input and decompressed output allocations, not total JS heap.
Decoded text, the scanner's member sets, JSON objects, normalized results and
message copies also consume memory. Worker termination complements these limits.
The synchronous core has cooperative checkpoints; the supervisor can terminate
it even during synchronous native parsing. Firefox memory/performance capacity
and this revision's actual packaged-worker behavior remain integration gates.

## Verification performed for this implementation

- `npm ci --offline --cache /tmp/group-rescue-npm-cache`: installed pinned tools.
- `npm run check` and `git diff --check`: passed.
- From the test engineer's worktree:
  `GROUP_RESCUE_PARSER_MODULE=/home/riccardo/project/.worktrees/session_parser/dist/session/index.js node tests/m1-parser.test.mjs`:
  53 tests passed, including 50 independent corpus cases and the sanitized native
  Firefox capture. Fixtures/tests remain owned by the test engineer.
- Temporary `/tmp/group-rescue-parser-check.mjs`: 17 additional scenarios passed,
  including the actual compiled worker module executed through a Node worker
  bridge, caller-buffer preservation, oversized-file precheck, pending-read
  deadline, cancellation/termination, and late terminal-result suppression.
  This is not Firefox worker or packaged-extension evidence.
- Deterministic system-libLZ4 comparison: 120 compressed reference blocks and
  4,000 corrupted/random blocks agreed on exact-size acceptance and output.
  The temporary corpora are generated unit verification, not native captures.
- Temporary `/tmp/group-rescue-parser-budget-check.mjs`, Node 22.22.0 on this
  machine: 2,000 groups, 20,000 tabs and 200,000 history entries, 12,204,061 input
  bytes, completed via the worker bridge in 427 ms; process peak RSS 189,668 KiB.
  Cancellation of a second invocation settled in 12 ms. These single synthetic
  measurements include harness overhead and do not establish browser guarantees.

## Contract v2 security fix verification, 2026-11-15

The two findings against the original v1 implementation were malformed container
IDs becoming implicitly default and window/diagnostic amplification bypassing
domain counters. Both were independently resolved for parser04808df and
plannerad9c6da; see `docs/security-reviews/m1-v2.md`. This adapter extension still
requires its own security review and integration checks.

- `npm run check` and `git diff --check`: passed against contract v2.
- From the test engineer's worktree, with `GROUP_RESCUE_PARSER_MODULE` set to
  this worktree's `dist/session/index.js`: `node tests/m1-parser.test.mjs`
  passed 58 tests and `node tests/m1-worker.test.mjs` passed 10 tests.
  `node tests/m1-security.test.mjs` with both parser and restorer module paths
  configured passed 40 independent tests, including parser-to-planner context
  rejection and the 500,000-malformed-window regression.
- `node /tmp/group-rescue-parser-v2-security-check.mjs`: 53 local targeted
  scenarios passed. These cover malformed/unreadable contexts, preserving title
  and URL, exact count boundaries, both window collections, unknown padding
  arrays/objects, duplicate escaped members, global nested diagnostic overflow,
  and invalid new budgets rejected before file reading. An instrumented
  JSON.parse check confirmed no object-graph parsing on structural-limit failures.
- The original 500,000-null-window construction now produces one safe
  `max-windows` diagnostic, `limit-exceeded` and no groups before JSON.parse.
  A mixed case with one root, one group and one tab diagnostic passes at cap 3
  and becomes a single safe terminal limit result at cap 2.

The old local stop handoff was preserved byte-for-byte at
`/tmp/group-rescue-parser-resume-dlv1o44e/HANDOFF.md` before merging the architect's
contract v2 baseline. The repository root now retains the tracked main handoff.

No Firefox browser or packaged-extension test was performed by this parser task.

## Collection adapter verification, 2026-11-16

The extraction policy is the architect's committed
`docs/collection-adapter-policy.md` (10f170d, contract v3). It supersedes earlier
proposals to duplicate matching tabs across ambiguous definitions or merely
diagnose orphan references without recovering their tabs. The shared normalizer
retains the saved adapter's URL/context/history rules across all five collections.

Format evidence is the existing source-pinned session investigation and native
capture summaries in `docs/review-evidence/native-capture-results.json` and
`final-capture-results.json`. These establish hydrated wrapped tabs in groups
under both window collections, including coexisting direct copies. Local installed
Firefox SessionStore source was also inspected; no Firefox process was run.

- `npm run typecheck`, `npm run build`, `git diff --check`: passed.
- Direct security, worker and application suites passed (42, 10 and 21 checks).
- From the test engineer's worktree, `GROUP_RESCUE_PARSER_MODULE` pointing to this
  worktree's dist/session/index.js, `node tests/collections.test.mjs`: 18 passed.
  The independent schema-generated fixture covers seven groups, twelve serialized
  tabs, ten emitted tabs, fifteen history entries and three windows. This is not
  a native-capture or Firefox compatibility claim.
- The test engineer's updated strict `tests/run-m1.mjs --require-implementations`
  passed 154 checks (4 fixture, 58 parser, 10 worker, 22 restoration, 42 security,
  18 collection), zero skips, with stable source/build fingerprints. Report:
  `/tmp/group-rescue-collections-check.json`. The sandbox's subprocess restriction
  prevented the initial aggregate run; it passed when rerun outside that restriction.
- `npm run check` against the baseline tests in this parser worktree reaches two
  obsolete parser assertions: they still expect window layouts to be unsupported
  and excluded. The test engineer updated those expectations and added collection
  cases in their owned tree; integrate that submission together with this source.
  No tests/fixtures were edited by the parser owner. The application suite was
  run directly because the old assertions stop the aggregate check before it.

Actual packaged import of these additional collection shapes, native captures for
the full adapter matrix, historical formats and the unresolved restoration
isolation requirement remain outside this submission's verified coverage.
