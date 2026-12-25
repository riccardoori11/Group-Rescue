# Firefox 147 tab-group serialization (source notes)

Source: the installed Firefox 147.0.4, `/usr/lib64/firefox/browser/omni.ja`
(sha256 `8329605e…c6ba8`), files read with `unzip -p` into a scratch directory.
Toolkit `SessionHistory.sys.mjs` comes from `/usr/lib64/firefox/omni.ja`. Line
numbers refer to those extracted files. This is source reading only: no Firefox
process was run for these notes and no real profile was read.

## Where tab-group data is written

| Location | Written by | Shape |
| --- | --- | --- |
| `windows[w].groups[g]` | `_collectWindowData` (5663) via `TabGroupState.collect` (63) | `{id, name, color, collapsed, saveOnWindowClose}`, no tabs |
| `windows[w].tabs[t].groupId` | `TabState.#collectBaseTabData` (85): set only when `tab.group` exists | string |
| `windows[w].closedGroups[g]` | "Delete group": `onTabGroupRemoveRequested` (3297) with `TabGroupState.closed` (85) | metadata + `closedAt`, `sourceWindowId`, `tabs: [closed-tab wrapper]`, newest first (`unshift`) |
| `windows[w].closedGroups[g].tabs[t]` | `_collectClosedTabsForTabGroup` (3348) to `maybeSaveClosedTab` (3400) | `{state, title, image, pos, closedAt, closedInGroup?, closedInTabGroupId: <group id>, sourceWindowId, closedId}` |
| `windows[w]._closedTabs[i]` | Tab closed on its own: `onTabClose` (3284) to `maybeSaveClosedTab` | same wrapper but `closedInTabGroupId: null`; `state.groupId` still holds the group ID if the tab was in a group |
| `savedGroups[g]` | "Save and close" (`tabgroup.js saveAndClose`, `addSavedTabGroup` 8224, `TabGroupState.savedInOpenWindow` 106); closing several whole groups via `removeTabs` (`tabbrowser.js` 4974 `#separateWholeGroups`, then `group.save()`); window close (below); deferred startup (below) | metadata + `saved: true`, `closedAt`, `sourceWindowId` or `windowClosedId`, optional `removeAfterRestore`, `tabs: [wrapper]` |
| `_closedWindows[w].groups[g]` | `maybeSaveClosedWindow` (2592) to `_saveOpenTabGroupsOnClose` (2681) | each group converted **in place** by `savedInClosedWindow` (127): `saved`, `closedAt`, `windowClosedId`, `tabs` (filled only when `saveOnWindowClose`) |
| `_closedWindows[w].tabs[t].groupId` | unchanged direct tabs of the closed window | string |
| `_closedWindows[w].closedGroups`, `_closedWindows[w]._closedTabs` | carried over from the window record | as for open windows |
| `lastSessionState` | `getCurrentState` (5490, ~5604) when `LastSession.canRestore`; set by `initSession` (1298) from `_prepDataForDeferredRestore` (7299) when the previous session is not restored automatically | a whole session (`version`, `windows`, `_closedWindows`, `savedGroups`, …), one level only (SessionStartup deletes nested state) |

Group ID: `tabbrowser.js addTabGroup` uses `` `${Date.now()}-${Math.round(Math.random() * 100)}` `` (string).
`name` defaults to `""` (unnamed group; Firefox displays a localized default).
Colours: `blue purple cyan orange yellow pink green gray red` (`tabgroup-menu.js` COLORS).
`TabGroupState.abbreviated` (145) is used only for API callers, not on disk.

### What each user action serializes

- **Delete group** (`tabgroup-menu.js` deleteGroup to `removeTabGroup` 3466): the
  `TabGroupRemoveRequested` event (3502) goes to `closedGroups` unless the group
  is already saved or `skipSessionStore`; member tabs are then removed with
  `skipSessionStore`, so they do not also land in `_closedTabs`. If the group held
  every tab of the window, `saveOnWindowClose = false` (3496) and the window closes.
- **Save and close**: `addSavedTabGroup` first; `onTabGroupRemoveRequested`
  returns early because the group is saved, so only `savedGroups` has it.
- **Closing tabs one at a time**: each tab goes to `_closedTabs` with
  `state.groupId`. When the last one closes, the group element removes itself
  (`tabgroup.js` MutationObserver to `TabGroupRemoved`) and **its metadata is not
  recorded anywhere**. Only the `_closedTabs[].state.groupId` references remain.
- **Ungroup**: no record.
- **Window close**: `_saveOpenTabGroupsOnClose` converts `closedWinData.groups`
  in place and `_recordSavedTabGroupState` (8287) pushes **the same object** into
  `_savedGroups` (skipped if it has no tabs or is already saved). JSON writes the
  shared object twice: `savedGroups[g]` and `_closedWindows[w].groups[g]`, both
  with the same wrapped `tabs`, while the closed window still has the direct tabs
  with `groupId`. One group therefore appears three times. On Linux,
  `SessionSaver._saveState` can move a `_shouldRestore` closed window back into
  `windows`, which yields the same triple under `windows[w]`.
- **Quit with automatic restore**: open windows and their `groups` stay in
  `windows`; the final write is `sessionstore.jsonlz4`.
- **Next start without automatic restore**: `_prepDataForDeferredRestore` turns
  open groups into `savedGroups` with `removeAfterRestore: true` (tab wrappers
  from `_formatTabStateForSavedGroup` 2727, which can be `{}` for a tab with no
  current entry), copies `_closedTabs` and `closedGroups` into the new state, and
  keeps the rest, including the previous `_closedWindows`, **only** in
  `lastSessionState`.

## What is dropped and the caps

- `_closedTabs`: `max_tabs_undo` (default 25) per window (`saveClosedTabData`
  3587). Tabs inside a closed group are exempt from the cap.
- `_closedWindows`: `max_windows_undo` (default 5) (`_capClosedWindows` 7663).
  A closed window with no tabs worth saving is discarded together with its
  `_closedTabs`.
- `closedGroups`, `_closedTabs` and `_closedWindows` older than
  `browser.sessionstore.cleanup.forget_closed_after` (default 1,209,600,000 ms,
  14 days) are removed by `onIdleDaily` (3788) to `_cleanupOldData` (3816).
  `savedGroups` has neither a count cap nor an age limit.
- Empty closed groups are removed (`_cleanupOrphanedClosedGroups` 8475).
  `_max_tabs_undo == 0` disables closed-group recording entirely.
- Private windows: not saved (`PrivacyFilter`); their closed data is purged
  (`purgeDataForPrivateWindow` 2993).
- Reopening a saved group (`openSavedTabGroup`) or restoring a window that
  contains it removes it from `savedGroups`. "Forget" removes closed groups.
- `keepOnlyWorthSavingTabs` (814) can remove window tabs and leave a group
  definition with no direct tabs.

## History index

`SessionHistory.collectCommon` writes a one-based `index` (`min(index + 1, count)`);
a blank tab has `entries: []` and **no** `index`. On the final shutdown write
`SessionWriter.write` (157-178) trims history and runs `tab.index -= lower`; for
an absent index this is `NaN`, which `JSON.stringify` writes as **`null`**.
Firefox reads `(index || entries.length) - 1`, so `null` (and `0`) select the
final entry. The parser now accepts `null` as Firefox does (warning
`null-history-index`) and reports `entries: []` with no index as a blank tab
(`missing-url`, warning `empty-history`). `0`, fractions, strings and
out-of-range values remain `invalid-history` (unchanged project policy).

## Parser comparison (adapter `collections/4`)

Gaps found and fixed in `src/session/`:

1. `_closedTabs[].state.groupId` was ignored. In the user's reported layout this
   is the only remaining record of group membership, so the parser returned zero
   groups. Now: per window, closed tabs with a group reference become one
   candidate per ID. Metadata is borrowed only from exactly one definition with
   that ID in the same window (`groups` or `closedGroups`); the key is
   `${definitionPath}::closed-tabs` and the note `closed-tabs-from-group` does
   not affect status. Otherwise the candidate is inferred (key
   `${firstClosedTabPath}::inferred-group`, sourcePath `…_closedTabs`,
   `inferred: true`, status partial). Order follows `_closedTabs`, which Firefox
   keeps newest first. The original strip position (`pos`) is not used.
   `closedInTabGroupId` (always null in `_closedTabs`) is checked: a string that
   conflicts with `state.groupId`, or one without `state.groupId`, is diagnosed.
2. `lastSessionState` was ignored, including previous-session `_closedWindows`
   and their `closedGroups`, which exist nowhere else. Its collections are now
   extracted with a `lastSessionState.` path prefix. An unsupported version, a
   non-object, or a nested `lastSessionState` is reported, never skipped silently.
3. `index: null` produced by the final write was rejected as invalid history.
4. Blank group tabs (`entries: []`) made status partial. They are now visible
   `missing-url` tabs with a non-damaging warning.
5. The shared closed-window group object produced three candidates. Candidates
   with the same native ID, title, colour and collapsed state and an identical
   ordered tab list (current URL, title, context, container ID, eligibility) are
   collapsed. This applies only to (a) direct and `::wrapped` candidates of the
   same record and (b) exactly one `savedGroups` record paired with exactly one
   window `groups` record in the same session object. `savedGroups` is kept (the
   record Firefox reopens), and each dropped copy is listed in a
   `merged-duplicate-group-source` warning. Copies that differ in any way, two
   equal `savedGroups` entries, `closedGroups`, other windows and
   `lastSessionState` copies are never collapsed.

The scanner counts `_closedTabs` wrappers, their states and history toward
`maxTabs`/`maxHistoryEntries`, and `lastSessionState` windows toward `maxWindows`.

Checked with no mismatch: group field names and types; `gray` to `grey`;
wrapped `{state}` tabs in saved/closed groups; `userContextId` 0 is default.

## Limits that large real profiles can exceed (not changed: `src/types/limits.ts`)

`recovery.jsonlz4` is not history-trimmed (trimming happens only on the final
write), so each tab can carry up to `browser.sessionhistory.max_entries` (50)
entries of roughly 10 to 15 members each, plus subframe `children`. 2,000 tabs
come to about 100k entries and about 1.5M members, which exceeds
`maxJsonMembers` 1,000,000 and likely `maxJsonValues` 2,000,000. 5,000 tabs
exceed `maxHistoryEntries` 200,000. Any one overflow returns `limit-exceeded`
with no groups at all. `maxExpandedBytes` 128 MiB is also within reach of heavy
sessions. The count limits above were raised on
2026-12-26 to 500,000 history entries, 5,000,000 values and 4,000,000 members
(`src/types/limits.ts`); the byte limits are unchanged.
