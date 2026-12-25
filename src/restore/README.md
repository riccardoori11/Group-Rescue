# Contract v2 Firefox restoration controller

Import `createGroupRestorer` (or `FirefoxGroupRestorer`) from `./index.js` after
compilation and inject the extension's `browser` API. `firefox-api.ts` documents
the exact structural adapter used by failure-injection tests. No adapter call
uses privileged Firefox internals, imported session IDs, a current-window
fallback for creation, or an existing tab as the destination anchor.

```ts
const restorer = createGroupRestorer(browser);
const prepared = restorer.prepare(request);
if (prepared.status === 'valid') {
  const result = await restorer.restore(prepared.plan.planId, { signal, onProgress });
  // Refresh after asynchronous ownership events before presenting a retry.
  const latest = restorer.getSnapshot(result.operationId);
  // retry({ operationId: latest.operationId, expectedRevision: latest.revision })
}
```

The application owns one controller in a durable extension page. Plans are
defensive, recursively frozen projections containing only selected occurrences
and supported group metadata. Prepared plans are consumed once. Internal mutable
ledgers never escape: progress, results and `getSnapshot` return detached frozen
snapshots. Only controller-known plan/operation IDs grant command authority.
Unknown, stale, consumed, complete, running and cancelled retry commands reject.
`getSnapshot` is read-only, does not query the browser or bump revision, and
returns undefined for unknown/cleared operations; it rejects during clear.

`onProgress` remains registered after settlement while the controller owns that
operation, so subsequent loss events can publish invalidations and revisions.
A retry replaces the observer with its own options. The attempt's AbortSignal
is released at settlement; `clear()` releases plans, ledgers, observers and event
listeners after draining any in-flight call. Clear never closes browser objects.
It does not erase references retained by callers or promise secure memory erasure.
Closing/reloading the page destroys retry authority; no crash-resume is provided.

Complete and cancelled operations are final. They cannot be retried, so later
events in their window (opening a restored tab, closing the blank anchor, closing
the window) neither change the result nor publish a new snapshot.

## Selection, creation and ownership

Validation rejects empty/unknown/repeated selections, invalid occurrence keys or
ordinals, invalid metadata, unsupported URLs and missing per-occurrence consent
for a container source context. Every selected occurrence must have an explicit
valid sourceContext: default permits only absent or numeric-zero sourceContainerId;
container requires a positive safe integer sourceContainerId plus consent. Missing,
unknown, invalid or inconsistent context rejects even with HTTP(S) eligibility
and acknowledgement. No container-ID coercion or inference repairs invalid context.
URL parsing independently enforces exact HTTP(S)
protocols; parser eligibility is not treated as security authority. Tabs are
sorted by source ordinal, retain duplicate URLs as separate occurrences and use
default-profile context. No source numeric container ID becomes a cookieStoreId.
Only title, a valid public colour and a specified collapsed state are restored.
Tab title/history/pinning/storage and saved-registry status are not reconstructed.

The controller creates one non-private normal window with one active blank tab,
requests `focused:false`, and retains that anchor outside the recovered group.
It sequentially creates inactive discarded tabs, always with explicit destination
and insertion index. Failed-middle retry inserts before the next surviving source
occurrence rather than moving/recreating successes. Grouping uses a new native
group ID or the already-owned group ID. Metadata updates run separately per field.
Firefox can expand a collapsed group during insertion; structural mutations
reconcile this expected side effect and reapply the requested collapsed state.

Before and after mutations, read-only reconciliation checks window identity,
anchor activity/membership, tab presence/order/grouping, exact group membership
and applied metadata. Move/removal events permanently invalidate authority even
if the user later moves a tab back. User removal, cross-window movement,
same-window reordering outside grouping, anchor deactivation, pinning, foreign
group membership and external applied-metadata changes stop mutation. No lost
object is automatically reclaimed, replaced or cleaned up. Query failures yield
uncertain authority, not presumed deletion. A later read-only retry reconciliation
can resolve transient query uncertainty without granting authority to lost objects.

Cancellation is checked immediately before and after each awaited mutation.
Fulfilled effects enter the ledger first; subsequent grouping/metadata stops.
Destination loss is terminal. Anchor loss/change stops mutations without creating
a replacement or promising that recovered tabs remain unloaded. All cancelled
operations reject retry in v1, including never-attempted occurrences.

A rejected create is eligible for retry only after a successful before/after
global identity reconciliation finds no new tab ID and no concurrent onCreated
event. Any observed creation or failed query makes the outcome uncertain; there
is no URL matching or adoption of unidentified tabs. This deliberately blocks
some otherwise possible retries during unrelated user activity. A rejected
group call with unidentified grouped effects is also blocked. Public APIs do not
provide operation tokens or an atomic rollback/absence proof; this observation
policy must not be advertised as exactly-once restoration after interruption.

## Public APIs and permissions

Official documentation and Mozilla schemas were checked on 2026-11-13:

- [windows.create](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/windows/create)
  returns populated window tabs; `focused:false` is a request, not a tested
  cross-platform focus guarantee. No `tabId` is supplied.
- [tabs.create](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/create)
  documents inactive/discarded creation and index clamping. The controller never
  activates imported links or closes their active anchor automatically.
- [tabs.group](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/group)
  may move/unpin specified tabs. New-group paths specify windowId; an existing
  groupId cannot be combined with createProperties. No focus workaround is used.
- [tabGroups.update](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups/update)
  supports title, colour and collapse. It does not write the saved-group registry.
- [windows.getAll](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/windows/getAll),
  [tabs.query](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/query)
  and [tabs.Tab](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/Tab)
  support identity/ownership queries without tabs or host permissions. The
  controller does not inspect sensitive query URLs, titles or favicons. Its
  temporary query projections contain only IDs, window, index, activity, pinning
  and membership; they are never serialized or published and are dropped at
  settlement. Global IDs are needed to detect new unidentified tabs after a
  rejected creation, rather than incorrectly assuming absence in the destination.
- [Mozilla tabs schema](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/extensions/schemas/tabs.json)
  and [group schema](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/extensions/schemas/tabGroups.json)
  confirm event shapes and lack an expected-window compare-and-set condition.
  The controller subscribes to creation, activation, movement, attachment,
  detachment, update and removal events. The only production permission required
  by these calls is `tabGroups`; no cookies, contextualIdentities, sessions, tabs,
  host permissions, remote assets, network client, storage or telemetry are used.

## Evidence and blocking limitations

Strict TypeScript checking, the build and existing probe suites pass. Independent
test-engineer controller tests exercise validation, consent, frozen authority,
ordered failed-only retry, grouping/metadata failure, cancellation across mutation
boundaries, destination/anchor loss, moved/removed tabs, ambiguous effects, locks
and clear. These mocks are separate from browser evidence.

An actual temporary extension containing the compiled controller was run twice
on Firefox **147.0.4, build 20260213221455, Linux headless**, with only tabGroups
permission and fresh disposable profiles. The second run verified:

- Three selected occurrences (including duplicate URLs) restored in source order,
  requested title/purple/collapse applied, active ungrouped anchor retained,
  all three recovered tabs discarded, sentinel IDs/order/pinning/activity/group
  membership unchanged in the ordinary path.
- A deliberately rejected middle create followed by retry made four total create
  attempts, reused both successful IDs and the group, inserted the failed
  occurrence in the middle, and reapplied collapse after Firefox expanded it.
- Removing the anchor stopped subsequent grouping/metadata, reported conflict
  and did not replace the anchor. Firefox activated/loaded the recovered page;
  the local HTTP observation recorded that request and a favicon request.
- No success/retry synthetic endpoint requests were observed in this short run
  (including a 500 ms post-success wait). This is bounded local HTTP observation,
  not a universal DNS/network, platform or browser-version guarantee.

**Isolation policy: detect-stop-report (accepted 2026-11-16).** Restoration now
ships enabled with `tabGroups` permission. The residual race below is accepted,
disclosed in the UI before restoration and in conflict reports, and must not be
described as prevented. Never-requested tabs at settlement carry a
`tab-not-attempted` diagnostic so reports distinguish them from failed creates.
`tests/evidence/packaged-recovery.json` exercises anchor-removal interference
through the shipped package.

Original finding: the browser test deliberately moved a created
tab into a sentinel after the final controller query but before the native group
mutation. Firefox pulled that tab back into the destination. The controller
retained a moved/conflicted ledger and stopped metadata; it cannot revoke an
already-issued native call. No compensating movement is attempted. Event tracking
and pre/post reconciliation mitigate races; they cannot guarantee that unrelated
windows remain untouched under arbitrary concurrent user moves. Group metadata
updates have the same missing atomic ownership guard. Event delivery and the
rejected-create observation policy likewise are not linearizable transactions.

The initial run found the collapsed-group insertion side effect; the corrected
run passed that retry scenario. Synthetic evidence and the disposable browser
runner are handed to test_engineer for durable tests/fixtures packaging. Scratch
artifacts: `/tmp/group-rescue-controller-kgkz7y4k/results.json` (initial) and
`/tmp/group-rescue-controller-kfrhkq1_/results.json` (corrected), each with the
manifest, preferences, browser capabilities and compiled source hashes. Temporary
paths are verification artifacts, not product dependencies.

These runs do not qualify a supported browser range or prove packaged backup
import, decoder/UI integration, page-close/reload, restart persistence, headed
focus, a complete race matrix or all public API partial-failure behaviors.
Anchor navigation/activation and event attribution also remain concurrent-user
boundaries; absent sensitive URL permission the controller cannot prove a user
has never navigated the anchor. M1, absolute isolation and product completion are
not claimed. No public API can restore arbitrary imported saved-registry status.

The 2026-11-15 contract-v2 revision independently enforces source-context validity.
An explicit invalid-context eligibility result also rejects, even if another
caller forges a default discriminant. The independent test engineer's 22
restoration cases and 13 planner-security assertions (11 forged-context cases,
their enclosing test and valid selection with an unselected invalid sibling)
pass against the v2 build. Reproduce from this checkout after `npm run build`:

```sh
GROUP_RESCUE_RESTORER_MODULE="$PWD/dist/restore/index.js" node ../test_engineer/tests/m1-restore.test.mjs
GROUP_RESCUE_RESTORER_MODULE="$PWD/dist/restore/index.js" node --test-name-pattern='planner|unselected invalid' ../test_engineer/tests/m1-security.test.mjs
```

These cross-worktree commands require the test engineer's current unmerged test
submission. Tests belong to that agent and are not copied into src/restore.
Earlier browser captures exercised the controller before this validation revision;
they are historical behavior evidence, not browser qualification of the new build.
See [the pinned API prevention investigation](isolation-api-options.md) for the
subsequent source review: opener-based inheritance does not solve bootstrap or
metadata races. No prevention claim or architecture workaround is implemented.
