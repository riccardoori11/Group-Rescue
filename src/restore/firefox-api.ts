import type { GroupMetadata } from '../types/recovery.js';

/** Minimal public Firefox API surface. Inject browser itself in an extension,
 * or a failure-injection adapter in tests. No privileged/session APIs are used.
 */
export interface FirefoxEvent<Args extends unknown[]> {
  addListener(listener: (...args: Args) => void): void;
  removeListener(listener: (...args: Args) => void): void;
}

export interface FirefoxTab {
  id?: number;
  windowId: number;
  index: number;
  active: boolean;
  pinned: boolean;
  groupId: number;
}

export interface FirefoxWindow {
  id?: number;
  tabs?: FirefoxTab[];
}

export interface FirefoxGroup extends GroupMetadata {
  id: number;
  windowId: number;
}

export interface FirefoxRestoreApi {
  windows: {
    create(properties: {
      url: 'about:blank'; type: 'normal'; incognito: false; focused: false;
    }): Promise<FirefoxWindow>;
    getAll(properties: { populate: false }): Promise<FirefoxWindow[]>;
    onRemoved: FirefoxEvent<[number]>;
  };
  tabs: {
    create(properties: {
      windowId: number; index: number; url: string;
      active: false; discarded: true;
      /** Firefox accepts a title only together with discarded: true. */
      title?: string;
    }): Promise<FirefoxTab>;
    /** Unfiltered query needs no tabs/host permission for IDs and ownership. */
    query(properties: Record<string, never>): Promise<FirefoxTab[]>;
    group(properties: {
      tabIds: number[]; createProperties?: { windowId: number }; groupId?: number;
    }): Promise<number>;
    onCreated: FirefoxEvent<[FirefoxTab]>;
    onActivated: FirefoxEvent<[{ tabId: number; windowId: number; previousTabId?: number }]>;
    onRemoved: FirefoxEvent<[number, { windowId: number; isWindowClosing: boolean }]>;
    onDetached: FirefoxEvent<[number, { oldWindowId: number; oldPosition: number }]>;
    onAttached: FirefoxEvent<[number, { newWindowId: number; newPosition: number }]>;
    onMoved: FirefoxEvent<[number, { windowId: number; fromIndex: number; toIndex: number }]>;
    onUpdated: FirefoxEvent<[number, object, FirefoxTab]>;
  };
  tabGroups: {
    get(groupId: number): Promise<FirefoxGroup>;
    update(groupId: number, properties: Partial<GroupMetadata>): Promise<FirefoxGroup>;
    onRemoved: FirefoxEvent<[FirefoxGroup]>;
    onMoved: FirefoxEvent<[FirefoxGroup]>;
    onUpdated: FirefoxEvent<[FirefoxGroup]>;
  };
}
