# M1 local session parser

Production entry point, after `npm run build`:

```ts
import { WorkerRecoveryParser } from './session/index.js';
import { DEFAULT_PARSE_LIMITS } from './types/limits.js';

const parser = new WorkerRecoveryParser();
const controller = new AbortController();
const result = await parser.parseFile(file, DEFAULT_PARSE_LIMITS, controller.signal);
// Alternatively: parser.parse(bytes, limits, signal).
// controller.abort() terminates this invocation's worker.
```

`WorkerRecoveryParser(options?: WorkerParserOptions)` implements contract v1
`RecoveryParser`. Each invocation uses a fresh local module worker; it neither
persists imported bytes nor touches browser windows, tabs, storage or the network.
`parseFile(file: Blob, limits: ParseLimits, signal?: AbortSignal)` additionally
checks `file.size` before reading and covers reading with the supervisor deadline.
Blob reading itself is not abortable; a late read result is ignored after settling.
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
own local module worker. An actual packaged Firefox run is still required to
validate worker loading and the assembled extension's CSP.

The optional test seam is
`{ workerFactory: (url: URL) => ParserWorker }`, where `ParserWorker` is the
`onmessage`, `onerror`, `onmessageerror`, `postMessage`, and `terminate` subset of
the Web Worker interface. `parseSession(bytes, limits, signal?)` is the synchronous
worker/test core; do not call it from production page code. It cannot preempt
JSON.parse, allocations, or a blocked event loop. Production deadlines are enforced
by the supervisor from invocation, including reading, worker startup and copying.
The first observed terminal result remains authoritative, and all terminal paths
remove listeners/timers and terminate the worker.

No shared contracts, fixtures, tests, UI, restorer or production manifest are
changed by this parser implementation. The architect must integrate the test
engineer's committed suite, package the emitted worker, and connect page clear
and import replacement to abort signals. Restoration must independently validate
URLs and container consent as specified in contract v1.

## Supported data and accounting

- Plain strict UTF-8 JSON (a leading UTF-8 BOM is accepted by TextDecoder).
- Exact `mozLz40\0` + little-endian uint32 + raw LZ4, including overlapping
  matches and extended lengths. The advertised output size is checked before
  allocation and every write is bounded. Exact size equality is required; this
  is intentionally stricter than Firefox's advertised-size handling.
- Session envelope `version: ["sessionrestore", 1]`, with a `windows` array.
  The implemented extraction adapter is `savedGroups[g].tabs[t].state`.
- Structural group and tab keys are `savedGroups[g]` and
  `savedGroups[g].tabs[t]`. Ordinals are original zero-based tab indexes. Duplicate
  IDs, duplicate URLs, and separate candidates retain separate keys and order.
  Provenance lifecycle is `unknown`, never inferred from collection location.
- Group ID/name/color/collapsed and current history title/URL/container ID are
  normalized into fresh contract records. `gray` maps to `grey`; unknown string
  colors stay in `sourceColor` with a warning. Unknown/private fields, icons,
  form data and non-current history do not cross the boundary.
- Only an absent history index selects the final entry. Explicit zero, null,
  fractions, negatives, strings and out-of-range indexes produce visible
  `invalid-history` tabs. Unsupported/invalid current URLs stay visible; no
  earlier history URL is substituted. Runtime URL parsing with exact http:/https:
  protocol checks controls eligibility.
- Malformed tab candidates remain visible. Non-object group candidates have
  structural diagnostics at their exact original indexes. Valid siblings survive
  as `partial`. Ineligible URL warnings alone permit `ok`; damaged metadata or
  histories produce `partial`. Missing/non-array group tabs produce a visible
  diagnosed group with no extractable tabs.

The iterative JSON preflight checks grammar, object/array depth (root 1), and
global serialized candidate counts before JSON.parse constructs the object graph.
It counts groups in saved/window/closed-group arrays, tabs in window tab arrays
and group wrapped-tab arrays, and history entries in their state arrays. Deferred
layouts count too; eligibility never reduces counts. Candidate arrays count each
element even when null or malformed. Duplicate JSON object members are rejected
as `duplicate-json-member` to avoid silent last-member overwrites. Escaped member
names are decoded before identifying collections or duplicates.

## Classification and remaining limitations

Known exact `mozEnc0\0` encryption is `unsupported` (`encrypted-backup`). Unknown
bytes are never guessed to be encrypted. Bad known signatures, raw blocks, UTF-8,
JSON, and damaged whole sessions are `invalid` with stage-specific safe codes.
Unknown session versions/envelopes and deferred-only group layouts are
`unsupported`, never ordinary empty success. Valid saved groups alongside deferred
window groups produce `partial` with structural diagnostics. Window-associated
groups, closed-window groups, closedGroups, orphan associations and historical
adapters remain future work; their tabs are not normalized by this adapter.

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
and module-worker behavior have not been established by this implementation.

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

No Firefox browser or packaged-extension test was performed by this parser task.
