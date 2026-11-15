import assert from 'node:assert/strict';

const copy = value => structuredClone(value);
class Event {
  listeners = new Set();
  addListener = listener => this.listeners.add(listener);
  removeListener = listener => this.listeners.delete(listener);
  emit(...args) { for (const listener of this.listeners) listener(...copy(args)); }
}

/** Stateful public-API fake, not a Firefox simulator or browser isolation proof. */
export class FirefoxFake {
  windows = new Map();
  tabs = new Map();
  groups = new Map();
  calls = [];
  hooks = new Map();
  nextWindow = 30;
  nextTab = 200;
  nextGroup = 600;

  constructor() {
    this.windows.set(10, { id: 10 }); this.windows.set(20, { id: 20 });
    for (const tab of [
      { id: 100, windowId: 10, index: 0, url: 'https://sentinel.invalid/pinned', pinned: true, active: true, groupId: -1 },
      { id: 101, windowId: 10, index: 1, url: 'https://sentinel.invalid/a', pinned: false, active: false, groupId: 500 },
      { id: 102, windowId: 10, index: 2, url: 'https://sentinel.invalid/b', pinned: false, active: false, groupId: 500 },
      { id: 103, windowId: 20, index: 0, url: 'https://sentinel.invalid/other', pinned: false, active: true, groupId: 501 },
    ]) this.tabs.set(tab.id, { ...tab, discarded: false });
    this.groups.set(500, { id: 500, windowId: 10, title: 'Sentinel A', color: 'blue', collapsed: false });
    this.groups.set(501, { id: 501, windowId: 20, title: 'Sentinel B', color: 'purple', collapsed: true });
    this.api = {
      windows: {
        onRemoved: new Event(),
        create: args => this.invoke('windows.create', args, () => {
          assert.deepEqual(args, { url: 'about:blank', type: 'normal', incognito: false, focused: false });
          const id = this.nextWindow++; this.windows.set(id, { id });
          const anchor = { id: this.nextTab++, windowId: id, index: 0, url: 'about:blank', active: true, pinned: false, groupId: -1, discarded: false };
          this.tabs.set(anchor.id, anchor); this.api.tabs.onCreated.emit(anchor);
          return { id, tabs: [anchor] };
        }),
        getAll: args => this.invoke('windows.getAll', args, () => {
          assert.deepEqual(args, { populate: false });
          return [...this.windows.values()];
        }),
      },
      tabs: {
        onCreated: new Event(), onActivated: new Event(), onRemoved: new Event(), onDetached: new Event(),
        onAttached: new Event(), onMoved: new Event(), onUpdated: new Event(),
        query: args => this.invoke('tabs.query', args, () => {
          assert.deepEqual(args, {});
          return [...this.tabs.values()].sort((a, b) => a.windowId - b.windowId || a.index - b.index);
        }),
        create: args => this.invoke('tabs.create', args, () => {
          assert.ok(this.windows.has(args.windowId), 'never fall back to focused sentinel window');
          assert.equal(args.active, false); assert.equal(args.discarded, true);
          assert.ok(['http:', 'https:'].includes(new URL(args.url).protocol));
          assert.equal(args.cookieStoreId, undefined, 'never pass backup container ID into browser');
          const existing = [...this.tabs.values()].filter(tab => tab.windowId === args.windowId);
          assert.ok(Number.isInteger(args.index) && args.index >= 1 && args.index <= existing.length);
          for (const tab of existing) if (tab.index >= args.index) tab.index++;
          const tab = { ...args, id: this.nextTab++, pinned: false, groupId: -1 };
          this.tabs.set(tab.id, tab); this.api.tabs.onCreated.emit(tab);
          return tab;
        }),
        group: args => this.invoke('tabs.group', args, () => {
          assert.ok(args.tabIds.length > 0);
          const tabs = args.tabIds.map(id => {
            assert.ok(this.tabs.has(id), 'grouping removed tabs is rejected');
            return this.tabs.get(id);
          });
          let group;
          if (args.groupId !== undefined) {
            group = this.groups.get(args.groupId); assert.ok(group, 'existing group must survive');
          } else {
            assert.ok(this.windows.has(args.createProperties?.windowId), 'new group requires explicit destination');
            group = { id: this.nextGroup++, windowId: args.createProperties.windowId, title: '', color: 'blue', collapsed: false };
            this.groups.set(group.id, group);
          }
          assert.ok(tabs.every(tab => tab.windowId === group.windowId), 'cannot group across windows');
          for (const tab of tabs) tab.groupId = group.id;
          return group.id;
        }),
      },
      tabGroups: {
        onRemoved: new Event(), onMoved: new Event(), onUpdated: new Event(),
        get: id => this.invoke('tabGroups.get', id, () => {
          assert.ok(this.groups.has(id), 'group no longer exists'); return this.groups.get(id);
        }),
        update: (id, properties) => this.invoke('tabGroups.update', { id, properties }, () => {
          assert.ok(this.groups.has(id), 'group no longer exists');
          const group = this.groups.get(id); Object.assign(group, properties);
          this.api.tabGroups.onUpdated.emit(group); return group;
        }),
      },
    };
    this.initialSentinels = this.sentinelSnapshot();
  }

  intercept(name, occurrence, hook) { this.hooks.set(`${name}:${occurrence}`, hook); }
  async invoke(name, args, effect) {
    const occurrence = this.calls.filter(call => call.name === name).length + 1;
    const call = { name, args: copy(args), occurrence, effectCompleted: false };
    this.calls.push(call);
    const hook = this.hooks.get(`${name}:${occurrence}`);
    await hook?.before?.(this, call);
    const result = copy(effect()); call.effectCompleted = true;
    await hook?.after?.(this, result, call);
    return result;
  }
  mutations() { return this.calls.filter(call => ['windows.create', 'tabs.create', 'tabs.group', 'tabGroups.update'].includes(call.name)); }
  snapshot() { return copy({ windows: [...this.windows.values()], tabs: [...this.tabs.values()], groups: [...this.groups.values()] }); }
  sentinelSnapshot() {
    const state = this.snapshot();
    return { windows: state.windows.filter(window => [10, 20].includes(window.id)),
      tabs: state.tabs.filter(tab => [10, 20].includes(tab.windowId)).sort((a, b) => a.id - b.id),
      groups: state.groups.filter(group => [10, 20].includes(group.windowId)).sort((a, b) => a.id - b.id) };
  }
  removeTab(id) {
    const tab = this.tabs.get(id); if (!tab) return;
    this.tabs.delete(id);
    for (const other of this.tabs.values()) if (other.windowId === tab.windowId && other.index > tab.index) other.index--;
    this.api.tabs.onRemoved.emit(id, { windowId: tab.windowId, isWindowClosing: false });
    this.removeEmptyGroups();
  }
  removeWindow(id) {
    if (!this.windows.delete(id)) return;
    for (const tab of [...this.tabs.values()]) if (tab.windowId === id) {
      this.tabs.delete(tab.id); this.api.tabs.onRemoved.emit(tab.id, { windowId: id, isWindowClosing: true });
    }
    this.removeEmptyGroups(); this.api.windows.onRemoved.emit(id);
  }
  moveTab(id, destination = 20) {
    const tab = this.tabs.get(id); assert.ok(tab);
    const oldWindowId = tab.windowId, oldPosition = tab.index;
    for (const other of this.tabs.values()) if (other.windowId === oldWindowId && other.index > oldPosition) other.index--;
    this.api.tabs.onDetached.emit(id, { oldWindowId, oldPosition });
    tab.windowId = destination;
    tab.index = [...this.tabs.values()].filter(other => other.id !== id && other.windowId === destination).length;
    tab.groupId = -1; tab.active = false;
    this.api.tabs.onAttached.emit(id, { newWindowId: destination, newPosition: tab.index });
    this.removeEmptyGroups();
  }
  removeEmptyGroups() {
    for (const group of [...this.groups.values()]) if (![...this.tabs.values()].some(tab => tab.groupId === group.id)) {
      this.groups.delete(group.id); this.api.tabGroups.onRemoved.emit(group);
    }
  }
}

export function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
