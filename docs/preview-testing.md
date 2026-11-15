# Try the local preview

Build from the main worktree using Node22 or later:

```sh
cd /home/riccardo/project
npm run build
```

In Firefox:

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on** and select
   `/home/riccardo/project/dist/manifest.json`.
3. Open **Group Rescue Preview** from the extensions menu/toolbar. Its action
   opens a full extension tab so closing an action popup cannot interrupt import.
4. Choose a local backup copy. To start with synthetic data, select
   `/home/riccardo/project/fixtures/m1/saved-group.jsonlz4`.
5. Inspect groups, search titles/URLs, and change individual selections. Clear
   loaded backup when finished. Reimporting the same file starts a fresh preview.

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

**Restore is disabled in the normal preview.** The known concurrent-user-move
isolation failure is unresolved; there is no URL, preference or UI bypass. The
preview requests no browser-data permissions. It does not touch existing groups
or tabs during import/selection. Its action intentionally opens the preview tab.

The test harness may create a separate extension clone with tabGroups permission
and a test-only bootstrap in a disposable Firefox profile. That validates the
complete recovery path without granting this capability to the normal preview.
A passing ordinary recovery scenario does not fix the isolation counterexample.

Run `npm run check` for the build, component suites and application tests.
Actual Firefox integration evidence is recorded separately from Node tests;
see [M1 status](m1-integration-status.md) for current validation and open gates.
