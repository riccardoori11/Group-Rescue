# Group Rescue

A Firefox extension project for selectively recovering native groups from local
session backups. The repository contains bounded saved, window-associated and
closed-group parsing, a recovery controller, shared contracts and independent
test fixtures. The local extension imports backups, lets you inspect/select tabs
and restores a selected group as a native group in a new window.

Isolation is detect-stop-report (user decision 2026-11-16): if tabs or windows
change during recovery, it stops and reports what happened. Firefox's public
APIs cannot fully prevent a tab moved at the exact moment of grouping from being
pulled into the recovery window; the UI discloses this before restoring.

See [how to load and try the preview](docs/preview-testing.md).

## Development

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

## Architecture and milestones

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
