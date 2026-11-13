# Group Rescue: feasibility and validation plan

Investigation date: 2026-11-01. This milestone is research, proposed contracts, and
an isolated native-group API probe. It is not a working backup importer.
Existing research.md is unchanged.

## Decision and evidence boundary

Proceed to a narrow validation milestone. Ordinary desktop WebExtension APIs
appear sufficient to recreate selected links as an **open** native group. They
do not establish that we can populate Firefox's saved-and-closed group registry.
Do not advertise recovery of browsing history, forms, authentication or original
container state.

Independent investigations and their sources:

- [Session-format investigation](session-format-investigation.md): Mozilla
  serialization, collection layouts, wrapper validation and extraction hazards.
- [Firefox API investigation](firefox-api-investigation.md): public API contracts,
  permissions, version floor and unresolved browser behavior.

“Verified from source” below means inspected documentation/source, not observed
runtime behavior or compatibility with all historical backups.

| Item | Evidence level | Consequence |
| --- | --- | --- |
| Saved-group tabs wrap state; live window tabs use a different shape | Mozilla source | Use explicit adapters, not one universal tabs loop |
| Groups occur in savedGroups, window groups and window closedGroups, including closed windows | Mozilla source | Enumerate all these collections with structural provenance |
| History index is 1-based; absent index resolves to last entry | Mozilla typedef/helper | Resolve entries[index - 1]; distinguish missing index from invalid explicit index |
| Current main conditionally encrypts session writes | Mozilla source; rollout/defaults unverified | Scope MVP to unencrypted backups; encrypted input needs a separate feasibility gate |
| tabs.group and tabGroups.update create groups and apply metadata | MDN/Mozilla source | Use new live IDs; never reuse serialized IDs |
| API floor is desktop Firefox 139 | Compatibility data | Candidate minimum only; not a tested support claim |
| Unloaded background tabs can be requested with discarded:true, active:false | MDN/Mozilla source | Keep an active, ungrouped blank anchor in the destination |
| Native group persistence, exact unloaded behavior and unrelated-window isolation | Unverified in browser | Mandatory experiment gates |
| Real incident backups match adapters and retain useful data | Assumption | Validate copied backups from disposable profiles, then consented incident samples |

## Shared boundary

[recovery.ts](../src/types/recovery.ts) is a proposed TypeScript contract, not a
claim of implementation. It separates raw bytes, normalized recovery records,
explicit user selection and per-tab restoration outcomes. Keys are structural
and import-local; duplicate URLs remain separate tabs. Unsupported tabs stay
visible with reasons. Source group IDs are strings distinct from live numeric
WebExtension IDs.

The parser returns partial and unsupported statuses separately from valid files
with zero groups. Metadata normalization records the original color and warns on
unknown values. Serialized `name` maps to public `title`, and internal `gray`
maps to public `grey`. Do not collapse records solely because IDs or URLs match:
auto-saved copies can appear in more than one collection. Preserve provenance;
only consolidate copies with demonstrated equivalence, retaining all source paths.

Containers require explicit acknowledgement for default-context restoration.
No container IDs from backups may be passed straight to cookieStoreId.

## Staged technical plan

1. Capture synthetic backups from disposable profiles. Record browser version,
   build ID, fixture provenance and hashes. Include an open group, a saved group,
   a closed group in an open window, and groups in a closed window. Keep copied
   originals outside source control; check in only sanitized synthetic fixtures.
2. Implement bounded worker decoding later: inspect content, enforce input and
   expanded-size ceilings before allocation, validate the Mozilla wrapper and raw
   LZ4 block, use fatal UTF-8 decoding, and validate session structure. A normal
   LZ4 frame decoder is not interchangeable. Enforce depth/count limits and a
   cancellable worker deadline; no regex-based JSON nesting validator.
   Filename alone cannot establish readability: current main has an optional
   encryption path using privileged IOUtils. Do not claim that an ordinary
   extension can decrypt such files. Recognize the source-defined `mozEnc0` wrapper
   as unsupported encryption. Treat other unrecognized wrappers as unsupported
   or invalid without inventing an encryption diagnosis; confirm encryption
   availability/defaults on each tested release.
3. Add separate collection adapters with path-aware diagnostics. Resolve the
   selected history entry; preserve ordinal, duplicates, metadata and unknown
   fields needed for diagnostics without retaining whole raw states.
4. Run the API-only probe below. Then connect one extracted saved group through
   the shared contracts. Select a subset and prove that unselected tabs remain
   unopened. This integrated experiment is still pending.
5. Only after these gates pass, build preview/selection UI and production retry
   handling. No full UI, decoder dependency or background backup system belongs
   in this milestone.

## Minimal experiment

[Experiment instructions](../experiments/native-group/README.md) describe the
temporary add-on. It creates three synthetic URL tabs, including a duplicate,
in a new window; groups them; sets title, purple color and collapsed state; and
displays IDs and observed state. An active blank anchor remains outside the group.
The probe supplies createProperties.windowId explicitly so grouping cannot
implicitly target a focused unrelated window.

It is intentionally API-only: no backup parser, file picker, user-data ingestion,
automatic retries, persistent storage or telemetry. Do not use it for real recovery.
It reports per-tab failures and preserves created tabs after metadata failure.
Cancellation stops between creations; an in-flight browser operation cannot be
undone by aborting a JavaScript signal.

Production retry remains a separate gate: re-query owned IDs before retrying;
retry grouping/metadata without creating tabs again. Existing-group retry must
verify destination-window lookup while another window is focused. If a created
tab was manually moved or deleted, ask for a decision rather than adopting an
unrelated tab. Never remove unrelated windows or close created tabs automatically
after a partial failure. A new run of the probe creates another group; it is not
an idempotent recovery interface.

## Test requirements and acceptance gates

| Layer | Required cases | Acceptance evidence |
| --- | --- | --- |
| Decoder | Plain JSON; valid raw Mozilla LZ4; wrong magic; truncated wrapper/block; implausible size; invalid offsets; malformed UTF-8/JSON; bookmark backup | Exact error classification; bounded memory/time; no network |
| Schema/adapters | Each collection; wrapped/direct tabs; unknown layout; missing metadata; orphan references; duplicate IDs across windows; auto-save copies | Expected paths, groups and diagnostics; no silently lost recoverable tabs |
| History/selection | Index 1 and last; invalid explicit index; missing index defaults to last; empty entries; duplicate URLs; selected subset | Correct current URL and stable order; invalid cases visible |
| URLs/containers | HTTP(S), malformed URLs, file/about/javascript/data schemes, non-default containers | Unsafe tabs never automatically opened; acknowledgement enforced |
| Resource controls | Oversized/deep JSON; many groups/tabs/history entries; cancellation | Deterministic limit errors and worker termination; no large allocation from unchecked header |
| Restore orchestration | Empty selection; unsafe URL; tab/group/metadata failures; cancel before/during run; removed window; retry | Per-tab ledger; no duplicate successful tabs on retry; scoped mutation |
| Browser | Current desktop release and supported ESR, plus minimum version before advertising it | Record actual versions/builds and metadata, order, duplicate, discarded and isolation observations |
| Privacy | Parsing/rendering titles containing markup; clear imported data; console/log inspection | Text rendering; no imported data persisted; zero preview requests |

Browser acceptance must include another existing window, a focus switch during
restoration, collapsed and expanded groups, and an instrumented local server to
detect unexpected requests before activation. Check live tab URL order with the
browser UI or a test-only permission; the minimal add-on intentionally lacks the
broad tabs permission. Confirm the anchor remains active and ungrouped, then
activate one restored tab and confirm only it loads. Check native persistence
after restart separately. Observe unrelated tabs' IDs, indices, group membership,
pinned/active state before and after; window focus may change as a consequence
of opening a new window and is not a claim of zero UI change.

## Executed checks and remaining gaps

- Node mock tests exercise URL rejection before mutation, duplicates/order,
  destination scoping, per-tab failure, metadata failure and cancellation.
  `node tests/restore-probe.test.mjs`: six tests passed. JavaScript syntax checks
  and Node TypeScript type-stripping also passed; stripping is not type-checking.
- Firefox reports version 147.0.4 installed locally. That is environment inventory,
  not a browser experiment or a claim about the current release.
- No genuine backup fixture was decoded. No add-on was installed or exercised in
  Firefox. TypeScript contracts have not been type-checked with tsc.
- The source schema is internal and can change; historical layout support must
  be earned with fixtures rather than inferred from API compatibility.
- The format report pins six inspected source files to revision
  `e924f94175311819d7b549a732d0d8ee1263b31d`. API and supplementary `main` links
  are moving references; record release/build revisions in subsequent experiments.

Backup bytes → bounded local decoding → collection-specific extraction →
normalized groups and diagnostics → explicit tab selection → separate destination
window → ordered discarded tabs → new native group → metadata and partial-result report.
