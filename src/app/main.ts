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
  // Product decision 2026-11-16: restoration ships with detect-stop-report
  // isolation (see AGENTS.md). Still no URL, storage or user-setting override.
  restoreAllowed: true,
});
mountRecoveryUI(root, app);
