/* Privileged fixture generation only. Never shipped in the extension. */
const [scenario, outputDirectory, done] = arguments;
(async () => {
  const { SessionStore } = ChromeUtils.importESModule('resource:///modules/sessionstore/SessionStore.sys.mjs');
  const { SessionSaver } = ChromeUtils.importESModule('resource:///modules/sessionstore/SessionSaver.sys.mjs');
  const window = Services.wm.getMostRecentWindow('navigator:browser');
  const browser = window.gBrowser;
  const tabs = scenario.tabs.map(state => {
    const tab = browser.addTab('about:blank', {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
      createLazyBrowser: true,
      skipAnimation: true,
    });
    SessionStore.setTabState(tab, JSON.stringify(state));
    return tab;
  });
  const group = browser.addTabGroup(tabs, { label: scenario.title, color: scenario.color });
  group.collapsed = scenario.collapsed;
  SessionStore.addSavedTabGroup(group);
  await browser.removeTabGroup(group, { skipPermitUnload: true });
  await SessionSaver.run();
  const nativePath = PathUtils.join(PathUtils.profileDir, 'sessionstore-backups', 'recovery.jsonlz4');
  const raw = await IOUtils.read(nativePath);
  const decoded = await IOUtils.readJSON(nativePath, { decompress: true });
  const saved = decoded.savedGroups.find(item => item.name === scenario.title);
  if (!saved || saved.tabs.length !== scenario.tabs.length) throw new Error('Native saved group missing');
  const sanitized = {
    version: decoded.version,
    windows: [],
    savedGroups: [{
      id: 'm1-saved', name: saved.name, color: saved.color,
      collapsed: saved.collapsed, saved: true,
      tabs: saved.tabs.map((tab, ordinal) => {
        const state = tab.state;
        const wanted = scenario.tabs[ordinal];
        if (JSON.stringify(state.entries.map(entry => ({ url: entry.url, title: entry.title }))) !== JSON.stringify(wanted.entries)
            || state.index !== wanted.index) throw new Error('Native history differs from supplied scenario');
        // Explicit allowlist removes private/profile/runtime fields and normalizes ID.
        return { state: {
          entries: state.entries.map(entry => ({ url: entry.url, title: entry.title })),
          index: state.index, groupId: 'm1-saved', userContextId: 0,
        } };
      }),
    }],
  };
  const jsonPath = PathUtils.join(outputDirectory, 'saved-group.json');
  const compressedPath = PathUtils.join(outputDirectory, 'saved-group.jsonlz4');
  await IOUtils.writeUTF8(jsonPath, JSON.stringify(sanitized, null, 2) + '\n');
  // Recompression of the allowlisted projection uses Firefox's own writer.
  await IOUtils.writeJSON(compressedPath, sanitized, { compress: true });
  const roundtrip = await IOUtils.readJSON(compressedPath, { decompress: true });
  if (JSON.stringify(roundtrip) !== JSON.stringify(sanitized)) throw new Error('Firefox roundtrip mismatch');
  return {
    browser: { version: Services.appinfo.version, buildId: Services.appinfo.appBuildID, os: Services.appinfo.OS, abi: Services.appinfo.XPCOMABI, source: Services.appinfo.sourceURL },
    rawCapture: Array.from(raw),
    nativeCollection: 'savedGroups[].tabs[].state',
    nativeHistoryVerified: true, firefoxRoundtripVerified: true,
  };
})().then(value => done({ value }), error => done({ error: String(error), stack: error.stack }));
