# Collection adapters and application lifecycle — security re-review

Reviewed 2026-11-16. Read-only review against contract v3 (`10f170d`).

Disposition: no new confirmed security blocker found in the reviewed collection
adapters. The existing ingestion fixes remain enforced. One reported medium
application lifecycle finding was independently reproduced and its per-run token
fix verified. The strict browser-isolation blocker remains unresolved; the normal
preview restore gate remains false.

## Exact reviewed source

At review/test time the parser and main changes were uncommitted over `10f170d`.
The following SHA256 values identify inspected and independently compiled bytes;
final submitted commits must match these values or require a delta re-review.

```text
b3d5578d65de13cc9083980837140173b0fec6ab7f7aee5108f409f6981c6857 src/session/parse.ts
ad2955073ea3785b800415112afe06ce016551f091bccc721f670e16cabdf908 src/session/extract.ts
44158f34774bb2345ac71170b29bbce2876d83dafb9cfa886e82898eedc7bb79 src/session/normalize.ts (final commit; see addendum)
8b2369408889f61fb24414cf0726241b36f68b4bd5f89c5e769ec95d069a1c64 src/session/scan.ts
c201be0e51a6c57b0097606078c7a651f2a68d48331bfb6530bc82af1981427d src/session/failure.ts
a4710a5ce0ed919b4abbd0c434f025660cbdf0d59aa4ec666e1b713ed0110bd9 src/types/recovery.ts (both worktrees)
368a9d25c80e1b52e2473ca29f5b1ae8639e5f87d5f8d4dbc38e2506895671c1 src/app/controller.ts
b61f6cd19dafb0ef08a1f92f73e0a4271267cc5465e397d5855524449a281abb src/ui/index.ts (final coverage-copy addendum below)
82bd13a3d5a23c335b70612cc2457b248f873c1d867a8f6652651b9eadf81c2f src/app/main.ts
e06e1e55fb666e22c172f0bfb8070e91839e786428be770b5b26ef051da0d841 manifest.json
```

## Collection adapter assessment

- All five collections share context/history/URL normalization, with direct and
  wrapped state paths distinguished. Invalid explicit history never substitutes
  an earlier/later URL. Malformed contexts retain independently recoverable
  URL/title but remain ineligible and cannot gain authority through consent.
- Joins use strict, nonempty string IDs and per-window Maps; IDs are not coerced
  or joined across windows. Prototype-looking IDs do not become object properties.
- Ambiguous metadata produces one inferred group for its associated direct tabs,
  not one copy per conflicting definition. Conflicting raw definitions and
  reference occurrences are individually diagnosed. Metadata is not silently
  selected from the first/last conflicting candidate.
- Orphan valid references produce explicitly inferred groups with real source
  arrays and application-authored fallback text. Invalid references are
  individually diagnosed rather than coerced into an inferred identity.
- Actual tab source paths are retained; unique structural occurrence keys qualify
  direct tabs by candidate group. Neither native IDs nor URLs enter generated keys,
  titles or diagnostics. sourceGroupId remains data, as intended by the contract.
- Dual direct/wrapped sources stay separate with explicit warnings and unique
  candidate keys; the wrapper path remains real. Both collection lifecycles are
  unknown rather than inferred from their container path.
- Scanner caps remain once-per-serialized-candidate. Independent emitted group/tab
  counters cap derived output before normalization/allocation. Inferred groups and
  dual-source candidates consume output capacity. Diagnostic capacity is global;
  limit failure returns no groups and one safe diagnostic without truncation.
- Updated UI adds text-only window-record context and an inferred-record warning.
  The change adds no URL handling or new capability override.

## Medium application lifecycle finding — RESOLVED for reviewed fix

Affected baseline: controller SHA256
`a25e5e85e23adcc606a0a199c7bbb0c184a1c79c2145acd1d3c9f8e3ee881d92`.
Function: retained onProgress callback / operation() in the original controller.

Reproduction: restore operation 1 and let it settle; start operation 2 from the
same import; publish operation 2's running snapshot; invoke operation 1's retained
ownership-progress callback. The old callback replaces the newer view both while
operation 2 is running and after it settles. A later app retry targets operation 1.
No browser mutation was used in this reproduction. The normal false restore gate
contains this latent lifecycle defect in the ordinary preview flow.

Impact: incorrect displayed recovery identity and possible retry of a previous
operation rather than the one the user intended. The required fix is an independent
per-run view-authority token, without suppressing updates to the current settled
operation before a subsequent command starts.

The reviewed controller `368a9d25...` checks both import generation and run
generation for progress/final/error publication. Before/after tests confirmed:

- Old operation progress cannot overwrite a newer running or settled operation.
- Retry targets the newer operation.
- Current settled ownership updates still reach the view.
- Old retry-attempt callbacks for the same operation cannot downgrade progress.
- Clear continues to invalidate the latest observer.

Artifact `progress-fix-review.mjs` in this directory compares the old frozen
controller with the fix. Original isolated reproduction also remains at
`/tmp/group-rescue-security-app-20261115/progress-replay.mjs`.

## Independently executed verification

Strict compilation of parser and main into auditor-owned temporary directories
passed. No project source/build output was written by the auditor.

`collections-review.mjs` passed 12 targeted scenarios with parameter matrices:
all five adapters' context/history/URL rules, real paths, prototype-looking IDs,
window scoping, 500 duplicate metadata definitions without tab fanout, bounded
orphan/dual-source emitted groups, independent emitted-tab guard before an extra
diagnostic-producing normalization, invalid references, and shape separation.

Independently authored suites were rerun against auditor-compiled modules:

| Suite | Passed | Failed/skipped |
| --- | ---: | ---: |
| collections.test.mjs | 18 | 0/0 |
| m1-parser.test.mjs | 58 | 0/0 |
| m1-security.test.mjs | 42 | 0/0 |
| m1-worker.test.mjs | 10 | 0/0 |
| application.test.mjs | 22 | 0/0 |

The first four suites were run from the test-engineer worktree; application tests
were run from main. Module environment paths were:

```text
GROUP_RESCUE_PARSER_MODULE=/tmp/group-rescue-security-collections-20261115/parser-build/session/index.js
GROUP_RESCUE_RESTORER_MODULE=/tmp/group-rescue-security-collections-20261115/main-build/restore/index.js
GROUP_RESCUE_APPLICATION_MODULE=/tmp/group-rescue-security-collections-20261115/app-build/app/controller.js
```

Source hashes were rechecked after compilation/tests and remained unchanged.
Fixtures/tests were actively developed by their owner; counts describe this run.

## Remaining gates

- Strict native browser isolation remains a blocking product issue. None of
  these parsing, provenance or lifecycle fixes supplies an atomic window guard.
- Production bootstrap remains literal false and manifest permissions remain
  empty. Neither this review nor inferred recovery enables normal restoration.
- No new Firefox browser run was performed by the auditor. Earlier packaged
  browser evidence does not establish expanded-adapter browser acceptance;
  current packaged import/UI/lifecycle tests remain owned by the test engineer.
- Maximum permitted graph/output heap and browser responsiveness remain
  provisional capacity claims, not guaranteed by finite counters alone.
- No source edits, merges, pushes, installs or destructive actions were taken.
  Existing handoffs/artifacts were preserved.

## Final parser commit pin — 2026-11-16

Final parser commit: `1cadd934d08a4d73aed41933742f72294febaa19`, parent
`10f170d`. The parser worktree was clean when independently checked.

parse.ts and extract.ts match the reviewed/tested hashes exactly. normalize.ts
changed only by removal of one extra final newline: appending byte `0a` to the
committed file reproduces the previously reviewed SHA256
`e9e00352f13fde3ee543241b3bd628b36634a57b76b0a49685031bb2bca1e75d`.
The final normalize.ts hash is recorded in the table above. The auditor verified
this byte-level relationship; no functional source change or repeated test run
is claimed. Parser verdict applies to this final commit and is unchanged.

Application lifecycle fix is pinned to architect commit `d0052c4`; its committed
controller source matches the full `368a9d25...` hash recorded above.

## Final UI copy and application commit addendum — 2026-11-16

Independently verified committed `d0052c4:src/app/controller.ts` has SHA256
`368a9d25c80e1b52e2473ca29f5b1ae8639e5f87d5f8d4dbc38e2506895671c1`,
exactly matching the tested fix. Main's observed integration HEAD was `93bba36`.

The final UI working source has SHA256
`b61f6cd19dafb0ef08a1f92f73e0a4271267cc5465e397d5855524449a281abb`.
Reviewed its complete delta against `ccbb9de`: only coverage guidance copy,
window-record ordinal text and a fixed inferred-details callout were added.
All use the existing textContent helper, with fixed attribute/class names; no
HTML parsing, URL loading or capability changes were introduced. The prior
review's window/inferred additions were already covered; the coverage-copy
update adds no security finding. Bootstrap and manifest hashes remain unchanged.

Architect reports additional 187-unit, 31-lifecycle-browser and
18-expanded-preview-browser passes, with evidence under tests/evidence. These
are separately executed results, not browser runs or additional unit reruns by
this auditor, and do not change the source-level scope of this review.

The targeted verdict is unchanged. Strict isolation remains a product blocker;
normal restoration stays disabled with no requested permissions. No new tests,
browser runs, source edits or scope relaxation were performed for this addendum.
