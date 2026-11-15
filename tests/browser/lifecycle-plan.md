# Disposable document lifecycle verification

Run `run-lifecycle.py` against a stable packaged extension using a fresh output
directory. The normal production document is tested after a real import: Clear
releases its file/DOM selection references, reload has no imported records, and
closing/reopening does not automatically import the old backup.

Deterministic in-flight cases use a separate disposable extension clone. A
false-gate page constructs the real packaged WorkerRecoveryParser but holds its
result message before the supervisor receives it. Clear must invoke termination;
reload and close must reopen empty without stale publication or automatic reads.
The test does not infer OS worker shutdown or secure erasure from empty UI.

Test-only recovery pages each create their own app/restorer in their document.
The wrapper awaits the real native windows.create or tabs.create, records its
actual IDs, then holds the response before the controller can bookkeep it. This
is explicitly an already-fulfilled native effect with a held response, not a
claim to pause Firefox before it creates a tab. Reload/close must preserve those
native IDs, and a new controller must reject old plan/operation IDs. A separate
observer page can query IDs but owns no recovery controller or continuation.

No query/hash setting enables production restoration. All instrumentation and
extra tabGroups permission are limited to the temporary clone; the production
package and its false gate remain unchanged. The known atomic isolation failure
is not rerun or waived by these lifecycle observations.

```sh
python3 tests/browser/run-lifecycle.py --dist /absolute/main/dist --fixtures /absolute/main/fixtures/m1 --output /tmp/group-rescue-lifecycle-new-run
```

Use one browser runner at a time: fixture HTTP port 43119 is reserved only after
successful binding, Marionette uses a fresh port, and the temporary Firefox
profile identity is checked. The runner records exact package/harness hashes,
browser build, bounded observation intervals, native IDs and failure reports;
it never overwrites prior evidence or terminates another browser process.
