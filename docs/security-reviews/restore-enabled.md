# Security review — restore enabled (detect-stop-report), 2026-11-16

Independent read-only review of the uncommitted working tree after restore was
enabled in the shipped package (permissions `["tabGroups"]`,
`restoreAllowed: true`). Performed by a separate agent using the
security_auditor charter. It made no edits and ran no tests; it reasoned from
source and `tests/evidence/packaged-recovery.json`.

## Result

No confirmed defect of Medium severity or higher. No traced path lets imported
data load a non-HTTP(S) URL, change an object the extension did not create
(beyond the accepted race), restore into an existing or private window, misuse
containers, or open a network/persistence channel.

## Findings and disposition

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| L1 | Low (confirmed) | The advisory and conflict text described only "a tab pulled into the recovery window". The same race also lets `tabGroups.update` (metadata step) or a retry's `tabs.group({groupId})` act on a recovered group the user moved to another window, and `tabs.group` unpins tabs. Detection still works; only the wording was too narrow. | **Fixed:** `src/ui/index.ts` wording now covers grouping *and styling* steps, moved recovered groups and pinning. |
| P1 | Low (plausible) | Anchor-navigation detection (`changes.url` in `tabs.onUpdated`) probably never fires: without `tabs`/host permission Firefox likely omits `url`. Active/pinned/group/window checks still work, and the effect stays inside the recovery window. | **Confirmed in browser** (5/5, `interference-restore-enabled.json`): navigation is not detected and the UI reports `complete`. The effect stays inside the recovery window. Documented and accepted. |
| P2 | Info | Browser evidence covers anchor removal only. Per-row `tab-not-attempted` is unit-tested, not browser-asserted at row level, and a group move during the metadata step isn't exercised. | **Closed** by `tests/browser/run-interference.py`: anchor removal (row-level not-attempted), group moved to another window, recovered tab pinned, all 5/5 `conflicted` with pre-existing state unchanged. A 21-run timing sweep found title written onto the moved group in 4/21. This is the accepted race, and it affected only the extension's own group. |

## Questions answered

- **`tab-not-attempted` truthful?** Yes. Every issued `tabs.create` leaves
  `pending` inside one try block, and rows still pending at settlement were never
  requested. They are created non-retryable, so retries skip them.
- **Unsafe URLs:** only absolute http/https, re-serialized. Tabs are created
  discarded and inactive. The only load observed was the tab the user activated.
- **Retry/cancel/clear/page close after a conflict:** `conflict` and `ambiguous`
  are never reset. Retry only reconciles, then refuses. Cancelled operations
  cannot be retried. Page close drops retry authority.
- **Private/existing windows:** the destination is always a new
  `incognito:false` normal window.
- **Containers:** no `cookieStoreId` is ever passed. Container tabs need
  per-tab acknowledgement.
- **Permissions/network/persistence:** exactly `tabGroups`, with
  `connect-src 'none'`. No storage. Query projections are trimmed and released.
