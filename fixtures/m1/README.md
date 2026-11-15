# M1 fixture archive

The saved-group fixture was captured on Firefox **147.0.4**, build
**20260213221455**, Linux headless, in a fresh disposable profile. Its exact
browser revision, preferences, generator hashes and file hashes are recorded in
[provenance.json](provenance.json).

`saved-group.jsonlz4` is a sanitized projection of an actual native saved group,
recompressed by Firefox. `saved-group.json` is the readable equivalent. The
allowlist keeps only the session envelope, group metadata and synthetic history
URL/title/index fields; IDs are normalized and window/profile/private state is
omitted. No user backup or real browsing history is included.

[saved-group.expected.json](saved-group.expected.json) was specified independently
of the parser and restorer. It defines all five occurrences and the selected
subset, not just a list of URLs:

| Source ordinal | Case | Selection |
| --- | --- | --- |
| 0 | Duplicate URL; current history entry 2 of 3 | Selected |
| 1 | Valid HTTP URL | Unselected |
| 2 | Different valid HTTP URL | Selected |
| 3 | Same URL as ordinal 0; separate occurrence | Selected |
| 4 | Current `about:config` after a safe historical HTTP URL | Ineligible |

Selection click order is `[3,0,2]`; restoration source order is `[0,2,3]`.
The group is collapsed and its internal `gray` color maps to public `grey`.
Tab source paths identify the wrapped occurrence, `savedGroups[0].tabs[n]`;
diagnostics can point further into `.state`.

The normalized expectations now target contract v2, including explicit default
source context. This does not change the native archive or its capture hashes.
[security-cases.json](security-cases.json) is a separate, hand-authored unit-test
specification for invalid contexts and structural amplification; it is not a
Firefox capture. Its large stress inputs are generated only when those tests run.

The HTTP URLs use loopback port 43119. The fixture is data: archive checks and
parser tests do not navigate to it. Production import/preview must not load it.

## Reproduction

Run from the repository root, using a new output directory:

```sh
python3 tests/fixtures/capture-saved-group.py --output /tmp/group-rescue-new-capture
node tests/m1-fixtures.test.mjs
python3 tests/fixtures/verify-lz4.py
```

Capture needs a headless Firefox build supporting native groups, Python 3 and
local Marionette sockets. The script checks the temporary profile's identity,
starts and stops only its own Firefox process, refuses existing output files,
verifies native history before sanitization and roundtrips the recompressed
fixture through Firefox. Raw session capture bytes are not retained. Different
Firefox versions may serialize differently; record a new provenance file before
claiming support for another input layout.

The independent compression check uses system `liblz4`. The generated literal
and overlapping-match vectors in `tests/helpers/m1-corpus.mjs` are unit fixtures;
they are not additional Firefox captures. Mutated/damaged corpus cases have no
historical Firefox compatibility claim.

## Evidence boundary

Native capture proves the recorded source layout and serialization only. It
does not prove the packaged importer, Firefox module-worker loading, selection
UI, restoration isolation or release/ESR compatibility. See
[the verification instructions](../../tests/README.md) for separate checks and
the recorded **failing** controller-isolation result.
