# Packaged import and isolated recovery

Run `run-import.py` only after building the complete extension. It uses a fresh
temporary profile, checks the profile identity, and installs the unmodified dist
first. The shipped manifest must retain `permissions: []`; the ordinary page is
opened with attempted query/hash overrides and must still refuse restoration.
No test bootstrap is written into dist.

The file input is populated using WebDriver with the actual archived local
`saved-group.jsonlz4`. Five decoded rows prove the packaged module worker and its
relative imports executed under the real extension CSP; there is no Node bridge
or direct synchronous parser in this path. The test verifies unsupported rows,
source occurrence selection, search preserving hidden selections, immediate
FileList release, literal malicious text, no imported image/script elements,
Clear, and no requests to the fixture server while previewing.

The second page belongs to a separate disposable extension clone. Only this
clone receives `tabGroups` permission and the additional explicit true bootstrap
with a test-only application reference. The real worker, controller, UI and
restorer modules are otherwise the package's compiled modules. It restores
source ordinals `[0,2,3]`, preserving duplicate occurrences and current-history
URLs, and checks native order/metadata/discarded state and sentinel preservation.
Clear must retain created native state; activating the first recovered tab must
load only its instrumented endpoint in the bounded observation.

```sh
python3 tests/browser/run-import.py --dist /absolute/main-worktree/dist --fixtures /absolute/main-worktree/fixtures/m1 --output /tmp/group-rescue-import-new-run
```

After collection-adapter integration, add
`--collections /absolute/main-worktree/fixtures/collections`. This extra production
preview stage imports the hand-authored plain JSON fixture through the real file
input and worker, verifies all five source labels, seven group candidates, ten
emitted occurrences, exact per-candidate keys/URLs/order, and Clear. A separately
derived synthetic file removes one definition to verify the explicit inferred
provenance label and unduplicated orphan tabs. Their origins and hashes are
recorded as synthetic data, not native captures. The archived compressed fixture
and its selected-subset restoration stage remain unchanged.

Firefox headless, Python 3 and local sockets are required. Port 43119 is reserved
for the fixture's exact URLs; a busy port causes failure rather than accidental
use of another service. Marionette uses a dynamically allocated port. Results,
package/harness/fixture hashes, exact browser build, bounded network observations
and a preview screenshot are written into the new output directory. Existing
evidence is never overwritten. Cleanup terminates only the owned process/server.

This check does not accept the concurrent-mutation isolation requirement. The
existing native query/mutation race remains a product blocker even when this
ordinary recovery succeeds. The production extension remains preview-only.
