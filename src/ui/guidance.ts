import { DEFAULT_PARSE_LIMITS } from '../types/limits.js';
import type { ParseResult } from '../types/recovery.js';

/**
 * Static help text and the "nothing to show" renderer. Everything here is
 * application-authored; imported file names and values are only ever passed
 * through textContent by the caller, never interpreted as markup.
 */
export type Make = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) => HTMLElementTagNameMap[K];

/**
 * Optional facts about the loaded backup. The parser does not supply these yet.
 * Pass whatever is known; absent fields are simply not shown, so a later parser
 * change only has to populate this object at the single call site in index.ts.
 */
export interface BackupDetails {
  /** Milliseconds since the Unix epoch (Firefox's session `session.lastUpdate`). */
  readonly lastUpdate?: number;
  readonly windowCount?: number;
  readonly tabCount?: number;
}

const maxInputMiB = Math.floor(DEFAULT_PARSE_LIMITS.maxInputBytes / (1024 * 1024));

/** Facts that are true of every Firefox profile; used by both screens. */
export const backupFiles: ReadonlyArray<readonly [name: string, description: string]> = [
  ['recovery.jsonlz4', 'your current session. Firefox updates it within about 15 seconds of a change.'],
  ['previous.jsonlz4', 'the session as it was before the last restart.'],
  ['upgrade.jsonlz4-<build number>', 'sessions from before a Firefox update.'],
];

function list(make: Make, tag: 'ul' | 'ol', items: readonly (string | readonly [string, string])[]): HTMLElement {
  const element = make(tag);
  for (const item of items) {
    const row = make('li');
    if (typeof item === 'string') row.textContent = item;
    else row.append(make('code', item[0]), make('span', `: ${item[1]}`));
    element.append(row);
  }
  return element;
}

/** Screen A: how to copy a backup without disturbing Firefox. */
export function copyInstructions(make: Make): HTMLElement {
  const box = make('div', undefined, 'how-to');
  box.dataset.testid = 'copy-instructions';
  box.append(
    make('h3', 'How to copy a backup safely'),
    list(make, 'ol', [
      'In Firefox, open about:support. In the Profile Folder row, choose Open Folder (Open Directory on Linux, Show in Finder on macOS).',
      'Open the sessionstore-backups folder.',
      'Copy one backup file to another folder, such as Documents. Copy it; do not move, rename or edit the original, because Firefox keeps using it.',
      'Choose the copy below. Any file name is accepted, including .jsonlz4, .baklz4 and upgrade.jsonlz4-<build number>.',
    ]),
    make('p', 'Which file? recovery.jsonlz4 is the current session, so copy it promptly if you only just closed what you want. If it no longer has your groups, try previous.jsonlz4 or an upgrade.jsonlz4-* file.', 'muted compact'),
    make('p', 'Can’t see the folder? On Linux the profile folder is hidden. Press Ctrl+H in the file picker to show hidden folders.', 'muted compact'),
  );
  return box;
}

/** Screen A: what this tool cannot do. Figures come from the parser's real limits. */
export function limitations(make: Make): HTMLElement {
  const box = make('div', undefined, 'how-to');
  box.dataset.testid = 'limitations';
  box.append(
    make('h3', 'Limits'),
    list(make, 'ul', [
      `Unencrypted Firefox session backups up to ${maxInputMiB} MiB can be read.`,
      'Only http and https tabs can be recovered. Other tabs are listed as unavailable.',
      'One group is recovered at a time, into a new window.',
    ]),
  );
  return box;
}

function detailsLine(make: Make, details: BackupDetails | undefined): HTMLElement | undefined {
  if (!details) return undefined;
  const parts: string[] = [];
  if (details.lastUpdate !== undefined && Number.isFinite(details.lastUpdate)) {
    const date = new Date(details.lastUpdate);
    if (!Number.isNaN(date.getTime())) parts.push(`Last updated ${date.toLocaleString()}`);
  }
  if (details.windowCount !== undefined) parts.push(`${details.windowCount} window${details.windowCount === 1 ? '' : 's'}`);
  if (details.tabCount !== undefined) parts.push(`${details.tabCount} tab${details.tabCount === 1 ? '' : 's'}`);
  if (!parts.length) return undefined;
  const line = make('p', `About this backup: ${parts.join(' · ')}.`, 'muted');
  line.dataset.testid = 'backup-details';
  return line;
}

function findAnotherBackup(make: Make): HTMLElement[] {
  return [
    make('h4', 'Look for a different backup'),
    make('p', 'In Firefox open about:support, choose Open Folder next to Profile Folder, then open sessionstore-backups. On Linux this folder is hidden: press Ctrl+H in the file picker. Copy a file first, then choose the copy. Useful files:'),
    list(make, 'ul', backupFiles),
  ];
}

/**
 * Explains a result that offered nothing to recover. `ok` with no groups is
 * not an error and must not read like one; real failures say what failed.
 */
export function noGroupsOutcome(make: Make, result: Pick<ParseResult, 'status'>, fileName: string | undefined, details?: BackupDetails): HTMLElement {
  const box = make('section', undefined, 'empty-state');
  box.dataset.testid = 'empty-state';
  box.dataset.status = result.status;
  const name = fileName ? `“${fileName}”` : 'This file';
  const failureHelp = (title: string, body: string): HTMLElement => {
    box.setAttribute('role', 'alert');
    box.append(make('h3', title), make('p', body));
    box.append(...findAnotherBackup(make));
    return box;
  };
  switch (result.status) {
    case 'ok': {
      box.setAttribute('role', 'status');
      box.append(
        make('h3', 'No tab groups found in this backup'),
        make('p', `${name} was read successfully, but it contains no tab groups that Group Rescue can recover.`),
      );
      const line = detailsLine(make, details);
      if (line) box.append(line);
      box.append(
        make('h4', 'Try Firefox first'),
        list(make, 'ul', [
          'Open History, then Recently closed tabs or Recently closed windows.',
          'Or press Ctrl+Shift+T (Cmd+Shift+T on macOS) to reopen the last closed tab or window.',
        ]),
        ...findAnotherBackup(make),
      );
      return box;
    }
    case 'partial':
      return failureHelp('No tab groups could be recovered',
        `${name} was read, but some records had problems and no usable groups were found. The import warnings above say which records.`);
    case 'unsupported':
      return failureHelp('This is not a supported Firefox session backup',
        `${name} was read, but Group Rescue does not support its format. Encrypted backups and unknown session versions are not supported. See the details above.`);
    case 'invalid':
      return failureHelp('This backup could not be read',
        `${name} looks damaged, incomplete or is not a Firefox session backup. See the details above. Check that you chose a copy of a file from sessionstore-backups.`);
    case 'limit-exceeded':
      return failureHelp('This backup is too large or too complex',
        `${name} goes beyond the limits Group Rescue applies (${maxInputMiB} MiB of file data, plus caps on tabs and groups). Nothing was imported. Try a different backup file.`);
    case 'cancelled':
      box.setAttribute('role', 'status');
      box.append(make('h3', 'Reading was cancelled'), make('p', 'Nothing was imported. Choose the file again to retry.'));
      return box;
  }
}
