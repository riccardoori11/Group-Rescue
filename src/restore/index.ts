export { FirefoxGroupRestorer } from './group-restorer.js';
export type { FirefoxRestoreApi, FirefoxEvent, FirefoxGroup, FirefoxTab, FirefoxWindow } from './firefox-api.js';
import type { GroupRestorer } from '../types/recovery.js';
import type { FirefoxRestoreApi } from './firefox-api.js';
import { FirefoxGroupRestorer } from './group-restorer.js';

export function createGroupRestorer(api: FirefoxRestoreApi): GroupRestorer {
  return new FirefoxGroupRestorer(api);
}
