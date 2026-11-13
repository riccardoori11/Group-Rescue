# Native group API probe

This is an isolated temporary add-on, not Group Rescue. Browser execution is
pending. It does not read backups or implement the TypeScript restoration contract.

1. Start Firefox desktop 139+ with a **disposable profile**. Record exact version
   and build from about:support. Use another window with a few unrelated tabs.
2. Open about:debugging#/runtime/this-firefox, choose Load Temporary Add-on and
   select this directory's manifest.json.
3. Click the extension toolbar action, then Run experiment once. It creates one
   window with a blank active anchor and three inactive discarded synthetic tabs.
4. Inspect the result: all three creates succeed, one group is returned, metadata
   is applied, and the resulting group is purple, named and collapsed. Confirm
   tab order a/b/a, including the duplicate, and discarded state of each tab.
5. Compare unrelatedBefore and unrelatedAfter in the output and inspect the
   original windows. Repeat with focus on an unrelated window during creation.
6. Record results and limitations in a separate dated observation file. Remove
   the temporary add-on and close only windows created by the experiment.

Synthetic .invalid URLs avoid contacting real websites; they cannot prove loading
behavior by themselves. For network verification, replace the three URLs in
experiment.js with a disposable local HTTP server's instrumented endpoints. No
requests should occur until a restored tab is activated. Do not close the active
blank anchor during that check. Do not add host permissions or log real backup data.

Run orchestration mocks from repository root:

```sh
node --test --test-reporter=spec tests/restore-probe.test.mjs
```

Mocks demonstrate control flow only. They cannot establish Firefox behavior,
native persistence or compatibility. Re-running the experiment creates fresh
state; automatic retry of an existing restoration is deliberately absent.
