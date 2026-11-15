# M1 integration status — 2026-11-15

M1 remains incomplete. This checkpoint resumes the 2026-11-13 handoff and records
security remediation and the distinction between component evidence and acceptance
of the complete recovery workflow.

## Security contract revision

Commit `350fa2a` introduces contract v2:

- Required `sourceContext` retains default, container and invalid identities.
  Malformed or unreadable source context never becomes an implicit default.
- Restoration validates context independently of URL eligibility. Invalid,
  omitted or inconsistent context rejects even if generic consent was supplied.
- JSON values and object members are bounded globally before object construction,
  including unknown properties. Window candidates and all nested diagnostics have
  additional shared budgets; overflow replaces accumulated output with one safe
  limit result and no groups.

The defaults remain provisional capacity policies. Bounded Node tests do not
establish Firefox heap guarantees or compatibility beyond recorded builds.

## Integration gates

| Gate | Status |
| --- | --- |
| Updated parser and planner implement contract v2 | Reviewed parser04808df and restorerad9c6da |
| Malformed-context parse-to-plan regressions | Independent security re-review: resolved for reviewed revisions |
| Structural/diagnostic amplification regressions | Independent security re-review: resolved for reviewed revisions |
| Main integrated typecheck/build/Node suites | Passed: 136 M1 checks plus 8 probe checks, zero skips |
| Packaged Firefox module-worker loading/CSP | Not executed |
| Actual backup → preview → tab selection → native group | Not executed |
| Page-close/reload and broader browser matrix | Not executed |
| Arbitrary concurrent-user-move isolation | FAILED in recorded controller browser test |

The current architecture owner remains responsible for integration; specialist
branches are submissions, not automatic product acceptance. No release or push
is part of this checkpoint.

The [read-only security re-review](security-reviews/m1-v2.md) records exact hashes,
11 targeted audit scenarios and independently executed parser/worker/security
tests. The assembled main checkout passed `npm run check` on Node22.22.0 with
TypeScript7.0.2: fixture4, parser58, worker10, controller22 and security42, plus
the original6 probe tests and2 known-defect characterizations. Subprocess
restrictions prevented the first sandboxed run from executing the M1 files;
the full check was rerun outside that restriction and exited0. No skipped tests
were counted as passes. Log: `/tmp/group-rescue-main-check-20261115.log`.

Integrated submissions are parser04808df, restorerad9c6da and tests3ff0663.
The check builds before testing and requires the production modules; test-only
missing-module skips cannot make the integrated gate pass. These fixes do not
close any of the unexecuted browser gates above. No new browser test was performed
in this integration turn; preserved browser results identify historical builds.

## Isolation finding and scope boundary

A real controller test moved an owned recovered tab into a sentinel window after
the final ownership query but before the native grouping mutation. Firefox pulled
it back into the destination. Reporting conflict after that effect does not meet
the requirement that unrelated windows remain unchanged. Anchor removal can also
activate/load a recovered page; no unloaded guarantee survives that user action.

The integrator's 2026-11-15 pinned-source investigation found no complete public
API prevention sequence: creation-time inheritance requires an existing group;
first-group creation and later metadata changes lack atomic ownership guards.
More listeners, repeated queries, hidden windows or requests not to interact do
not technically enforce isolation. Automatic compensating moves are prohibited.

The original strict requirement remains in force. The architect requested an
explicit user scope decision: retain the release blocker, or accept a weaker
best-effort policy with a user-interaction restriction. No reply or elapsed time
constitutes authorization to weaken the promise. The independent browser runner
must continue to fail isolation acceptance while the counterexample exists.
