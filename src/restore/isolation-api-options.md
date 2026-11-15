# Isolation API options — 2026-11-15

Conclusion: **no complete prevention design found using the current public
Firefox APIs**. Existing event/reconciliation checks are mitigations. The actual
controller's cross-window reclaim counterexample remains an acceptance failure.
This investigation changes neither implementation nor the isolation requirement.

This is a fresh documentation/source investigation, not a new browser run.
Prior browser evidence is recorded in README.md and maintained by test_engineer.
The local tested Firefox 147 build must not be confused with the source below.

## Reproducible source snapshot

Mozilla Firefox `main` resolved through the official repository's commits API to
`5866b3015de8fc803012d8ab800d8c38df1ea5e8`, committed
2026-11-15T04:31:01Z. Review pinned links rather than cached moving-main pages.
Downloaded bytes and their hashes are recorded in isolation-api-source-hashes.json.

The [pinned tabs schema][tabs-schema] accepts no creation-time group ID or new-group
descriptor. [Group API documentation][groups-doc] directs creation to tabs.group;
the [pinned group schema][groups-schema] exposes get/move/query/update only.
[Window creation][windows-schema] also has no tab-group descriptor. Therefore
there is no public single-call creation of a new window with an imported native
group plus its tabs/metadata in this snapshot.

In [the pinned tabs parent implementation][tabs-parent], openerTabId is checked
against the explicit destination before addTab. In [native addTab][tabbrowser],
the opener's group can be inherited. Inference: after a group already exists,
an inactive discarded tab with a same-window grouped opener could avoid a
subsequent tabs.group call. This warrants browser tests before implementation.
It does not create the first group. Index-only inheritance is positional, lacks
a group identity precondition and can select an unintended destination group.

The same tabs implementation resolves grouping inputs as live tab IDs, unpins
them and groups them without an expected-window ownership condition. Moving tabs
after a query can therefore still affect a different window. [Group update][groups-parent]
looks up the group globally and writes metadata without an expected-window or
member-set condition. Avoiding later tab grouping does not protect metadata after
a concurrent group move.

## Candidate decisions

| Candidate | What it achieves | Why it does not satisfy the current requirement |
| --- | --- | --- |
| Existing-group creation via openerTabId | May remove later grouping/retry mutation calls; same-window opener check occurs inside parent creation | First group still needs unsafe bootstrap. Metadata race remains. Inheriting a group is not part of the documented opener contract; same-window user regrouping can change the inherited target. Not browser-tested here. |
| More queries/listeners or immediate promise chaining | Detect more conflicts and shorten stale-state intervals | Extension execution cannot combine separate native requests into one parent-process transaction. Already-issued calls are not cancelled by subsequent events. |
| Minimized/unfocused destination | Reduces accidental interaction | Does not lock tabs or groups. Visibility/focus is not an ownership precondition. |
| Popup staging or hidden tabs | Potentially changes user interaction | No established public path both prevents movement and returns the required normal-window native group. Later movement/type/metadata work adds mutable-state boundaries. Not a demonstrated solution. |
| Native sessions.restore | Restores a profile-known recently closed session | [Its public input is a live-profile session ID][sessions-doc], not an arbitrary imported group projection or selective tab list. Wrong acquisition/selection boundary. |
| Ask users not to interact | Makes ordinary tests easier | It relaxes arbitrary concurrent-move isolation and supplies no technical enforcement. Not approved. |
| Compensating moves/recreate on conflict | Could restore an apparent final arrangement | Would deliberately mutate unrelated windows or replace user decisions. Explicitly prohibited; not implemented. |
| Browser-level atomic restore/guarded group APIs | Could prevent the demonstrated race | Requires new public API capabilities, not available to this extension. Needs Mozilla implementation/specification and independent browser proof. |

The first candidate is an optimization research direction, not authorization to
replace the existing controller or claim prevention. No implementation changes
or additional permissions are justified by this investigation alone.

## What a sufficient browser capability would need

This is a proposed capability, not a current API signature:

- A single parent-side operation to create destination, blank anchor, discarded
  occurrences, group and requested metadata, with source order and returned IDs.
  Or creation of a new native group with its first newly created tab and metadata
  as one operation, plus identity-scoped creation into that group afterward.
- For every mutation of existing objects: check expected window, expected group,
  exact permitted member set and relevant state at mutation execution; reject
  before **any** unpinning, regrouping, metadata change or other effect on mismatch.
- Protect implicit related objects too: current grouping can include split-view
  partners. A guard only checking the explicitly supplied tab IDs is insufficient
  if it can also move an unrelated partner.
- Define failure/atomicity semantics, not merely an expected-window query option.
  The authoritative check and effect must be one browser operation without an
  interleaving mutation, or be guaranteed by the browser's own transaction model.

An all-at-once API best addresses both bootstrap and metadata. Guarded individual
APIs still need a defined cancellation/partial-result contract. Extension code
cannot implement the necessary browser-level guard through public calls alone.

Recommendation to the architect: keep the feature as an explicitly unaccepted
prototype while pursuing a platform capability or an explicit user-approved scope
decision. Do not ship the absolute isolation promise on current evidence. Merely
disabling all recovery mutations would avoid the race but fail the recovery task;
it is a fail-closed product gate, not a functioning solution.

[tabs-schema]: https://github.com/mozilla-firefox/firefox/blob/5866b3015de8fc803012d8ab800d8c38df1ea5e8/browser/components/extensions/schemas/tabs.json
[groups-schema]: https://github.com/mozilla-firefox/firefox/blob/5866b3015de8fc803012d8ab800d8c38df1ea5e8/browser/components/extensions/schemas/tabGroups.json
[windows-schema]: https://github.com/mozilla-firefox/firefox/blob/5866b3015de8fc803012d8ab800d8c38df1ea5e8/browser/components/extensions/schemas/windows.json
[tabs-parent]: https://github.com/mozilla-firefox/firefox/blob/5866b3015de8fc803012d8ab800d8c38df1ea5e8/browser/components/extensions/parent/ext-tabs.js#L759
[tabbrowser]: https://github.com/mozilla-firefox/firefox/blob/5866b3015de8fc803012d8ab800d8c38df1ea5e8/browser/components/tabbrowser/Tabbrowser.sys.mjs#L3912
[groups-parent]: https://github.com/mozilla-firefox/firefox/blob/5866b3015de8fc803012d8ab800d8c38df1ea5e8/browser/components/extensions/parent/ext-tabGroups.js#L256
[groups-doc]: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups
[sessions-doc]: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/sessions/restore
