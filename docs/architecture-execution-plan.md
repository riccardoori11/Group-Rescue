# Group Rescue architecture and execution plan

Planning review: 2026-11-13. Proposed implementation plan; no production changes
or new browser validation were performed for this review.

## Decision

Keep the TypeScript module boundaries and the five existing specialist roles.
Add explicit main-agent ownership of shared contracts, application orchestration,
build configuration, manifest, integration and acceptance decisions. Do not add
more permanent agents now. `release_researcher` appears in AGENTS.md but has no
configuration under `codex/agents/`; defer configuring it until release work starts.

The independent feasibility review and evidence supersede the older feasibility
plan's statement that no browser experiment has run. Recorded experiments cover
one Firefox 147.0.4 Linux headless build. They do not establish a working importer
or a supported release range. Reuse that evidence; do not restart broad research.

The product reconstructs selected links from supported, unencrypted backups as
an open native group in a new window. Reading saved/closed groups does not mean
writing Firefox's saved-group registry. History, forms, login state and original
profile-specific container identity are outside the restoration promise.

## Ownership and agent changes

| Owner | Exclusive implementation area | Required result |
| --- | --- | --- |
| Main architect | `src/types/`, proposed `src/app/`, root build/manifest configuration, integration documentation | Versioned contracts, application lifetime, assembled extension, milestone decisions |
| session_parser | `src/session/` | Bounded local worker decoding, collection adapters, provenance and explicit diagnostics |
| firefox_integrator | `src/restore/` | Restoration state machine, ownership tracking, cancellation, stage-specific retry |
| frontend | `src/ui/` | Accessible local-file import, preview, selection and accurate progress/results |
| test_engineer | `tests/`, `fixtures/` | Independent expected results, hostile inputs and disposable-profile browser tests |
| security_auditor | Read-only review | Evidence-backed findings before ingestion implementation and before release |

Keep existing model assignments pending evidence that a particular task needs a
change. Strengthen task instructions, not team size:

- Parser: separate factual collection provenance from inferred window lifecycle;
  a record under `windows` is not proof the window was open at backup time.
- Integrator: record ownership conflicts, reconcile browser state around mutations,
  check cancellation across every await, stop on destination loss and separate
  creation, grouping and metadata retry.
- Frontend: use a full extension page, neutral provenance labels, no imported remote
  favicons, visible unsupported tabs and explicit container downgrade acknowledgement.
- Test engineer: make browser harnesses reproducible and keep input-format coverage
  separate from destination-browser compatibility.
- Security auditor: review decoder limits, URL policy, permissions and data lifetime
  early; remain independent and make no source edits.

Each delegated implementation task must specify files, fixed contract version,
acceptance cases and evidence. Workers must accommodate others' changes and never
revert them. Shared contract changes return to the architect. With four available
slots, run at most three specialists alongside the architect and schedule frontend
and security work in subsequent waves.

## Proposed data flow

Local file → bounded worker decoder → collection adapters → normalized groups and
diagnostics → explicit selection → validated restore plan → restoration ledger →
new destination window and native group → reconciled per-tab result.

Keep raw bytes and parsed data in memory. Restoration receives only the selected
normalized projection, never raw Firefox state. Use no remote previews or raw
backup persistence. Clear releases worker and application references; do not claim
secure erasure of browser-managed memory.

The application page owns one recovery operation at a time. The MVP has no
crash/reload-resume promise. Define and test page-close behavior before enabling
retry; cancellation cannot undo an already issued browser operation.

Before implementation, revise `src/types/recovery.ts` to define:

1. Collection provenance independently of inferred open/closed lifecycle.
2. Stable import-local occurrence keys, preserving duplicate URLs and separate
   candidates from different collections.
3. A validated immutable restore plan with selected order and container consent.
4. An operation ledger covering destination/anchor IDs, tab creation and surviving
   ownership, grouping, per-field metadata, cancellation and conflicts.
5. Explicit failed-only retry inputs and outcomes, without recreating successful
   tabs or silently replacing user-moved/deleted tabs.
6. Decoder size/count/depth budgets, global count-limit semantics, worker deadline,
   error classifications and cancellation distinct from invalid input.

## Execution milestones

### M0 — Freeze contracts and safety acceptance cases

Architect updates contracts and creates the minimal TypeScript build/typecheck/test
setup. Parser and integrator review their boundaries. Test engineer establishes
sanitized synthetic fixture provenance and reproducible disposable-profile setup.
Security auditor reviews limits, permissions and ownership design.

Exit: agreed contracts, reproducible baseline commands, explicit supported input
categories and executable regression cases for known probe defects. Do not present
the existing JavaScript API probe as production restoration code.

### M1 — Prove one complete recovery path

After M0, parser and integrator implement independently against the same contracts;
test engineer builds fixtures and independent expected results. Architect integrates
them and gives frontend the minimal import/preview/selection page task.

First demonstration: a Firefox-generated compressed saved/closed-group fixture,
decoded inside the packaged extension, previewed, and restored as one new native
group using only a selected subset containing duplicate URL occurrences.
Include a non-final current history entry, an unsupported URL and an unselected
valid tab in that fixture. Begin extraction with `savedGroups[].tabs[].state`;
expand collection coverage in M2.

Exit evidence:

- Selected occurrences, order and supported metadata match the resulting group.
- Unselected and unsupported entries remain unopened and visibly accounted for.
- Empty eligible selection creates no destination window.
- Instrumented endpoints show no imported-page loading before activation.
- Sentinel windows retain their tab IDs, order, pinning and group membership.
- Final-create cancellation, destination loss, middle-create failure and failed-only
  retry produce accurate outcomes without duplicated successful tabs.
- Moved/deleted tab conflicts are detected and never deliberately reclaimed.

The main unresolved feasibility gate is the query/mutation race when a user moves
a tab concurrently. Event tracking and ownership queries are mitigations, not an
atomic guarantee. Preserve the project's isolation requirement: if it cannot be
met, block completion and bring a concrete design or scope decision to the user.
Do not silently weaken the promise.

### M2 — Complete the scoped MVP

Cover saved groups, window-associated groups, closed groups and closed-window
collections using explicit adapters. Finish search, individual tab selection,
diagnostics, cancellation, partial results, safe retry and Clear loaded backup.
Keep one selected group per restore operation for the initial MVP.

Damage handling means bounded rejection for unreadable compression/JSON, and
explicit partial extraction for recognizable structures with damaged siblings.
It does not promise forensic reconstruction of arbitrary truncated bytes.
Encrypted and unknown layouts receive explicit unsupported results.

Exit: every recognized candidate is represented by a recoverable record or a
diagnostic; every selected occurrence has a terminal or explicit unresolved
outcome. No URL/history substitution or silent deduplication is allowed.

### M3 — Harden and qualify support

Test malformed LZ4/UTF-8/JSON, excessive size/depth/counts, mixed valid/invalid
records, malicious titles, container consent and interruption at each async stage.
Exercise actual packaged-extension behavior in disposable Firefox profiles,
including focus changes, moves/closures, loading and native save/restart behavior.
Record exact builds/platforms; advertise only the tested compatibility matrix.

Security auditor reviews implemented ingestion, UI, permissions, logs, storage,
network behavior and recovery isolation. Architect owns finding resolution.

Exit: required checks pass, blocking findings resolved, limitations documented and
browser evidence attached to the actual implementation.

### M4 — Release preparation

Only then configure/delegate release research: packaging/signing requirements,
copy-first backup guidance, privacy statement and accurate supported-version and
data-loss limitations. Publication remains a separate action from implementation.

## Evidence and references

- [Independent review](independent-feasibility-review.md)
- [Recorded browser evidence and limitations](review-evidence/README.md)
- [Original feasibility plan](feasibility-plan.md)
- [Current proposed contracts](../src/types/recovery.ts)
- [MDN tabs.group](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/group)
  documents grouping and the current-window default: explicit destination IDs
  belong on all new-group paths.
- [MDN tabGroups.update](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabGroups/update)
  documents title, color and collapsed metadata updates.

The MDN pages were checked during this planning review. Documentation and prior
recorded experiments do not replace new tests of the production implementation.
