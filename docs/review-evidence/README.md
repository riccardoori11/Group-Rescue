**Independent review evidence, 2026-11-01**

These are reviewer observations and disposable-profile harnesses, separate from implementation. No user backup or existing browser profile was used. Raw synthetic session captures are not checked in. The [review](../independent-feasibility-review.md) defines what each experiment establishes and its limitations.

| Artifact | Purpose |
| --- | --- |
| `browser-results.json` | Final instrumented public-API run, exact browser capabilities, sentinel snapshots, focus/current-window results, metadata round trips, discarded state, moved-tab scenario and timestamped local HTTP requests. |
| `capture-results.json` | Native open-state backup header and group summary. |
| `native-capture-results.json` | Saved/closed records and the just-closed window initially serialized under `windows`. |
| `final-capture-results.json` | The subsequent `_closedWindows` record with both group forms. |
| `decoder-results.json` | Independent liblz4 output checks, comparisons with Firefox JSON, capture hashes and order/association assertions. `matchedFirefoxDecoder: null` explicitly means no paired comparison. |
| `mock-test-results.tap` | Six repository mock tests, independently rerun. |
| `probe-edge-results.jsonl` | Additional mock observations; these are not browser tests. |
| `source-hashes.json` | Pinned source revision, installed-source hashes and hashes of reviewed repository files. MDN compatibility files were downloaded from moving `main`; their hashes identify the inspected bytes. |

The remaining files preserve the review harness. They hardcode `/tmp/group-rescue-review` and Marionette port 2828. They install a temporary add-on, create/move/group/close synthetic tabs/windows, and invoke privileged native methods for fixture capture. Use only with a disposable profile; they are not extension implementation or a generic test runner.

Browser launch used:

```sh
firefox --headless --no-remote --profile /tmp/group-rescue-review/profile --marionette --remote-allow-system-access about:blank
```

`marionette_probe.py` implements sequential framed commands using Mozilla's documented [Marionette protocol](https://firefox-source-docs.mozilla.org/remote/marionette/Protocol.html). `browser_review.py` starts a local synthetic HTTP server, writes a temporary extension from `background.template.js`, installs it and reads the result from an extension result-tab URL. This result-URL technique is for synthetic test data only; the production importer should not place imported data in URLs. Native capture uses `capture-native.js` after the API run. The final `--finish` branch captures the closed-window record after a tab selection and quits the disposable browser.

The review proceeded iteratively: an installation/connection check, three substantive API runs (the first lacked request timestamps), then `--finish`. Final scripts include the instrumentation added during those iterations. Native saved/closed capture needs two existing synthetic groups in different windows; on a fresh profile the first native-capture attempt can report that precondition failure, and a second API run supplies the second group. Do not mistake that harness precondition for a product behavior. Prior synthetic runs explain additional sentinel IDs/windows in the final snapshots.

`verify-captures.py` uses system `liblz4` via Python ctypes and asserts wrapper/length/JSON/order/copy properties. `probe-edge-cases.mjs` imports the existing repository probe and prints three independent mock scenarios. Synthetic compressed captures and downloaded source used by these scripts remain in `/tmp/group-rescue-review`; the hashes are retained here, so this evidence bundle alone is not a complete fixture archive.

Executed repository test command:

```sh
node tests/restore-probe.test.mjs
```

No headed visual verification, release matrix, extension decoder, restart restore, hostile input suite or integrated importer was executed.
