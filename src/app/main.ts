import { WorkerRecoveryParser } from '../session/index.js';
import { createGroupRestorer } from '../restore/index.js';
import type { FirefoxRestoreApi } from '../restore/firefox-api.js';
import { mountRecoveryUI } from '../ui/index.js';
import { createRecoveryApplication } from './controller.js';

const host = globalThis as typeof globalThis & { browser: FirefoxRestoreApi };
const root = document.getElementById('app');
if (!root) throw new Error('Recovery page mount is missing.');
const app = createRecoveryApplication({
  parser: new WorkerRecoveryParser(),
  restorer: createGroupRestorer(host.browser),
  // No URL, storage or user-setting override. Restore is test-only until the
  // documented isolation requirement is resolved by a scoped product decision.
  restoreAllowed: false,
});
mountRecoveryUI(root, app);
