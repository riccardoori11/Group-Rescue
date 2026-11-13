Research question: **Which specific Firefox extension is worth building for a target of roughly 1,000 users?**

Research checked **October 23, 2026**. The target is approximately 1,000 distinct people who actually use the feature over time. There is no added requirement for revenue, monthly activity, or a particular programming language.

**Recommendation: build “Group Rescue,” a Firefox extension that selectively recovers native tab groups from Firefox’s own session backup files.** This is a working name.

The concrete promise: **“Choose a Firefox backup, find your missing saved group, and restore that group with its name, colour, and tab order.”** The extension works locally and can help after an incident even if it was not installed beforehand, provided a readable backup containing the missing group still exists.

My assessment: the problem is documented, the necessary browser APIs exist, and there is a specific gap in a major competing importer. Reaching 1,000 users remains an acquisition hypothesis. This report recommends a focused prototype and validation, not a guaranteed user count.

**1. The exact person and situation**

The first audience is desktop Firefox users who organize research, study, or project work in native tab groups, including Firefox’s “Save and close group” feature.

Example: yesterday you had a purple group called “Thesis sources” containing 32 tabs. Today that group is missing. You already have new work open and want those 32 tabs back. One older Firefox backup still contains the group.

Group Rescue lets you select that backup, preview “Thesis sources,” and recreate it as a native group in a new window. Other groups in the backup stay unopened. Existing windows stay in place. The first version restores a previously closed group as an **open native group with unloaded background tabs**; you can then use Firefox’s own “Save and close group” action.

That is the entire initial product. Its distinguishing task is **selective recovery of saved, closed native groups from an existing Firefox backup**.

**2. Evidence that people need this**

| Evidence | What was actually found | What it establishes |
|---|---|---|
| Mozilla Support discussion, January 17–20, 2026 | A user extracted lost groups and URLs but then asked how to put them back into Firefox’s group interface. A support volunteer explained whole-session rollback and said they did not know a partial restoration method. | A direct request for the proposed workflow, even after link extraction has succeeded. [Support discussion](https://support.mozilla.org/en-US/questions/1530376) |
| Tab Session Manager issue #1579, opened January 29, 2026; still open when checked | The reporter distinguishes native groups closed with “Save and close” from ordinary open groups and reports those closed groups missing from restored sessions. Their reported version was 7.2.1. | Evidence of a specific user problem; the issue alone does not prove every later version has that behaviour. [Issue and clarification](https://github.com/sienori/Tab-Session-Manager/issues/1579) |
| Tab Session Manager 7.4.0 release source | The native backup conversion function iterates through open windows and their tabs. It does not read the top-level savedGroups collection or preserve native group definitions in that conversion. | Direct source evidence of a recovery gap in the current listed release, beyond an old complaint. [Importer at release commit](https://github.com/sienori/Tab-Session-Manager/blob/737f15886b04b6e4aaa2d1b62b51b854ed4a8270/src/options/components/ImportSessionsComponent.js#L210) |
| Mozilla bug #2080608, open when checked | A reporter describes an existing backup whose inconsistent group references cause Firefox’s whole-session restore to stop early. Their report includes a reproduction and a proposed patch. | Some session files contain useful URLs even when native restoration fails. This is a reporter’s finding; I did not reproduce it. [Bug report](https://bugzilla.mozilla.org/show_bug.cgi?id=2080608) |

There is also contrary evidence to account for: **Mozilla is fixing session restoration.** Bug #1973441, concerning saved groups after crashes, is marked RESOLVED FIXED for Firefox 158. It would be inaccurate to pitch that particular bug as universally unresolved. The opportunity here is selecting and rebuilding groups from surviving historical files, including files created before a fix. [Bug status and tracking flags](https://bugzilla.mozilla.org/show_bug.cgi?id=1973441).

These reports establish pain and workarounds. They do not establish how often the problem occurs or how many affected people would install this extension.

**3. What already exists, and the remaining gap**

There is substantial competition in tab management. A generic “save your tabs” extension would enter a well-served category.

| Existing solution | What it already covers | Difference from the proposed project |
|---|---|---|
| **Tab Session Manager** | Automatic snapshots, session management, native group support, and import of Firefox .jsonlz4/.baklz4 backups. Its listed current version is 7.4.0. | Its release-source native-file converter omits savedGroups and group definitions. This finding concerns that import path, not all group handling in the extension. [Listing](https://addons.mozilla.org/en-US/firefox/addon/tab-session-manager/), [import documentation](https://github.com/sienori/Tab-Session-Manager/wiki/Q%26A%3A-How-to-import-sessions-from-other-extensions), [release source](https://github.com/sienori/Tab-Session-Manager/blob/737f15886b04b6e4aaa2d1b62b51b854ed4a8270/src/options/components/ImportSessionsComponent.js#L210) |
| **Session History Scrounger** | Reads Firefox backups locally, extracts URLs, shows group names, and saves a clickable HTML list or decompressed JSON. | It is already a useful recovery tool. The proposed extension adds direct restoration of a selected group into Firefox’s native interface. [Developer’s tool](https://www.jeffersonscher.com/ffu/scrounger.html) |
| **FF Session Importer 1.0** | Its listing describes local import of compressed Firefox session files into browser windows. | The listing does not document selective recovery of saved, closed groups with native metadata. Its packaged implementation was not inspected, so this is a documentation gap, not proof of absence. [Listing](https://addons.mozilla.org/en-US/firefox/addon/ff-session-importer/) |
| **Tab_Recover 0.2.1** | Reads native backups through a separately installed desktop helper, restores tabs into windows, can skip already-open URLs, and preserves pinned tabs. | I inspected its distributed extension package. Its restoration code creates windows and pins tabs; it has no native-group creation or per-group selection. The separate helper was not inspected. [Listing](https://addons.mozilla.org/en-US/firefox/addon/tab_recover/), [public package](https://addons.mozilla.org/firefox/downloads/latest/tab_recover/addon-latest.xpi) |
| **Tab Backup and Tab Stash** | Already save and restore native groups through their own backup/stash workflows. | Their inspected listings do not document this precise native-session-file recovery workflow. Group preservation by itself is already available. [Tab Backup](https://addons.mozilla.org/en-US/firefox/addon/tab-backup-stash/), [Tab Stash](https://addons.mozilla.org/en-US/firefox/addon/tab-stash/) |

The defensible opportunity is therefore a combination: **read an existing Firefox backup, include its saved/closed groups, preview them, and selectively recreate native groups without installing a desktop helper.**

I found no confirmed equivalent for that complete workflow among the inspected tools. That is a bounded research finding, not proof that nobody has implemented it. Search indexing is incomplete, some catalog pages were inaccessible, and some competitors were assessed from documentation rather than execution. Repeat the comparison before a substantial build; an existing solution could improve quickly.

**4. The first release, specified**

Use a full extension tab with two screens. A toolbar popup should only open that tab.

**Screen A: choose a backup.**

Explain how to find the active profile through about:support and locate sessionstore-backups. Tell the user to copy the backup files somewhere safe before experimenting. They choose one copied file through a normal file picker.

Accept recovery.jsonlz4, recovery.baklz4, previous.jsonlz4, upgrade.jsonlz4 files with build-ID suffixes, and decompressed Firefox session JSON. Recognize the content rather than trusting the extension. Reject bookmark backups even though those can also use .jsonlz4. [Backup file descriptions](https://support.mozilla.org/en-US/questions/1530376).

Mozilla’s recovery instructions explain how to locate and copy session backups. Exact directories differ between operating systems and installations, so link to the profile instructions instead of assuming one Linux package layout. [Mozilla recovery instructions](https://support.mozilla.org/en-US/kb/how-restore-browsing-session-backup), [profile locations](https://support.mozilla.org/en-US/kb/profiles-where-firefox-stores-user-data).

**Screen B: select and recover a group.**

Show a list divided into saved/closed groups and groups belonging to recorded windows. Each row contains its name, colour, number of recoverable links, and an expandable ordered preview. Search names and URLs locally.

A mock example using invented data:

    Backup: upgrade.jsonlz4-20261020090000

    Saved and closed groups
    [x] Thesis sources       purple    32 recoverable links
    [ ] Apartment search     blue      18 recoverable links

    [Restore selected group in a new window]

    Result: 32 links restored as “Thesis sources”.
    Pages load when you select their tabs.

The main action creates a separate window and reconstructs only the selected group. Recoverable URLs, their order, and supported group metadata are the first release’s output. Show skipped items and failures individually.

The MVP includes:

1. Local reading and decompression of one user-selected native session file.
2. Explicit handling of top-level savedGroups, plus native groups recorded in open and closed windows.
3. Preview and selection of one group, including individual tab deselection.
4. Recreation of its name, supported colour, collapsed state, and ordered HTTP/HTTPS tabs.
5. Unloaded background tabs, a progress indicator, cancellation between tab creations, and an accurate partial-success report.
6. A local “Clear loaded backup” action that drops the loaded data from application state.

A group with no recoverable URLs cannot be restored. Unsupported entries remain visible with a reason. Preserve duplicate URLs by default because separate tabs may be intentional.

Keep containers outside automatic restoration in version one: identify container-tagged entries and require the user to acknowledge opening them in the default context, or leave those entries unselected. A later version can offer explicit container mapping.

**5. Why it is technically feasible**

This can use ordinary Firefox extension APIs. It does not need private Firefox APIs or privileged browser-console scripts.

| Stage | Concrete mechanism | Output |
|---|---|---|
| File input | HTML file picker and DOM File API in an extension page | Bytes from the file the user selected. [MDN file handling](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Working_with_files) |
| Decode | Validate Mozilla’s compressed wrapper; decompress with a bundled LZ4 decoder in a worker; parse JSON | A bounded session object. Mozilla’s compression wrapper differs from a standard LZ4 frame. [Format discussion and decoder references](https://github.com/ip7z/7zip/issues/185) |
| Extract | Separate adapters for saved groups and window groups, using Firefox’s session and group-state structures | Plain records containing group metadata and recoverable tab URLs. [Session schema](https://searchfox.org/firefox-main/source/browser/components/sessionstore/session.schema.json), [group-state source](https://searchfox.org/firefox-main/source/browser/components/sessionstore/TabGroupState.sys.mjs) |
| Recreate tabs | Create a new window with a neutral active tab, then create selected URL tabs with active:false and discarded:true | Tabs that wait to load until selected. [tabs.create](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/create) |
| Recreate group | Call tabs.group, then tabGroups.update with the recovered title, colour, and collapsed state | A native Firefox tab group. [Grouping API](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/group), [metadata API](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups/update) |

Mozilla’s compatibility data lists tabs.group from desktop Firefox 138 and tabGroups.update from 139. The technical API floor is therefore **Firefox 139**, subject to testing and session-format support. These APIs are not listed as supported on Firefox for Android; launch for desktop. [Tabs compatibility data](https://raw.githubusercontent.com/mdn/browser-compat-data/main/webextensions/api/tabs.json), [group compatibility data](https://raw.githubusercontent.com/mdn/browser-compat-data/main/webextensions/api/tabGroups.json).

The parser needs actual format adapters. Saved-group tab records may wrap their state differently from ordinary window tabs. Resolve the current history entry using the stored index, rather than taking the first URL in each tab’s history. Translate serialized group names into the WebExtension API’s title field. Convert colour spelling where required, rather than assuming internal and public enumerations match. [Group-state definitions](https://searchfox.org/firefox-main/source/browser/components/sessionstore/TabGroupState.sys.mjs), [session schema](https://searchfox.org/firefox-main/source/browser/components/sessionstore/session.schema.json).

Request the tabGroups permission. Add other permissions only for features that actually require them. The MVP does not need website content scripts, access to every website, or a native messaging helper: the file supplies its URLs, and the browser APIs create the output. The public grouping APIs do not require the broad tabs permission merely to group tabs. [MDN tabGroups permissions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups).

Do not call internal SessionStore methods from the extension. Its documentation describes Firefox internals, not an additional WebExtension API. In particular, version one should not promise to directly repopulate Firefox’s saved-and-closed group registry. Restoring an open group is the supported output described here. [Internal SessionStore reference](https://firefox-source-docs.mozilla.org/browser/components/sessionstore/docs/api.html).

**6. Limits and failures to handle**

The important product limit belongs beside the file picker: **recovery needs a surviving file containing the missing links.** If the relevant data was overwritten, never saved, or removed, the extension cannot reconstruct it.

The product restores a group’s link collection and layout. It does not recreate logged-in state, unsent forms, page contents, back/forward history, or Tree Style Tab/Sidebery trees. Firefox session files can contain substantially more private state than this product needs, including history and form data; extract only the required fields and do not persist the raw file. [Mozilla session architecture](https://firefox-source-docs.mozilla.org/browser/components/sessionstore/docs/index.html).

Implementation requirements:

- Decode in a worker with cancellation and explicit limits on input size, expanded size, nesting, and record counts. Reject implausible length headers before allocation.
- Render imported titles and names as text. Allow only HTTP/HTTPS for automatic restoration; list other schemes as skipped.
- Do not fetch favicons or previews while inspecting a backup. Parsing and previewing should produce no network requests.
- Explain that selecting a restored tab will contact its website normally. “Local processing” describes backup handling.
- Generate fresh browser group IDs. IDs in old session files are identifiers within those files, not valid current WebExtension group IDs.
- If group metadata is incomplete, report that and offer the recoverable links under an explicitly named recovered group. Do not silently discard later tabs because one reference is invalid.
- Record which tabs were successfully created so retrying a failed step does not reopen every earlier success.
- Treat unknown session layouts as unsupported, not as proof that a file contains no groups.

**7. How this could reach approximately 1,000 people**

This is an episodic recovery utility. Someone can receive substantial value once and then uninstall it. That fits the stated cumulative-user objective, but retention would be a separate challenge.

There is an established Firefox tab-management audience: the retrieved Tab Session Manager listing displayed **172,116 users**. Conversely, retrieved FF Session Importer snapshots displayed only **18–28 users**, and Tab_Recover displayed **1**. These are store listing snapshots, not verified successful recoveries or acquisition forecasts. The low counts are a serious reminder that a useful niche does not distribute itself. [Tab Session Manager](https://addons.mozilla.org/en-US/firefox/addon/tab-session-manager/), [FF Session Importer](https://addons.mozilla.org/en-GB/firefox/addon/ff-session-importer/), [Tab_Recover](https://addons.mozilla.org/en-US/firefox/addon/tab_recover/).

A concrete distribution plan:

1. Publish a free AMO listing and a short demonstration showing one lost, closed group recovered from a copied backup.
2. Publish a useful troubleshooting page answering “recover Firefox saved tab groups from previous.jsonlz4.” Include the native recovery options, Scrounger, the extension’s limits, and instructions for preserving copies.
3. Ask Firefox support volunteers and relevant extension maintainers to evaluate the working tool with synthetic fixtures. A trusted recommendation is the hypothesis to test; their endorsement cannot be assumed.
4. Share a reproducible demonstration in relevant Firefox communities where project posts are allowed. Respond to current recovery discussions only when the tool fits the reported situation.
5. Document successful recovery cases and fix the file layouts that real users encounter. Never ask people to publish raw profiles or session backups in public issues.

No keyword volume, conversion rate, or time to 1,000 was established in this research. Do not turn a support thread’s views into a user forecast.

For the CV, keep downloads, store-reported users, and completed recoveries separate. Without accounts or consented analytics, exact distinct-person measurement is unavailable. Prefer an honest statement such as “approximately 1,000 store-reported users” when that is the available evidence.

**8. First implementation milestone and decision criteria**

The first milestone is a technical demonstration using backups created in disposable Firefox profiles:

- One file with an open native group, one saved/closed native group, and an unrelated current window.
- Load the copied file, select only the saved group, and recreate its links, name, colour, and order.
- Confirm unrelated windows are untouched and imported pages remain unloaded until selected.
- Cover closed-window groups, wrapped tab states, duplicate links, missing groups, invalid URLs, malformed compression, and partial restoration failures.
- Test the current desktop release and a supported ESR. Advertise older versions or backup layouts only after testing them.

This is a proposed validation plan; no extension prototype was executed during this research.

Then observe ten people from the target audience using it, ideally including people with an actual missing-group incident. Synthetic fixtures establish correctness; actual incidents establish usefulness. A reasonable first gate is that most can complete recovery without manual JSON editing or developer coaching.

Continue if the tool recovers groups that existing workflows leave awkward to rebuild, and at least one discovery channel produces additional users who complete the task. Reconsider if existing tools already satisfy those users, useful backups rarely survive, or locating files defeats most attempts. These are decision rules, not measured results.

**9. Scope and connection to your C++ internship aim**

Build the Firefox interface in TypeScript and keep the decoder/parser isolated. If you still want substantive C++ work, a bounded parser compiled to WebAssembly is a possible later component, with native fuzzing, malformed-input tests, and memory benchmarks. C++ is optional for the 1,000-user goal and should earn its place through useful engineering.

Your interpreter can remain the central evidence of C++ ability. A shipped extension adds evidence that you found a concrete problem, delivered a usable fix, supported people, and maintained software. Do not label a TypeScript extension as a C++ project unless it contains substantial C++ work.

Keep AI organization, cross-device sync, a general tab manager, scheduled backups, and support for other browsers outside the first release. Each creates another product to maintain and weakens the narrow recovery demonstration.

**10. Research boundaries and rejected directions**

I checked Mozilla support discussions, current bug statuses, official APIs and compatibility data, competing AMO listings, and relevant implementation source. Two initially plausible ideas were rejected because current add-ons already cover them: per-bookmark container assignment and sanitized network-trace export. [Bookmark Containers](https://addons.mozilla.org/en-US/firefox/addon/bookmark-containers/), [HTTP Header Network Monitoring](https://addons.mozilla.org/en-US/firefox/addon/http-header-network-monitoring/).

For reproducibility, the Tab Session Manager importer was inspected at release commit **737f15886b04b6e4aaa2d1b62b51b854ed4a8270**, associated with version 7.4.0. The conversion starts at source line 210. [Release history](https://github.com/sienori/Tab-Session-Manager/releases), [exact source](https://raw.githubusercontent.com/sienori/Tab-Session-Manager/737f15886b04b6e4aaa2d1b62b51b854ed4a8270/src/options/components/ImportSessionsComponent.js).

The downloaded Tab_Recover package identified itself as **0.2.1**. Its popup/popup.js restoration routine, lines 113–170, opens URLs as windows; background.js calls a native helper. Package SHA-256: **948021906af500feea13d6b748168cfcb51f33b6a3ab1b1d8485c1e41ecdefad**. It was read as an archive, not installed or executed. The “latest” download URL can change, so the version and hash identify what was inspected. [Developer-distributed package](https://addons.mozilla.org/firefox/downloads/latest/tab_recover/addon-latest.xpi).

The supported conclusion is that **selective native-group recovery is worth testing as a focused extension**, with a directly observed gap in existing recovery paths. Market size, adoption, and all session-format edge cases remain unvalidated.

Missing group → surviving Firefox backup → local group preview → select the lost group → recreate a native group with ordered, unloaded tabs → recover that piece of work.
