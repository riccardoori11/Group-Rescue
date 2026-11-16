# Packaged interference stages (review items P2 and P1)

`run-interference.py` + `interference-scenario.mjs` extend the single anchor-removal
stage of `run-import.py`. Every stage starts a fresh disposable headless Firefox
profile (identity checked), creates the same two sentinel windows (pinned tab plus a
two-tab blue group each), installs the unmodified `dist/` (permissions
`["tabGroups"]`), imports the archived synthetic `fixtures/m1/saved-group.jsonlz4`
through the real file input, selects source occurrences `[0,2,3]`, arms a
chrome-side watcher, clicks Restore in the real UI and records:

- UI status over time (4 ms sampling), settled status after a 1.5 s observation,
  heading, whole result text, conflict notice and every per-row outcome text;
- native before/after snapshots (all windows, tabs, pinning, groups, metadata);
- fire details (what existed when the watcher acted) and the requests the harness
  server saw.

No test bootstrap is written into the package and the package hash is compared
before and after. Port 43119 is bound by the harness; a busy port aborts the run.

## Stages

| Stage | Watcher action | Expectation |
| --- | --- | --- |
| `anchor-removed` | Remove the recovery window's blank anchor once the first recovered tab exists. | `conflicted`; rows never requested read "not attempted (recovery stopped)"; created rows match native tabs; nothing outside the recovery window changed. |
| `group-moved` | As soon as the recovered group exists, `host.gBrowser.adoptTabGroup(group, {tabIndex})` into sentinel-0 (Firefox 147 has it; it keeps the group id and copies label and colour, not collapsed). | Characterization: UI should report `conflicted`; pre-existing sentinel tabs/groups/pinning unchanged except the moved group itself. Records whether title, colour or collapsed landed on the moved group *after* the move. |
| `tab-pinned` | `pinTab` on the first recovered tab as soon as it exists. | `conflicted`, no further creation or grouping; records whether it is still pinned at the end. |
| `anchor-navigated` | `fixupAndLoadURIString("http://127.0.0.1:43119/anchor-navigated")` on the anchor once the first recovered tab exists. | Characterization of P1: the observed status is reported either way. |

Exploratory variants, never asserted to conflict (`--stages ...`):
`group-moved-after-title`, `group-moved-after-color` (move once that field has
landed, so the remaining metadata calls run against a moved group),
`tab-pinned-before-grouping` (pin once all three tabs exist and before the group
does, so a later `tabs.group` could unpin it) and `group-moved-delayed` (move the
group after a delay of 2 to 35 ms, cycling by run number, to land the move between
the controller's last query and a native `tabGroups.update`).

## hitWindow

Timing is racy. Each entry records `hitWindow`:

- `anchor-removed`, `tab-pinned`, `anchor-navigated`: the watcher acted while fewer than
  three recovered tabs existed (recovery still creating tabs);
- `tab-pinned-before-grouping`: three tabs existed and the group did not;
- `group-moved*`: the group existed and not all three metadata fields had landed when
  the move happened.

A watcher that fires later, or not at all, yields outcome `not-hit` and is not a pass.
Outcomes: `pass` (asserted stages), `characterized-detected` / `characterized-undetected`
(characterization stages: UI did / did not settle `conflicted`), `fail`, `error`.
A pre-existing window that differs from its "before" state in anything except
the moved recovered group, or that gains any tab for the non-move stages, is a `fail`.

## Reproduce

```sh
npm ci && npm run build        # produces dist/ (gitignored)
python3 tests/browser/run-interference.py --output /tmp/new-interference-run --runs 5 \
  --stages anchor-removed group-moved tab-pinned anchor-navigated \
           group-moved-after-title group-moved-after-color tab-pinned-before-grouping
python3 tests/browser/run-interference.py --output /tmp/new-sweep-run --runs 21 --stages group-moved-delayed
```

The output directory must be new; `results.json` holds every run, the summary, hashes
and the native snapshots. Firefox must be installed; Python 3 and local sockets only.

## Limits

This is a characterization of an accepted race, not a proof of isolation. A watcher
polling every 2 ms from chrome JavaScript cannot target the instant between the
controller's last query and a native call; the delayed sweep only samples that window
statistically. The harness (not the extension) performs the interference, including the
adopted group in sentinel-0. Firefox 147 headless on Linux only.
