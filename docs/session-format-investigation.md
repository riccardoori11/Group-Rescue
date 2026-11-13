# Session format investigation

Checked 2026-11-01. Research only: no extension implementation, genuine user backup, decoder execution, Firefox fixture capture, or browser restoration test was performed. Examples below are invented structural examples, not files produced by Firefox. This report follows AGENTS.md, research.md, and codex/agents/session_parser.toml.

## Evidence and reproducibility

Authoritative Mozilla source was read through web tools. Searchfox snapshots were dated October 23–26 and raw `main` pages had different crawl dates, so they are not one coherent revision. To resolve that limitation, the public GitHub repository index was fetched, yielding revision **e924f94175311819d7b549a732d0d8ee1263b31d**. Six relevant files at that exact revision were downloaded to temporary storage and read: IOUtils.h/.cpp, SessionFile.sys.mjs, SessionStore.sys.mjs, TabState.sys.mjs, and TabGroupState.sys.mjs. Revision-pinned links below identify that inspection; `main` web links identify supplementary observations. This is source inspection evidence, not execution evidence. No backup contents were uploaded.

## Compressed input

The Mozilla wrapper is twelve bytes followed by an LZ4 block:

| Offset | Length | Meaning |
| --- | --- | --- |
| 0 | 8 | Hex `6d 6f 7a 4c 7a 34 30 00`, equivalent to `mozLz40\0` |
| 8 | 4 | **Unsigned** 32-bit uncompressed byte size, little endian |
| 12 | remaining | Compressed content |

This differs from a standard LZ4 frame. The header also defines an encryption wrapper `mozEnc0\0`, whose body needs Firefox's keystore; compression occurs before encryption. Both layouts are source-verified in [IOUtils.h, classes MozLZ4 and Encryption](https://github.com/mozilla-firefox/firefox/blob/e924f94175311819d7b549a732d0d8ee1263b31d/xpcom/ioutils/IOUtils.h#L771).

Mozilla's decompressor rejects a short header and wrong magic, reads the size as uint32, and allocates before decoding. Zero size returns empty bytes; compression of empty input can produce just the header. Its decoded result is resized to the actual output length; it does **not** enforce equality with the advertised size. Proposed MVP policy is stricter: bound the advertised size before allocation, reject size mismatch, and reject an empty decoded session as invalid JSON/session input. A strict mismatch rejection is our policy, not Firefox equivalence. [IOUtils.cpp, MozLZ4::Compress/Decompress](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/xpcom/ioutils/IOUtils.cpp).

Current source conditionally encrypts session writes when both `browser.sessionstore.encryption.available` and `.enabled` are true, while keeping the same session filenames. The file reader requests decryption before decompression when available. This establishes an unsupported input category; it does not establish release availability, default preferences, or frequency among real backups. [SessionWriter write](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/sessionstore/SessionWriter.sys.mjs), [SessionFile read](https://github.com/mozilla-firefox/firefox/blob/e924f94175311819d7b549a732d0d8ee1263b31d/browser/components/sessionstore/SessionFile.sys.mjs#L214).

Proposed recognition: inspect bytes, accept bounded UTF-8 JSON or the exact Mozilla LZ4 wrapper, detect `mozEnc` as unsupported encryption, and report other binary formats explicitly. Do not guess format from `.jsonlz4` or attempt an alternate decode after a recognized wrapper fails.

## Extraction paths

Source establishes these distinct group locations:

| Group metadata path | Tab data and association |
| --- | --- |
| `savedGroups[g]` | `savedGroups[g].tabs[t].state` |
| `windows[w].groups[g]` | Filter `windows[w].tabs[t]` by `tab.groupId === group.id`, retaining window tab order |
| `_closedWindows[w].groups[g]` | Same association against `_closedWindows[w].tabs[t]`; group entries can also contain saved-group data |
| `windows[w].closedGroups[g]` | `windows[w].closedGroups[g].tabs[t].state` |
| `_closedWindows[w].closedGroups[g]` | `_closedWindows[w].closedGroups[g].tabs[t].state` |

Closed-window groups can share saved-group records with top-level `savedGroups`; closing a window converts group records and hydrates wrapped tabs. Firefox's restore code explicitly unwraps `tabs.map(tab => tab.state)`. A plain `groups` pass alone misses `closedGroups`. [SessionStore window typedef, saveOpenTabGroupsOnClose, createTabsForSavedOrClosedTabGroup](https://github.com/mozilla-firefox/firefox/blob/e924f94175311819d7b549a732d0d8ee1263b31d/browser/components/sessionstore/SessionStore.sys.mjs#L9).

The schema requires root `version` and `windows` but describes `savedGroups` only as an array; it does not fully define native group metadata. Schema validation alone cannot establish a supported group layout. [Mozilla session schema](https://raw.githubusercontent.com/mozilla-firefox/firefox/main/browser/components/sessionstore/session.schema.json).

Invented minimal saved-group illustration (not a complete schema fixture):

```json
{
  "version": ["sessionrestore", 1],
  "windows": [],
  "savedGroups": [{
    "id": "saved-example", "name": "Research", "color": "gray",
    "collapsed": true, "saved": true,
    "tabs": [{"state": {"entries": [
      {"url": "https://example.test/old", "title": "Old"},
      {"url": "https://example.test/current", "title": "Current"}
    ], "index": 2}}]
  }]
}
```

Proposed extraction chooses `/current`; it must not treat the wrapper itself as tab state or flatten both history entries into separate tabs. An open-window example instead uses `groups: [{"id":"g","name":"Work",...}]` alongside `tabs: [{"groupId":"g","entries":[...],"index":1}]`.

## History and metadata

Tab state defines `index` as the **one-based active history entry**. Closed/saved tab records wrap it in `.state`; wrapper `title` can differ from history-entry title. `userContextId` is the container identifier, with zero the default. `requestedIndex`, `userTypedValue`, and `canonicalUrl` have separate meanings and are not automatic replacements for the active history URL. [TabState definitions](https://github.com/mozilla-firefox/firefox/blob/e924f94175311819d7b549a732d0d8ee1263b31d/browser/components/sessionstore/TabState.sys.mjs#L6).

Firefox's `historyIndex` helper uses `(tabData.index || tabData.entries.length) - 1`: an absent index means the final entry. The saved-group formatter separately computes a wrapper display title with clamped indexing; do not infer the current URL from that title. [SessionStore historyIndex](https://github.com/mozilla-firefox/firefox/blob/e924f94175311819d7b549a732d0d8ee1263b31d/browser/components/sessionstore/SessionStore.sys.mjs#L9447).

Group data fields are `id` (string), `name`, `color`, `collapsed`, and optional `saveOnWindowClose`. Internal colors are `blue`, `purple`, `cyan`, `orange`, `yellow`, `pink`, `green`, `gray`, `red`. Saved records add `saved`, `closedAt`, optional source/window IDs and `removeAfterRestore`; saved tabs can omit original `pos`. These fields describe Firefox's internal state, not a public restoration API. [TabGroupState definitions](https://github.com/mozilla-firefox/firefox/blob/e924f94175311819d7b549a732d0d8ee1263b31d/browser/components/sessionstore/TabGroupState.sys.mjs#L9).

Proposed normalization maps `name` to `title`, internal `gray` to public `grey` after API enum verification, preserves unknown source colors with a warning, and omits invalid metadata instead of coercing it. Source IDs identify imported records and must never become live browser group IDs.

## Proposed parser boundary and damaged input policy

The integration proposal is [src/types/recovery.ts](../src/types/recovery.ts), reviewed during this investigation; no source file was changed by this investigator. Keep each group/tab's structural source path and ordinal; preserve duplicate URLs and malformed items in the preview with diagnostics. Raw cookies, form data, session storage, extra history, images, and arbitrary imported properties must not cross into restoration.

Return `ok`, `partial`, `unsupported`, `invalid`, or `limit-exceeded`, distinguishing unreadable data from a supported session containing zero groups. A recognized but malformed individual collection should produce an explicit diagnostic while independent valid collections remain inspectable. Unknown versions/layouts need an unsupported result, not a misleading empty success.

Recommended policies, not claims about Firefox behavior:

- Enforce input/expanded byte limits, depth, aggregate tabs/groups/history entries and cancellation in a worker. A byte-size bound alone does not bound parsed object count or recursion depth.
- Validate only own properties and construct fresh records; never merge untrusted objects into application defaults. Avoid prototype-key hazards with Maps and explicit field reads.
- For missing history index use the documented final-entry rule. For non-integer, zero, negative or out-of-range index, preserve the tab with `invalid-history`; offer separately labelled manual alternatives if desired. Do not silently select another history URL.
- Only valid absolute HTTP/HTTPS URLs are automatically eligible. Keep `about:`, `file:`, `javascript:`, `data:`, extension URLs and malformed URLs visible with reasons. A safe earlier history entry does not justify substituting it for an unsupported current entry.
- A missing group definition with matching `groupId` tabs should yield a clearly labelled recovered group with diagnostics, scoped to its containing window. Conflicting definitions must remain distinguishable.
- Treat cross-collection copies as potential alternate sources. Do not concatenate them, deduplicate tabs by URL, or merge groups solely by ID. Preserve conflicting copies and explicit provenance; merge only under a separately tested equivalence rule.
- Unknown extra fields are tolerable; a recognized group path with an unexpected direct-versus-wrapped tab shape is a layout diagnostic. Do not claim historical adapter support without fixtures.
- Do not regex-salvage truncated JSON or guess through damaged compressed bytes in the MVP. Valid sibling records in parseable JSON remain recoverable; a compression/JSON failure should name the failure stage.

## Required evidence before implementation is called validated

Automated tests should cover every path above, both wrapper forms appropriate to their adapters, current entry at first/middle/last position, absent/invalid index, duplicate URLs, equal IDs across windows, missing/conflicting metadata, same saved group in multiple collections, mixed supported/unsupported schemes, non-default containers, malicious titles/prototype keys, bad UTF-8, bookmark JSON with the same compression wrapper, future versions, truncated headers/blocks/JSON, zero and excessive size headers, output-size mismatch, bad LZ4 offsets, count/depth limits, and cancellation. Tests should assert exact paths and item counts as well as recovered URLs.

Next obtain controlled backups from disposable Firefox release and ESR profiles: open group, explicitly saved group, unsaved closed group, closed window, groups with history navigation and duplicate links. Record Firefox version/build/channel, preferences, scenario, encoding signature, capture method and fixture hash. Store only synthetic browsing data. Compare expected tab order and active URL manually. Encrypted and unencrypted captures need separate results. No such captures or tests occurred here, and no release/version compatibility range has been established.
