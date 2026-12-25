# Try the local preview

Build from the main worktree using Node22 or later:

```sh
cd /home/riccardo/project
npm run build
```

In Firefox:

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on** and select
   `/home/riccardo/project/dist/manifest.json`. Only the `dist/` directory is
   loadable; the source manifest is deliberately named `src/manifest.source.json`.
3. Open **Group Rescue** from the extensions menu/toolbar. Its action
   opens a full extension tab so closing an action popup cannot interrupt import.
4. Choose a local backup copy. To start with synthetic data, select
   `/home/riccardo/project/fixtures/m1/saved-group.jsonlz4`.
5. Inspect groups, search titles/URLs, and change individual selections. Clear
   loaded backup when finished. Reimporting the same file starts a fresh preview.

Large previews show an initial page of groups and tabs, with explicit **Show more**
controls to reveal the remaining records. Search covers the entire imported
backup, including groups and tabs not displayed yet. Selections survive searches;
the selection summary counts the whole selected group.
Long names and URLs use display excerpts; search checks the complete text and
the original URL is retained for recovery.

For a hand-authored synthetic example covering all five collection locations,
select `/home/riccardo/project/fixtures/collections/session.json`. This additional
fixture is generated test data, not a Firefox capture.

This follows Mozilla's [temporary installation instructions](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/).
The temporary extension is removed when Firefox restarts. Use **Reload** on the
about:debugging entry after rebuilding. Preserve the compiled directory tree;
the worker is a local packaged module, not a remote or inline script.

The adapters read savedGroups and the groups/closedGroups collections in windows
and _closedWindows from supported unencrypted Firefox sessionrestore-v1 backups.
Window records do not necessarily describe windows still open at backup time.
Missing or conflicting definitions produce clearly marked inferred groups where
valid tab references survive. Direct and embedded tab-state copies are shown as
separate candidates with warnings; they are not silently combined or deduplicated.
Unknown layouts are diagnosed explicitly; an unsupported layout is not reported
as an ordinary empty backup. Filenames
are not used to infer format, including dated upgrade backups. Imported data
stays in memory; no raw file is persisted or sent to a server, and preview does
not load favicons or imported pages. Clearing releases application/UI references,
not a promise of secure browser-memory erasure.

**Restore is enabled (since 2026-11-16).** The extension requests only the
`tabGroups` permission. Import and selection never touch existing groups or
tabs; recovery opens a new window and adds only the selected tabs. If the window
or its tabs change while recovery runs, it stops and reports per-tab outcomes;
it never moves, closes or recreates tabs to compensate. A tab moved at the exact
moment Firefox groups can still be pulled into the recovery window. This
residual race is accepted (AGENTS.md "Isolation Policy") and disclosed in the
UI. Its action intentionally opens the extension tab.

`tests/browser/run-import.py` exercises import, an ordinary recovery and an
anchor-removal interference recovery through the shipped package.

Run `npm run check` for the build, component suites and application tests.
Actual Firefox integration evidence is recorded separately from Node tests;
see [M1 status](m1-integration-status.md) for current validation and open gates.
