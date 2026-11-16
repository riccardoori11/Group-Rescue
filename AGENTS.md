
# Group Rescue — Project Instructions

## Mission

Build a Firefox extension that selectively restores native
tab groups from user-selected Firefox session backups.

The MVP must:
- Parse native Firefox session backups locally.
- Recover saved/closed and window-associated groups.
- Preview groups and let users select individual tabs.
- Restore a selected native group in a new window.
- Preserve supported metadata and tab order.
- Never modify unrelated existing windows: detect interference,
  stop, and report it (see Isolation Policy).
- Handle damaged backups and partial failures safely.

## Architecture

Use TypeScript.

- src/session/: backup decoding and parsing
- src/restore/: native Firefox restoration
- src/ui/: user interface
- src/types/: shared contracts
- tests/: automated tests
- fixtures/: synthetic session fixtures

## Agent Routing

session_parser:
Delegate backup format research, decoding and extraction.

firefox_integrator:
Delegate WebExtension APIs, tab creation and group restoration.

frontend:
Delegate interface implementation and interaction design.

test_engineer:
Delegate correctness tests, hostile fixtures and regressions.

security_auditor:
Delegate security and privacy reviews. No source edits.

release_researcher:
Delegate release documentation and acquisition research
only after the recovery workflow is functioning.

## Delegation Policy

1. Do not spawn agents for trivial changes.
2. Prefer parallel work only when tasks are independent.
3. Define shared interfaces before parallel implementation.
4. Assign each agent explicit file ownership.
5. Do not allow competing edits to the same files.
6. Require tests and evidence for completed work.
7. Have the main agent integrate all components.
8. Never claim that a browser behavior has been tested
   unless an actual browser test was performed.

## Implementation Priorities

Phase 1: Validate session formats and Firefox API behavior.
Phase 2: Implement a minimal recovery demonstration.
Phase 3: Build the complete user interface.
Phase 4: Test corrupted inputs and browser behavior.
Phase 5: Perform security review and prepare release.

## Isolation Policy

Decided by the user on 2026-11-16 (option 1 of the feasibility
review). Firefox's public APIs cannot make restoration atomic, so
absolute prevention of effects on other windows is not claimed.
The extension must:
- Never deliberately touch tabs, groups or windows it did not create.
- Detect concurrent changes, stop further mutation and report them.
- Never compensate by moving, closing or recreating tabs.
- Disclose the residual race in the UI before restoration.
Details: src/restore/isolation-api-options.md.

## Scope Restrictions

Do not implement:
- Cloud storage or synchronization.
- Remote analytics by default.
- AI-powered tab organization.
- Automatic browser-wide session restoration.
- Cross-browser compatibility.
- Background session backups.
- General-purpose tab management.

Keep imported data local.
Do not persist raw session files.
Do not silently drop valid recoverable tabs.
Do not automatically open unsupported URL schemes.

## Definition of Done

A feature is complete only when:
- Its requirements are implemented.
- Relevant automated tests pass.
- Known limitations are documented.
- The main agent has reviewed integration effects.
- No unrelated user browser state is changed.
"""

