# Packaged preview capacity and responsiveness

This harness exercises the unchanged production extension's file input,
application controller, native file reading, packaged module worker and UI in a
fresh disposable Firefox profile. Production permissions must be exactly
`["tabGroups"]` and `app/main.js` must supply `restoreAllowed: true`. The harness
never clicks restore, activates or opens an imported URL. Native isolation
remains outside this capacity experiment.

## Reproduction

The architect builds and runs Firefox; creating this harness did not run Firefox.
From the repository root, after the final source integration:

```sh
npm run build
python3 tests/browser/run-capacity.py --dist dist --output /tmp/group-rescue-capacity-run-01
```

Use a fresh output directory for each run. `--firefox /path/to/firefox` selects a
specific build. The harness refuses an occupied synthetic endpoint port 43120,
creates its own profile and Marionette port, verifies the active profile before
installing the temporary extension, and terminates only its owned process. It
never opens an existing user profile or modifies `dist`. Temporary installation
is confined to that profile. The output retains fixtures, hashes, results and
Firefox logs; the profile is removed at completion.

Generator-only validation does not launch Firefox:

```sh
python3 tests/browser/run-capacity.py --dist dist --generate-only --output /tmp/group-rescue-capacity-fixtures-01
node --check tests/browser/capacity-scenario.mjs
python3 -m py_compile tests/browser/run-capacity.py
```

`--generate-only` reads the compiled limits and verifies structural/byte budgets;
it is not a worker, browser or UI performance test. It reports
`browserExecuted: false` explicitly. Generated inputs are deterministic synthetic
plain JSON, not native Firefox captures or compressed-backup capacity evidence.
The capture helper is reused only for disposable-profile preferences and the
Marionette protocol; no capture code is executed.

## Inputs and acceptance

| Input | Expected behavior |
| --- | --- |
| `at-default-counts.json` | Exactly 2,000 saved groups, 20,000 tab occurrences and 500,000 history entries; `ok`. Initial DOM has 20 group cards and 200 tab rows. Show more exposes 40 cards without selection changes; searching the last group and last tab URL finds unrendered records; clearing search resets group pagination to 20. |
| `one-large-group.json` | One group with 20,000 tabs and 500,000 history entries; `ok`. Initial 100 tab rows, then 200 after Show more. |
| `over-groups.json` | Same boundary input plus one empty group; explicit `limit-exceeded`, no groups rendered. |
| `over-tabs.json` | Same boundary input plus one history-empty tab; explicit `limit-exceeded`, no groups rendered. |
| `over-history.json` | Same boundary input plus one history entry; explicit `limit-exceeded`, no groups rendered. |
| `over-input-bytes.json` | 32 MiB + 1 byte of whitespace; reject on `File.size`, before reading/parsing, with explicit processing-limit UI. This is deliberately not valid session JSON. |
| `many-diagnostics.json` | 150 invalid group candidates plus one valid group; `partial`, valid ten tabs retained. Only 100 diagnostic rows initially; explicit expansion exposes all 150. |
| `huge-display-strings.json` | One group/tab with approximately 1 MiB each of group title, tab title, URL and unsupported source color; `partial`. Imported text nodes and aria labels stay under 600 characters, an explicit shortening note appears, and search finds markers beyond all displayed excerpts. |

Every successful preview must keep restoration disabled and release the input
FileList. Count fixtures remain below input/expanded-byte, JSON-value/member and
nesting budgets. `fixture-manifest.json` records exact independent structural
counts, sizes and SHA-256 hashes. The complete output includes exact compiled
limits, package/helper/scenario hashes, Firefox version/build/platform/headless
state, profile preferences, wall durations, initial DOM cardinalities and
network observations.

After ordinary imports, the harness reimports the full boundary file and clicks
Cancel, then repeats with Clear. Each action is scheduled 50 ms after the actual
file-input change. The UI must still report pending work at the action; otherwise
that run fails rather than claiming it tested pending cancellation. It observes
for the configured 10-second deadline plus 500 ms: no stale group, filename or
FileList may reappear. A subsequent full import must succeed. This observes
pending UI lifecycle and stale-result protection; it does not instrument exactly
whether the file reader or worker had started at that instant.

## Responsiveness and resource interpretation

A 25 ms page timer records tick count and largest observed gap from the import
change through final render plus 100 ms. The default acceptance ceiling is
1,000 ms (`--max-heartbeat-gap-ms` changes and records that experiment parameter).
This is a coarse responsiveness gate, not a frame-rate guarantee. Worker CPU,
parsing time and page render time are not individually attributed. Search timings
for the count fixture include a 50 ms settling wait. Each huge-string search
separately records synchronous input dispatch/render duration, elapsed time with
a 100 ms settling wait, and the 25 ms timer's observed maximum gap; the same
recorded heartbeat ceiling applies. These are observations for the exact strings
and workload, not a general bound on full-source lowercasing CPU or allocation.
Short over-budget rejection still observes ticks
during the settling interval; it is not evidence of prolonged concurrent work.

On Linux, a separate Python thread samples the owned Firefox process tree's RSS
approximately every 100 ms. The report includes samples, stage labels and maximum
observed sum. Shared pages are counted per process, samples can miss true peaks,
and process creation/exit races can undercount. These numbers do not establish
unique memory, live-object retention, worker allocation bounds or secure erasure.
No RSS pass threshold is invented; measured capacity is restricted to the exact
recorded build, machine and workload. Non-Linux runs may report no RSS samples.

A loopback server records any request to the generated imported URLs; zero
requests is required. That observation covers only this synthetic endpoint and
does not assert that Firefox itself makes no unrelated background network traffic.
No additional permission or test-only restore gate is introduced.

## Preparation checks, not browser evidence

On 2026-11-16, Python and JavaScript syntax checks passed. Generator output under
`/tmp/group-rescue-capacity-generator-check-v2-20261116` had all eight fixtures
classified as expected by the compiled synchronous production parser under the
unchanged default limits. The largest count fixture had 2,000 groups, 20,000 tabs
and 200,000 history entries. These Node results do not certify Firefox capacity.

The additional native-reader mock regressions in `tests/m1-worker.test.mjs`
exercise completed-read cleanup, pre-abort/size checks, actual `abort()` dispatch
on a controlled loading reader, deadline, errors, late callbacks and replacement
reads. An isolated compiled-source run passed 20 tests including nine reader
subcases. These are controlled unit observations, not a native-browser abort
measurement. Actual production import in the browser harness uses Firefox's
native reader without a replacement implementation.

## Architect execution — 2026-11-16

The architect subsequently ran the complete harness against the final package
on Firefox 147.0.4 build 20260213221455 Linux headless: all 16 checks passed.
Results are preserved at [preview-capacity.json](../evidence/preview-capacity.json),
with package/harness hashes verified against final files. Original output:
`/tmp/group-rescue-capacity-architect-20261116-01`.

The count-boundary import completed in about 646 ms including the settling wait,
with 20 cards / 200 rows initially and a largest observed timer gap of 93 ms.
Full-source searches beyond the 1 MiB excerpts took 2–9 ms synchronous dispatch
on this workload. These are observations for this build/machine, not general
performance guarantees. Both pending interruption observations lasted 10.5
seconds, reimport succeeded, and no synthetic endpoint requests occurred.
