/** Minimal API probe, not the production GroupRestorer implementation. */
export async function restoreProbe(api, urls, metadata, signal) {
  // Validate the entire request before creating any browser state.
  if (!urls.length) throw new Error('At least one URL is required');
  for (const value of urls) {
    if (!['http:', 'https:'].includes(new URL(value).protocol)) {
      throw new Error('Only HTTP/HTTPS URLs are allowed');
    }
  }
  if (!api.tabs.group || !api.tabGroups?.update) throw new Error('Grouping APIs unavailable');
  const result = { outcomes: [], metadataApplied: false, cancelled: false };
  if (signal?.aborted) return { ...result, cancelled: true };
  const win = await api.windows.create({ url: 'about:blank', type: 'normal', incognito: false, focused: false });
  result.windowId = win.id;
  result.anchorTabId = win.tabs?.[0]?.id;
  const ids = [];
  for (let ordinal = 0; ordinal < urls.length; ordinal++) {
    if (signal?.aborted) {
      result.cancelled = true;
      for (let i = ordinal; i < urls.length; i++) result.outcomes.push({ ordinal: i, status: 'cancelled' });
      break;
    }
    try {
      const tab = await api.tabs.create({ windowId: win.id, index: ids.length + 1,
        url: urls[ordinal], active: false, discarded: true });
      ids.push(tab.id);
      result.outcomes.push({ ordinal, status: 'created', tabId: tab.id });
    } catch (error) {
      result.outcomes.push({ ordinal, status: 'failed', error: String(error) });
    }
  }
  if (ids.length) {
    try {
      result.groupId = await api.tabs.group({ tabIds: ids, createProperties: { windowId: win.id } });
      await api.tabGroups.update(result.groupId, metadata);
      result.metadataApplied = true;
    } catch (error) {
      result.groupError = String(error);
    }
  }
  // Keep the blank active anchor: activating an imported tab would load it.
  // Preserve all created state on failure for inspection; no automatic rollback.
  return result;
}
