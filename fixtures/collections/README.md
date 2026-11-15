# Multi-collection unit fixtures

These files are hand-authored synthetic unit fixtures, not Firefox captures or
evidence of historical-format compatibility. No profile, private browsing data
or actual user backup was used. `session.json` intentionally reuses IDs and URLs
across all five collection locations; `expected.json` independently specifies
candidate identity, source paths, metadata, current history, context and tab order.

Direct tabs retain their original window-array ordinals and actual source paths.
Their keys include the group path. Missing or ambiguous valid references use
the explicit inferred-group policy in architect revision `10f170d` (contract v3),
retaining each associated tab once with real paths and diagnostics. Wrapped tabs
retain their exact wrapper occurrence path as the key.
All window lifecycle values remain unknown; collection location is recorded
separately. No global group enumeration order is asserted by these fixtures.

The exact global serialized budgets are 7 groups, 12 tabs, 15 history entries and
3 window candidates. Ten tabs are emitted; ungrouped window tabs still consume
the serialized tab/history budgets. Unsupported current URLs remain visible;
no earlier safe history URL is substituted. Equal IDs in different windows and
equal URLs in different collections must never cause merging or deduplication.

Run `tests/collections.test.mjs` against the compiled parser using
`GROUP_RESCUE_PARSER_MODULE`, or after the architect's build integrates the new
adapters. Adversarial variants are generated in that test file; they do not alter
the native M1 capture or its provenance. The old browser isolation failure stays
an independent product blocker.
