# Firefox native-group API investigation

Checked 2026-11-01. This is a documentation and source investigation, not an executed extension or browser test. **No Firefox version has been browser-tested for this project by this investigation.** Links to `main` are moving sources; record exact browser build IDs and source revisions when running the experiment below.

## Feasibility and API boundary

The documented public APIs can reconstruct an **open native group** from selected links. They do not expose a method to insert an arbitrary imported object into Firefox's saved-and-closed group registry. Keep the MVP promise to an open group; the user can subsequently save and close it with Firefox's UI. The Firefox schema describes its `TabGroup` as state belonging to an open window. [Mozilla tabGroups schema](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/extensions/schemas/tabGroups.json).

| Requirement | Public mechanism | Important constraint |
| --- | --- | --- |
| New destination | `windows.create({url:"about:blank", type:"normal", incognito:false, focused:false})` | Never pass `tabId`: that moves an existing tab. Store the returned window ID. |
| Ordered unloaded links | Sequential `tabs.create({windowId, index, url, active:false, discarded:true})` | Keep an active neutral tab outside the recovered group. |
| New group | `tabs.group({createProperties:{windowId}, tabIds})` | Omit `groupId`; the browser returns a fresh runtime ID. |
| Name, colour, collapse | `tabGroups.update(groupId,{title,color,collapsed})` | Validate the colour before the call; preserve a failure as a separate result. |

Window creation can open tabs or move an existing tab, and returns a window with its `tabs` populated. `focused:false` requests that the existing window retain focus. The explicit destination prevents accidental reliance on whichever window becomes current during asynchronous work. [MDN windows.create](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/windows/create).

`tabs.group` makes tabs adjacent, may move them, and unpins pinned tabs. Use only tab IDs created by the current operation, already in its destination. Pinned status therefore cannot be faithfully preserved within a native group. Do not reuse backup group IDs as runtime IDs. [MDN tabs.group](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/group).

## Permissions and version claims

The production MVP needs `"tabGroups"` for group metadata/query APIs. Basic tab creation/grouping/movement do not require `"tabs"`; that broad permission is for access to sensitive existing-tab properties, not a prerequisite to creating tabs. No host permission, content script, native messaging, cookies, sessions, or contextualIdentities permission is needed for default-context link reconstruction. [MDN tabGroups permissions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups).

Current MDN compatibility data reports:

| Surface | Firefox desktop added | Firefox Android |
| --- | --- | --- |
| `tabs.group` | 138 | Unsupported |
| `tabGroups.update` and its metadata fields | 139 | Unsupported |
| `tabs.create` option `discarded` | 63 | Does not make the group workflow supported |

Thus **139 is the documented API floor**, not a tested or recommended support claim. A provisional manifest could use `strict_min_version:"139.0"`, but actual support must await tests on that floor, the selected current release, and an ESR whose major version is at least 139. Do not confuse `tabs.Tab.discarded` (older support) with `tabs.create.discarded`. [Tabs compatibility data](https://raw.githubusercontent.com/mdn/browser-compat-data/main/webextensions/api/tabs.json), [tabGroups compatibility data](https://raw.githubusercontent.com/mdn/browser-compat-data/main/webextensions/api/tabGroups.json).

## Metadata and unloaded-tab constraints

`tabGroups.update` accepts `title`, `color`, and `collapsed`; omitted fields stay unchanged. If an active tab belongs to a collapsed group, Firefox keeps it active and visible while collapsing the inactive tabs. A collapsed group is therefore not a mechanism to prevent the active page loading. [MDN tabGroups.update](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups/update).

Public colours are `blue`, `cyan`, `grey`, `green`, `orange`, `pink`, `purple`, `red`, `yellow`. Normalize session `gray` to public `grey`; retain unknown original values in warnings and choose an explicit documented fallback rather than rejecting valid links. [MDN Color](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups/Color). Firefox's implementation maps `grey` back to internal `gray`, and assigns public `title` to internal `group.name`. [Mozilla metadata implementation](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/extensions/parent/ext-tabGroups.js).

`discarded:true` creates a visible tab whose contents load on activation. An imported title may be supplied only for discarded creation. The URL must be fully qualified, and the browser rejects various privileged URLs. Our policy should be stricter: parse with `URL`, allow exactly `http:`/`https:`, and leave other entries visible as skipped. [MDN tabs.create](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/create).

Source inspection adds constraints: discarded creation rejects active or pinned tabs and `about:` URLs; it uses a lazy browser for allowed URLs. Initial creation resolves before normal page loading finishes. Keep the neutral active tab after recovery: closing it can activate and load an imported page. An extension-packaged result page could replace `about:blank` later. [Mozilla tab implementation](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/extensions/parent/ext-tabs.js).

## Containers

Do not transfer a session's numeric `userContextId` directly into `cookieStoreId`. Container identities belong to the destination profile; an identically numbered identity is not evidence of the same account context. Version one should default container-tagged entries to unselected or require explicit acknowledgment of opening in the default context. Record the acknowledged downgrade in the result. Do not silently fall back after container creation fails.

For later explicit mapping, obtain live identities through `contextualIdentities` (requires that permission); `tabs.create` with `cookieStoreId` additionally requires `cookies`. Missing or disabled containers need explicit handling. [MDN contextual identities guide](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Work_with_contextual_identities).

## Partial failures, cancellation, and safe retries

The following is a proposed application contract, not a transactional guarantee supplied by Firefox:

1. Freeze a selected ordered list. Give each occurrence a stable source key (group identity plus source tab position), so identical URLs remain distinct tabs.
2. Validate supported URLs and acknowledged context changes before creating a window. Zero eligible tabs produces a report without opening an empty window.
3. Create one owned destination and record its ID and neutral tab ID. Create sequentially with explicit window IDs and record every fulfilled tab ID immediately. Check cancellation before and after every awaited call; cancellation during an in-flight create cannot revoke that call, so record its eventual success and stop the next one.
4. A recoverable per-tab rejection should not suppress later valid entries. If the destination is closed/inaccessible, stop and report it; never retry with the current-window default. Group only successfully created surviving IDs. If cancellation leaves successes, finalize their group and metadata if the destination still exists; otherwise report retained ungrouped successes accurately.
5. Track creation, group membership, and metadata outcomes independently. A title/colour failure does not mean URLs failed. Query owned IDs after a rejected mutating call when possible; do not assume all mutations were rolled back. Never auto-delete partial results.
6. Retry individual failed source keys; never rerun successful creates or deduplicate by URL. Before mutation, verify each known tab still belongs to the owned destination. If the user moved a tab out, stop managing it and report the conflict. If the window is gone, require a separate explicit new recovery operation.
7. A grouping failure should retry grouping of existing successes, not reopen links. Metadata failure retries metadata only. Reconstructing after application reload is outside an in-memory MVP; do not persist raw backups to support it or promise exactly-once recovery after a process crash.

**Existing-group retry caveat:** the current Mozilla `tabs.group` source chooses its window from `createProperties.windowId` or the current window, then looks up `groupId` in that window. MDN disallows combining `groupId` with `createProperties`. Consequently, adding retry tabs to an existing group from a background context while another window is focused needs an actual browser test; do not assume `groupId` alone chooses the destination. Initial grouping is unaffected when explicitly creating a new group in the owned window. A later implementation may use documented `tabs.move` insertion into the group, or carefully rebuild a group containing only verified operation-owned tabs; verify actual behavior before selecting either strategy. Never focus or move unrelated tabs as an implicit workaround. [Mozilla grouping implementation](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/extensions/parent/ext-tabs.js), [MDN group parameters](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/group), [MDN group membership via moves](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups).

## Minimal browser experiment (proposed, not run)

Use a disposable normal Firefox profile with two sentinel windows. Install a temporary minimal extension through `about:debugging`; its only production permission is `tabGroups`. Run the following from that extension's own debugger console, **not the browser console or a website console**. This is a feasibility snippet, not the production recovery engine. It deliberately retains partial output on rejection.

```js
async function probeGroupRestore() {
  if (!browser.tabs.group || !browser.tabGroups?.update) {
    throw new Error("Required native group APIs unavailable");
  }
  const before = await browser.tabs.query({});
  const destination = await browser.windows.create({
    url: "about:blank", type: "normal", incognito: false, focused: false,
  });
  const windowId = destination.id;
  const created = [];
  let groupId;
  try {
    for (const [i, url] of [
      "https://example.com/?recovery=a",
      "https://example.org/?recovery=b",
      "https://example.com/?recovery=a", // Preserve duplicate occurrence.
    ].entries()) {
      const tab = await browser.tabs.create({
        windowId, index: i + 1, url, title: `Probe ${i + 1}`,
        active: false, discarded: true, pinned: false,
      });
      created.push(tab.id);
    }
    groupId = await browser.tabs.group({
      createProperties: {windowId}, tabIds: created,
    });
    await browser.tabGroups.update(groupId, {
      title: "Group Rescue probe", color: "grey", collapsed: true,
    });
    return {
      before, windowId, created, groupId,
      group: await browser.tabGroups.get(groupId),
      tabs: await browser.tabs.query({windowId}),
      after: await browser.tabs.query({}),
    };
  } catch (error) {
    return {before, windowId, created, groupId, error: String(error)};
  }
}
await probeGroupRestore();
```

Record actual version/build ID, OS, permission manifest, output, and visual observations. Existing-tab URLs may be hidden without `tabs`; for a sensitive-state comparison use a separate disposable test harness granted `tabs`, not an unnecessary production permission. Compare sentinel tab IDs, indices, pinned status, active state within each window, and group memberships before/after; separately observe window focus.

Required browser cases:

| Case | Evidence required |
| --- | --- |
| Happy path plus duplicates | Three imported occurrences remain in order; title/grey/collapse round-trip; neutral tab active; imported tabs `discarded:true`; sentinel state unchanged. |
| Network behavior | With controlled local HTTP test endpoints and server logs, no imported request before activation; selecting one tab loads only that tab. A discarded flag alone is insufficient evidence of no network request. |
| Active tab collapse | Activate one probe tab, collapse group again, observe Firefox's visible-active-tab behavior. This intentionally loads a page. |
| Invalid create options | Active+discarded, pinned+discarded, and discarded `about:blank` reject; no automatic loaded fallback. |
| All nine colours and empty title | Round-trip each value; verify unknown colour is surfaced without losing created links. |
| Partial failure/cancel | Inject a rejected middle create, continue later valid tabs; cancel during a pending create; retained results and reports match actual IDs. |
| User closes destination | Stop; no tab appears in sentinel windows and retry never defaults there. |
| Retry while sentinel focused | Determine existing-group API/window behavior; no duplicate earlier successes; retry restores original relative order. |
| User moves/closes a created tab | Reconciliation detects conflict; no mutation of a moved tab in another window. |
| Containers | Test acknowledgment gate for default-context downgrade; later mapping tests require explicit live identities and permissions. |

Unit tests with a mocked browser should cover ownership checks, URL allowlisting, stable duplicate identities, sequential indexing, per-step outcomes, cancellation around awaits, and retry bookkeeping. These tests cannot establish actual Firefox grouping, focus, discarded loading, colour rendering, or saved-group persistence. Browser execution remains the Phase 1 gate before implementing or advertising the recovery workflow.
