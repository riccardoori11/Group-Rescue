# Group Rescue

<img src="src/icons/icon.svg" width="72" alt="">

A Firefox extension that recovers lost tab groups from Firefox's own session
backups. You choose a backup copy, pick a group and its tabs, and Group Rescue
rebuilds the group in a new window with its name, color and tab order.

**Everything stays on your computer.** No account, no uploads, no tracking.

![Choosing which tabs to recover](docs/images/2-choose-tabs.png)

## Before you use it

Try **Ctrl+Shift+T** or **History → Recently closed tabs** first. It's quicker.

Group Rescue can only recover a group that is still in one of your backups:

- Firefox keeps a few recent sessions, not a full history.
- If only a group's closed tabs are left, its original name and color may be gone.
- Only `http` and `https` tabs can be restored, and tabs from containers reopen
  without their container.
- Encrypted backups aren't supported.
- Moving tabs or groups during a recovery can, in rare cases, affect another
  window. Leave Firefox alone until it finishes.

## How to use it

1. Open `about:support` and open the **Profile Folder**, then `sessionstore-backups`.
2. Copy a backup file to another folder. Don't move or edit the original.
   - `recovery.jsonlz4`: your current session
   - `previous.jsonlz4`: the session before the last restart
   - `upgrade.jsonlz4-…`: sessions from before a Firefox update
3. Click the Group Rescue button, choose your copy, and pick a group.
4. Choose **Restore**. The tabs load when you open them.

## Install

Group Rescue isn't on Firefox Add-ons yet. To try it, follow the build steps
below and [load it temporarily](docs/preview-testing.md). It needs Firefox 140 or
newer. So far it has only been tested on Firefox 147 for Linux.

## Privacy

Group Rescue asks for one permission, `tabGroups`. It has no access to website
content, and its security policy blocks its pages from making network requests.
Backups are read in memory and never saved or sent. Restored tabs contact their
websites only when you open them.

## Development

Isolation is detect-stop-report (user decision 2026-11-16): if tabs or windows
change during recovery, it stops and reports what happened. Firefox's public
APIs cannot fully prevent a tab moved at the exact moment of grouping from being
pulled into the recovery window; the UI discloses this before restoring.

Use Node.js 22 or newer and npm. From a clean checkout:

```sh
npm ci
npm run check
```

`check` runs strict TypeScript checking (including compile-time contract cases),
builds the extension directory, then runs probe, M1 and application tests. The M1 runner requires both
implementations and fails on skipped checks. Individual commands:

```sh
npm run typecheck
npm run build
npm test
```

The build emits browser-compatible ES modules and declarations from `src/` into
ignored `dist/` and copies the local manifest, HTML and CSS there. Load
`dist/manifest.json` as a temporary Firefox extension; building does not launch a browser. TypeScript is
pinned in `package-lock.json`; the components use no runtime npm dependencies.

### Architecture and milestones

- [Execution plan](docs/architecture-execution-plan.md)
- [M0 contract semantics](docs/m0-contract-semantics.md)
- [Acceptance criteria](docs/m0-acceptance-criteria.md)
- [M1 status and remaining gates](docs/m1-integration-status.md)
- [Verification and browser evidence](tests/README.md)
- [Contract v2 security re-review](docs/security-reviews/m1-v2.md)
- [Recorded browser evidence](docs/review-evidence/README.md)

The main worktree owns contracts, build setup and integration. Specialist worktrees
live under ignored `.worktrees/`; changes there do not automatically update this
checkout. Merge the shared baseline before implementing against contract v3.

The existing JavaScript probe and its mock tests are experimental. Known-defect
characterizations intentionally describe unsafe probe behavior; passing them is
not evidence that production cancellation or destination-loss handling is fixed.

### Building the upload package

`npm run package` runs every check and writes `release/group-rescue-<version>.zip`.
See the [release guide](docs/release.md).

## License

[MIT](LICENSE)
