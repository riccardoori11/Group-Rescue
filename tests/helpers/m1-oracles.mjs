import assert from 'node:assert/strict';
import { savedExpected } from './m1-corpus.mjs';

export function allDiagnostics(result) {
  return [...result.diagnostics, ...result.groups.flatMap(group => [
    ...group.diagnostics, ...group.tabs.flatMap(tab => tab.diagnostics),
  ])];
}

export function verifyDiagnostics(result) {
  for (const diagnostic of allDiagnostics(result)) {
    assert.equal(typeof diagnostic.code, 'string');
    assert.ok(diagnostic.code.length > 0);
    assert.ok(['warning', 'error'].includes(diagnostic.severity));
    assert.equal(typeof diagnostic.sourcePath, 'string');
    assert.equal(typeof diagnostic.message, 'string');
    assert.doesNotMatch(JSON.stringify(diagnostic), /https?:\/\/|about:config|SYNTHETIC_PRIVATE_MARKER|<script>|onerror=/i);
  }
}

export function verifySavedParse(result) {
  assert.equal(result.status, savedExpected.status);
  assert.equal(result.groups.length, 1);
  const [group] = result.groups;
  assert.equal(group.provenance.collection, savedExpected.collection);
  assert.equal(group.provenance.sourcePath, savedExpected.sourcePath);
  assert.equal(group.provenance.windowLifecycle, 'unknown');
  assert.equal(group.sourceGroupId, savedExpected.sourceGroupId);
  assert.equal(group.title, savedExpected.metadata.title);
  assert.equal(group.color, savedExpected.metadata.color);
  assert.equal(group.sourceColor, savedExpected.sourceColor);
  assert.equal(group.collapsed, savedExpected.metadata.collapsed);
  assert.equal(group.key, savedExpected.sourcePath);
  assert.equal(group.tabs.length, savedExpected.tabs.length);
  assert.equal(new Set(group.tabs.map(tab => tab.key)).size, group.tabs.length);
  group.tabs.forEach((tab, index) => {
    const expected = savedExpected.tabs[index];
    for (const field of ['sourcePath', 'ordinal', 'url', 'title', 'eligibility', 'sourceContext']) {
      assert.equal(tab[field], expected[field], `tab ${index}: ${field}`);
    }
    assert.equal(tab.key, expected.sourcePath);
  });
  assert.ok(group.tabs[4].diagnostics.length > 0, 'unsupported tab stays visible with a reason');
  verifyDiagnostics(result);
}

export function verifyCorpusResult(result, scenario) {
  assert.equal(result.status, scenario.status, scenario.name);
  assert.ok(Array.isArray(result.groups));
  assert.ok(Array.isArray(result.diagnostics));
  assert.equal(new Set(result.groups.map(group => group.key)).size, result.groups.length);
  const tabs = result.groups.flatMap(group => group.tabs);
  assert.equal(new Set(tabs.map(tab => tab.key)).size, tabs.length, 'occurrence keys unique across all groups');
  for (const tab of tabs) assert.ok(['default', 'container', 'invalid'].includes(tab.sourceContext), 'every tab explicitly accounts for its source context');
  if (['invalid', 'unsupported', 'limit-exceeded', 'cancelled'].includes(result.status)) {
    assert.deepEqual(result.groups, [], 'whole-input failure exposes no groups');
    assert.ok(result.diagnostics.length > 0, 'failure classification has a reason');
  }
  if (scenario.saved) verifySavedParse(result);
  if (scenario.groupCount !== undefined) assert.equal(result.groups.length, scenario.groupCount);
  if (scenario.tabCount !== undefined) assert.equal(tabs.length, scenario.tabCount);
  if (scenario.tab) {
    const tab = result.groups[0].tabs[0];
    for (const [field, expected] of Object.entries(scenario.tab)) assert.equal(tab[field], expected);
    if (scenario.forbiddenUrls) assert.ok(!scenario.forbiddenUrls.includes(tab.url), 'invalid index never substitutes history');
  }
  if (scenario.retainedOrdinals) {
    const group = result.groups[0];
    for (const ordinal of scenario.retainedOrdinals) {
      const tab = group.tabs.find(item => item.ordinal === ordinal);
      assert.ok(tab, `valid sibling ${ordinal} retained`);
      assert.equal(tab.url, savedExpected.tabs[ordinal].url);
    }
    assert.ok(allDiagnostics(result).some(d => d.sourcePath.startsWith(scenario.diagnosedPath)));
  }
  if (scenario.containerOrdinal !== undefined) {
    assert.equal(result.groups[0].tabs[scenario.containerOrdinal].sourceContainerId, 7);
    assert.equal(result.groups[0].tabs[scenario.containerOrdinal].sourceContext, 'container');
  }
  if (scenario.malicious) {
    assert.match(result.groups[0].title, /^<img /);
    assert.equal({}.m1Polluted, undefined, 'prototype keys never affect application objects');
  }
  if (result.status === 'partial') assert.ok(allDiagnostics(result).length > 0);
  verifyDiagnostics(result);
}

/** Independent normalized input; never produced by the implementation under test. */
export function savedGroup() {
  return {
    key: savedExpected.sourcePath,
    provenance: { collection: 'savedGroups', sourcePath: savedExpected.sourcePath, windowLifecycle: 'unknown' },
    sourceGroupId: savedExpected.sourceGroupId,
    ...savedExpected.metadata,
    sourceColor: 'gray',
    tabs: savedExpected.tabs.map(tab => ({ ...tab, key: tab.sourcePath, diagnostics: [] })),
    diagnostics: [],
  };
}

export function selectedRequest(group = savedGroup()) {
  return { group, selectedTabKeys: savedExpected.selectionClickOrdinals.map(i => group.tabs[i].key),
    acknowledgedDefaultContainerKeys: [] };
}

export function verifySuccessfulRestore(snapshot, browser, plan) {
  assert.equal(snapshot.status, 'complete');
  assert.equal(snapshot.stage, 'settled');
  assert.equal(snapshot.outcomes.length, plan.tabs.length);
  assert.deepEqual(snapshot.outcomes.map(outcome => outcome.key), plan.tabs.map(tab => tab.key));
  assert.equal(new Set(snapshot.outcomes.map(outcome => outcome.browserTabId)).size, plan.tabs.length);
  assert.equal(snapshot.destination.ownership, 'owned');
  assert.equal(snapshot.group.ownership, 'owned');
  for (const outcome of snapshot.outcomes) {
    assert.equal(outcome.creation, 'created');
    assert.equal(outcome.presence, 'owned');
    assert.equal(outcome.grouping, 'grouped');
    assert.equal(outcome.retryableCreation, false);
  }
  const destinationId = snapshot.destination.id;
  const tabs = browser.snapshot().tabs.filter(tab => tab.windowId === destinationId).sort((a, b) => a.index - b.index);
  const restored = tabs.filter(tab => tab.groupId === snapshot.group.id);
  assert.deepEqual(restored.map(tab => tab.url), savedExpected.selectedUrls);
  assert.deepEqual(restored.map(tab => tab.id), snapshot.outcomes.map(outcome => outcome.browserTabId));
  assert.ok(restored.every(tab => !tab.active && tab.discarded));
  assert.ok(tabs.some(tab => tab.id === snapshot.anchor.id && tab.active && tab.groupId === -1));
  const group = browser.snapshot().groups.find(item => item.id === snapshot.group.id);
  for (const [field, expected] of Object.entries(savedExpected.metadata)) {
    assert.equal(group[field], expected);
    assert.equal(snapshot.metadata[field], 'applied');
  }
  assert.equal(snapshot.cancellation.requested, false);
  assert.deepEqual(browser.sentinelSnapshot(), browser.initialSentinels, 'unrelated windows preserved');
}
