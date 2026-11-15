# Preview application/UI security review — 2026-11-15

Disposition: no new confirmed security blocker found in the specific preview
application, UI and packaging sources below. The normal build keeps restoration
disabled. This is a source/Node review, not a new browser-validation result or
approval of unrestricted recovery.

## Reviewed source

Reviewed the architect's main worktree while the application/UI changes were
uncommitted, on base `1cdde21`. Exact source SHA256 values identify the reviewed
bytes; do not attribute this review to a later changed version without comparison.

```text
a25e5e85e23adcc606a0a199c7bbb0c184a1c79c2145acd1d3c9f8e3ee881d92 src/app/controller.ts
82bd13a3d5a23c335b70612cc2457b248f873c1d867a8f6652651b9eadf81c2f src/app/main.ts
a66f33b7e6300cffe14273430242a84575cd0b2f05bb8a607bdf7478e9a5c41f src/app/background.ts
8afe076adebc5b9e145887e4551b7826b0e8efa1d46040ebfb4134960acf4d44 src/app/background.html
19260beafca284820a8bd4af379dfc55012029f9002dbe635ff67899ef0fc9ad src/types/application.ts
76885152e5c20d26c4e80488875cf165be8353b156f696a4aeb35a095c5c37f5 src/ui/index.ts
29d5c8bc1401ca0fcac1715964cfd6be42736dfa2ece6fcc9e293a30510d5a60 src/ui/index.html
c21cc16007498bc8cab07ece98922975664a3620ace88c314cc2a3e9da02a23c src/ui/styles.css
e06e1e55fb666e22c172f0bfb8070e91839e786428be770b5b26ef051da0d841 manifest.json
91bd39843c1613e46be3066972bfe4c1bdad128ca2f56043763826c2d88cd258 scripts/package-extension.mjs
```

## Restoration gate

- Production main.ts supplies literal `restoreAllowed: false`; no location,
  storage, message or user-setting override was found.
- Controller captures an authoritative private boolean and checks it before
  prepare/restore and getSnapshot/retry. UI button state is not the authority.
- Mutating supplied options or exposed view/subscriber state cannot enable the
  gate; nested state projections are frozen and observer errors are isolated.
- The optional true injection seam remains callable by trusted test bootstrap
  code. This is not a boundary against a developer editing the extension code.
  Its existence is not a user-controlled runtime toggle.
- Packaging copies an explicit list of static production assets and compiles
  src modules; no test/bootstrap asset is included by that list. An actual test
  package must use its own clone and must not replace the production bootstrap.

## Lifecycle and data references

- Import replacement increments generation before aborting previous parsing;
  old successful/rejected reads cannot replace a newer preview.
- Clear invalidates generation, aborts pending work, immediately drops filename,
  normalized records and operation from view state, and drains controller work.
- Late progress/final results cannot republish cleared/replaced records.
- Reentrant Clear from the restoring-state observer prevents a queued restore
  mutation. Commands are gated during clearing and while recovery work exists.
- Failed disposal retains the clearing gate instead of claiming authority was
  released. Error notices omit raw parser/browser exception text.
- Final UI resets selection, consent, paging/search state and the file input;
  clears group/result/diagnostic DOM; and releases last parse-result references.
  The FileList is also cleared immediately upon selecting a file, permitting
  re-selection without retaining an additional input reference.
- This does not establish secure memory erasure. Native Blob reading can retain
  its own temporary state until its bounded read settles, as already documented.

## Rendering, network and permissions

- Imported titles, filenames, URLs, source colors and diagnostics are assigned
  through textContent or safe, fixed-name DOM attributes. No imported HTML is
  parsed. Swatch CSS classes use an explicit color allowlist.
- Imported URLs are displayed as text; no imported anchor/image/favicon or
  remote preview requests are created. No network, storage, telemetry or raw
  exception logging path was found in app/UI sources.
- The preview manifest requests no permissions. The production background
  opens a fixed local extension URL and does not receive imported data.
- CSP permits packaged scripts/styles/workers and denies outbound connections,
  images, objects, base changes and form submissions. This is configuration
  inspection; successful Firefox enforcement/worker loading is not claimed here.

## Executed checks

- Strict TypeScript compilation of the complete draft into auditor-owned
  `/tmp/group-rescue-security-app-20261115/full-build/` passed. Root package build
  outputs and source files were not modified by the auditor.
- `review.mjs` alongside this report: six targeted scenarios passed, covering
  private gate authority, stale replacement parse, Clear pending parse, Clear
  draining restore/late callbacks, reentrant Clear, and safe error reporting.
- Independently authored test-engineer application suite: 21/21 passed, zero
  skips/failures, against the auditor's compiled controller:

```sh
GROUP_RESCUE_APPLICATION_MODULE=/tmp/group-rescue-security-app-20261115/full-build/app/controller.js node tests/application.test.mjs
```

The command was run from the test-engineer worktree. The test engineer was also
preparing packaged Firefox tests; no browser was launched by this auditor and
those later results are not incorporated into this report.

## Remaining product gates

- The demonstrated native grouping isolation race remains a blocking product
  issue. The preview gate contains the current user flow; it does not fix that
  race or authorize normal restoration.
- Actual packaged Firefox Worker/CSP/loading, DOM injection/network observation,
  and production-false/test-true package separation require browser evidence.
- Parser/UI maximum-capacity behavior and total browser heap usage remain
  provisional. Paging reduces initial row construction but is not proof of
  responsiveness for every permitted backup.
- This review adds no source edits, merges, installs, pushes or scope relaxation.
  Existing auditor handoff/artifacts were preserved.

## Final UI addendum — 2026-11-15

The architect subsequently removed the filename `accept` filter so native
`upgrade.jsonlz4-BUILD` backups remain selectable. Final reviewed UI source is
SHA256 `76885152e5c20d26c4e80488875cf165be8353b156f696a4aeb35a095c5c37f5`,
which replaces the earlier UI hash
`af7cad49c8f3fdc0184308b320ef055bb1be2ef8a6981858489e4e29133f6125`.
Other reviewed hashes above remained unchanged.

Recompiled current sources into auditor-owned `picker-edit/` and compared emitted
UI JavaScript with the previously reviewed `full-build/` version. Compilation
passed. The final UI changes since that earlier frozen snapshot include:

- Removal of `fileInput.accept = '.json,.jsonlz4,.baklz4'` and its explanatory
  replacement comment.
- Outcome-list pagination with reset when the operation is cleared or changes.
- Empty-group title fallbacks and clearer whole-group selection labels.
- An aria-describedby adjustment reflecting the existing restoration gate.

The auditor reviewed these additional deltas, including the final TypeScript
sections; they retain text-only rendering, the private controller gate and Clear
behavior. The selection still flows through parseFile size checks, byte-level
encoding recognition, structural limits and session validation. The chooser
filter was not a security boundary. No new finding or change to the prior
verdict; no extra browser behavior is claimed. An earlier coordination message
incorrectly characterized the emitted delta as only the picker edit; this
addendum corrects that statement.
