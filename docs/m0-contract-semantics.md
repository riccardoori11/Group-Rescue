# Shared contract semantics and M0 decisions

Contract v3 additionally defines inferred group provenance and independent
normalized-output limits in the [collection adapter policy](collection-adapter-policy.md).
The context, cancellation and retry safeguards below remain in force.

These requirements govern future implementations of `src/types/recovery.ts`.
Type declarations do not enforce runtime validation, freezing or browser safety.

## Parser boundary

Support plain JSON and the exact Mozilla raw-LZ4 wrapper initially. Identify the
known encryption wrapper as unsupported; unknown bytes are not automatically
classified as encryption. Use strict UTF-8 and explicit collection adapters.
Each group key and each tab key is unique within its respective import namespace.
Ordinals are zero-based. Preserve current history selection and URL duplicates.
Never infer open-window lifecycle solely from the `windows` collection.

Default budgets are exported from `src/types/limits.ts`:

| Budget | Initial limit | Enforcement |
| --- | --- | --- |
| Input | 32 MiB | Check File.size before reading, then actual buffer length |
| Expanded/plain JSON bytes | 128 MiB | Check header before allocation; bound every decompressor output write; check plain input too |
| Groups | 2,000 | Global encountered candidates, before eligibility filtering |
| Tabs | 20,000 | Global encountered serialized candidates, once each |
| History entries | 500,000 | Global entries across visited histories |
| JSON values | 5,000,000 | Every value including root, containers, primitives and unknown fields; pre-object construction |
| JSON object members | 4,000,000 | Every member globally before storing a decoded key in scanner sets |
| Windows | 2,000 | All windows/_closedWindows candidates, including malformed values, before JSON.parse |
| Diagnostics | 10,000 | Global total across result, group and tab diagnostics, checked before accumulation/postMessage |
| Nesting | 128 | Object/array depth, root 1; enforce before unbounded JSON object construction |
| Time | 10 seconds | Supervisor deadline from invocation; terminate worker on expiry |

These are conservative starting policy choices, not measured performance claims.
Expanded bytes are not a bound on JS heap usage. A syntax-aware bounded scanner
or equivalent bounded JSON reader must guard depth before object construction;
regex nesting checks are unsuitable. Enforce size and structural work limits as
processing proceeds, with global counters rather than per-group resets. Worker
termination complements, and does not replace, allocation checks. Benchmark and
review these budgets during M1 before making capacity claims.

Invalid limit configurations reject as programmer errors. Malformed input yields
classified results. Whole-input invalid/unsupported/limit/cancel results contain
no groups; valid siblings can be returned as partial only after supported parsing.
Elapsed deadline is limit-exceeded; explicit caller cancellation is cancelled.
Whichever supervisor terminal condition wins first remains authoritative.

## Security revision — contract v2, 2026-11-15

Two implementation findings require breaking normalized-record/budget changes;
RECOVERY_CONTRACT_VERSION is now 2. Cancellation/retry lifecycle rules below are
retained from v1. Consumers must build against the same contract revision.

Every normalized tab has required sourceContext: default, container or invalid.
Absent native userContextId or integer zero means default; a positive safe integer
means container and must be preserved as sourceContainerId. Explicit malformed
values, including null, strings, negatives, fractions or unsafe integers, mean
invalid, never default. Unreadable tab state also has invalid context.
Invalid-context tabs retain any independently recoverable current URL/title and
are visible but ineligible. Do not cast/parse/coerce malformed identities.

Restore preparation validates context independently of URL eligibility: missing,
unknown or invalid sourceContext rejects even when consent was supplied; default
permits only absent/numeric-zero sourceContainerId; container requires a positive
safe integer and per-occurrence default-context acknowledgement. Inconsistent
representations reject. Invalid context cannot be repaired with generic consent.
An invalid-context eligibility marker also rejects, even if a caller changes the
context discriminant to default; contradictory normalized records are not plans.

JSON values and object members are counted globally, including unknown/padding
data, not only extraction layouts. Value root depth/structure budgets are checked
before JSON.parse allocates its graph; window counts include malformed candidates.
Diagnostic capacity includes every top-level/group/tab diagnostic. Exceeding any
budget returns limit-exceeded with no groups and one safe limit diagnostic; never
truncate diagnostics or valid records to fabricate a partial success. A terminal
limit diagnostic replaces accumulated output; it does not append beyond the cap.
Numbers remain provisional; passing Node checks does not establish browser memory
capacity. Re-review both security findings after implementation and regressions.

## Restore plan and operation lifetime

The full extension page owns the controller and parser worker in memory. There is
one mutating operation at a time. No URL-bearing ledger or raw backup persistence
is permitted. Prepare validates selected occurrence keys (unknown or repeated keys
are errors), nonempty selection, current URL using runtime URL parsing with exact
http:/https: allowlisting, and explicit consent for each non-default container.
It sorts selection by source order, not checkbox click order. Invalid requests
cause no browser mutation. Unsupported selected tabs reject the request rather
than being silently dropped. Plan IDs resolve to defensive immutable controller
copies; callers cannot supply browser IDs or substitute a modified plan.

A plan is consumed by its first accepted restore command. Retry uses the same
exclusive lock and an operation ID plus expected revision. It rejects running,
stale, cleared or unknown operations. Reconcile presence and grouping before
retrying. Only confirmed failed creations with confirmed absence may be recreated;
grouping and metadata retry reuse surviving objects. Uncertain outcomes block
mutation. Moved/deleted tabs are conflicts requiring a future explicit user
resolution design, not automatic replacement. Contract v1 does not resume
never-attempted cancelled tabs; the UI must state that limitation. Cancelled
operations are terminal: reject all retries with a safe application-authored
reason and preserve the last snapshot, including cancellation history and all
completed side effects. Do not reset cancellation.requested, create an implicit
new attempt, or automatically start a replacement recovery.

The controller exposes `getSnapshot(operationId)` so the page can retrieve the
latest revision after browser events change a settled ledger. It returns a
detached readonly snapshot or undefined for unknown/cleared IDs, without browser
mutation. The caller fetches it before submitting retry; retry still reconciles
ownership and rejects stale revisions. An accessor is not an atomic reservation.

Check cancellation immediately before and after every awaited browser mutation.
Record fulfilled in-flight effects before stopping; cancellation never implies
rollback. No subsequent mutation (including grouping or metadata) is issued after
cancellation is observed. Read-only reconciliation and bookkeeping may complete.
Destination loss stops further creation. Anchor loss stops further mutations and
reports a conflict: no replacement anchor or unloaded-tab guarantee is assumed.
Never close created tabs automatically to clean up failure.

`complete` requires every planned occurrence still owned in the intended group,
requested metadata applied, and no unresolved conflicts or cancellation. The
settled snapshot accounts for every planned occurrence. Per-field metadata tracks
omitted fields as not-requested. Observer exceptions must not corrupt the ledger.

Clear first blocks new commands, requests cancellation and drains any in-flight
bookkeeping. It then invalidates plans/retry authority and releases imported
references; the application also terminates its parser worker and clears UI state.
It never removes browser tabs/windows. This is not secure memory erasure.

Closing/reloading the page can terminate its controller before an in-flight call
settles. Already-created browser state is retained; on reopen there is no automatic
resume or retry authority. The UI must warn before starting about keeping the page
open, and explain this interruption boundary. Do not rely on unload handlers to
await work or claim exactly-once behavior after teardown. Test this in M1.

## Isolation and permissions

Use explicit destination IDs for all mutation paths. Track tab/window/group moves
and closures; reconcile ownership around mutations and never reclaim objects
moved elsewhere. These measures do not supply an atomic expected-window guard.
The query/mutation race remains a blocking product acceptance question. M0 does
not weaken the requirement that unrelated windows remain unchanged.

No production manifest is introduced in M0. M1 must justify each permission
against actual API calls; avoid host permissions and broad browsing-data access
unless demonstrated necessary. Test-harness observation privileges must not leak
into the production manifest. Use no remote assets, imported favicons, telemetry
or remote backup services. Render imported text using text nodes. Diagnostics are
application-authored codes/messages and structural paths, not raw exception text,
URLs, form/history content or credentials.

## Read-only design review dispositions

The parser and Firefox reviewers found no structural contract blockers after the
semantics above. The security reviewer identified three medium design gaps:

| Finding | Owner | M0 disposition |
| --- | --- | --- |
| URL validation insufficiently explicit | Architect/integrator | Exact runtime http:/https: check specified independently of parser eligibility |
| Retry revision alone is not a lock | Architect/integrator | Shared exclusive operation lock and reconciliation required |
| URL-bearing plans lacked disposal lifecycle | Architect/integrator/UI | Added clear() invalidation/draining contract and page-close boundary |

These dispositions resolve specification gaps, not implementation vulnerabilities.
Implementation enforcement and browser evidence remain pending M1. Numerical
budgets require worker/memory testing; concurrency isolation remains unresolved.

TypeScript checking uses strict mode, exact optional properties and unchecked-index
checks; see the official [strict](https://www.typescriptlang.org/tsconfig/strict.html)
and [exact optional property](https://www.typescriptlang.org/tsconfig/exactOptionalPropertyTypes.html)
documentation. None of these flags substitutes for validation of imported data.
