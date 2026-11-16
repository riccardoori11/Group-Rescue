# Packaged import and recovery

Run `run-import.py` only after building the complete extension. It uses a fresh
temporary profile, checks the profile identity, and installs the unmodified dist.
The shipped manifest must request exactly `permissions: ["tabGroups"]` and the
shipped page must offer restoration (detect-stop-report policy, 2026-11-16).
No test bootstrap is written into dist and no extension clone is used.

The file input is populated using WebDriver with the actual archived local
`saved-group.jsonlz4`. Five decoded rows prove the packaged module worker and its
relative imports executed under the real extension CSP; there is no Node bridge
or direct synchronous parser in this path. The test verifies unsupported rows,
source occurrence selection, search preserving hidden selections, immediate
FileList release, literal malicious text, no imported image/script elements,
Clear, and no requests to the fixture server while previewing.

Recovery runs through the same shipped page and its own bootstrap. It restores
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

An interference stage then imports again and arms a chrome-side watcher that
removes the recovery window's anchor tab as soon as the first recovered tab
appears. The shipped UI must settle as `conflicted`, show the conflict notice,
label never-requested tabs "not attempted (recovery stopped)", create no
replacement anchor, and leave every pre-existing window byte-identical in the
native snapshot.

This exercises detect-stop-report through the shipped package. It does not
exercise every race window: a user move between the controller's final query and
a native `tabs.group`/`tabGroups.update` call can still affect another window
(see `src/restore/isolation-api-options.md`). That residual race is accepted and
disclosed in the UI; absolute prevention is not claimed.
