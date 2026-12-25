# Firefox 147 source-derived fixtures

Synthetic sessions whose field names, nesting and value types follow the
installed Firefox 147.0.4 SessionStore source (see
`src/session/firefox147-serialization.md`). They are not browser captures: no
Firefox process was run and no real profile was read. URLs use
`example.invalid`; titles, IDs and timestamps are invented.

- `user-shape.json` reproduces the layout reported from a real Firefox 147
  profile: the exact top-level key set, empty `savedGroups`, `groups` and
  `closedGroups`, no window tab `groupId`, and `_closedTabs` wrappers with
  `closedInTabGroupId: null`. Group membership survives only in
  `_closedTabs[].state.groupId`, as `SessionStore.maybeSaveClosedTab` writes
  for tabs closed one at a time. Before parser adapter `collections/4`, this
  produced zero groups.
- `deferred-session.json` covers an open group with a tab closed from it, a
  blank group tab as the final shutdown write serializes it (`entries: []`,
  `index: null`), a deleted group (`closedGroups`, `closedInTabGroupId` set), a
  closed window whose open group `_saveOpenTabGroupsOnClose` converted in place
  and shared with `savedGroups`, and `lastSessionState` carrying a closed
  window whose deleted group exists nowhere else in the file.

Expectations are asserted in `tests/firefox147.test.mjs`. Regenerate the hashes
in `provenance.json` if a fixture is edited.
