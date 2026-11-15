# Group Rescue

A Firefox extension project for selectively recovering native groups from local
session backups. The repository contains a bounded saved-group parser, an
experimental recovery controller, shared contracts and independent test fixtures.
It is not yet an installable recovery extension. The demonstrated concurrent
tab-movement isolation failure remains a product acceptance blocker.

## Development

Use Node.js 22 or newer and npm. From a clean checkout:

```sh
npm ci
npm run check
```

`check` runs strict TypeScript checking (including compile-time contract cases),
builds the modules, then runs probe and M1 tests. The M1 runner requires both
implementations and fails on skipped checks. Individual commands:

```sh
npm run typecheck
npm run build
npm test
```

The build emits browser-compatible ES modules and declarations from `src/` into
ignored `dist/`. It does not package an extension or run a browser. TypeScript is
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
checkout. Merge the shared baseline before implementing against contract v2.

The existing JavaScript probe and its mock tests are experimental. Known-defect
characterizations intentionally describe unsafe probe behavior; passing them is
not evidence that production cancellation or destination-loss handling is fixed.
