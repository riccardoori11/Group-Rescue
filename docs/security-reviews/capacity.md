# Import resource review — 2026-11-16

Independent read-only review covered the application, parser supervisor and UI.
The architect integrated the fixes. The reviewer inspected and hashed source;
the reviewer did not execute tests or Firefox for this review.

## Findings and dispositions

| Finding | Severity | Disposition |
| --- | --- | --- |
| All groups and diagnostics rendered eagerly despite per-group tab pagination | Medium | Initial preview shows 20 matching groups and up to 100 tabs per group. Each diagnostic list initially shows 100 records. Explicit expansion exposes the remaining records; search covers undisplayed data. These are initial-render bounds, not permanent DOM ceilings. |
| Multi-megabyte imported names, URLs and colors copied into DOM/ARIA | Medium | Display excerpts cap names at 256, URLs at 512 and colors at 64 UTF-16 code units, including the ellipsis. Diagnostic text is bounded too. Full normalized values remain available to search and recovery. The preview explains shortening. |
| Every recovery progress update rebuilt a lookup over all imported tabs | Medium | The lookup is built once per parse-result identity and released on replacement, Clear and disposal. Outcome rendering reuses it. |
| Cancelled file reads could overlap subsequent imports | Medium | Firefox uses native FileReader. The supervisor aborts pending reads on cancellation and deadline; reader handlers and abort listeners are detached on every terminal path. The non-FileReader test fallback remains non-abortable and is documented. |

The final source inspection found no new security regression. Full-string search
still lowercases and scans source text synchronously. Its resource cost depends
on the input and hardware; display pagination does not bound that cost. The
capacity harness includes searches beyond 1 MiB excerpts and records their
observed timings, without establishing a universal responsiveness guarantee.

The 32 MiB input and 128 MiB expanded-byte limits apply to individual imports.
They do not cap total JavaScript heap or Firefox process memory. Worker message
copies, decoded text, object graphs, normalized records, maps and DOM add memory.
Clear releases owned references; it does not promise immediate reclamation or
secure erasure.

## Reviewed source

| File | SHA-256 |
| --- | --- |
| `src/session/parser.ts` | `3f1f6c576798f03650bbf4087ad3befb743538a0d378915570fab2e178a4810f` |
| `src/ui/index.ts` | `0a80e1b28f6dc6fbbf0f35ac274421134fd6165e6db3a942d39e6444a61fe30e` |

Validation is recorded separately in the [implementation status](../m1-integration-status.md)
and [capacity test plan](../../tests/browser/capacity-test-plan.md). Controlled
FileReader unit tests verify abort dispatch, terminal cleanup, late callbacks
and replacement reads. Those tests are distinct from actual native-browser
observations.
