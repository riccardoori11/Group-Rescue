# Group Rescue

A Firefox extension project for selectively recovering native groups from local
session backups. The repository currently contains contracts, research and an API
experiment. It is not yet an installable recovery extension.

## Development

Use Node.js 22 or newer and npm. From a clean checkout:

```sh
npm ci
npm run check
```

`check` runs strict TypeScript checking (including compile-time contract cases),
the Node mock tests, and the TypeScript build. Individual commands:

```sh
npm run typecheck
npm test
npm run build
```

The build emits browser-compatible ES modules and declarations from `src/` into
ignored `dist/`. It does not package an extension or run a browser. TypeScript is
pinned in `package-lock.json`; no runtime dependencies are required for M0.

## Architecture and milestones

- [Execution plan](docs/architecture-execution-plan.md)
- [M0 contract semantics](docs/m0-contract-semantics.md)
- [Acceptance criteria](docs/m0-acceptance-criteria.md)
- [Recorded browser evidence](docs/review-evidence/README.md)

The main worktree owns contracts, build setup and integration. Specialist worktrees
live under ignored `.worktrees/`; changes there do not automatically update this
checkout. Merge the shared baseline before implementing against contract v1.

The existing JavaScript probe and its mock tests are experimental. Known-defect
characterizations intentionally describe unsafe probe behavior; passing them is
not evidence that production cancellation or destination-loss handling is fixed.
