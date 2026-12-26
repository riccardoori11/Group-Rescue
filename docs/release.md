# Releasing Group Rescue

## Build

Node.js 22 or newer and npm, on any OS. TypeScript is the only build tool, pinned
in `package-lock.json`. Output is not minified or bundled.

```sh
npm ci
npm run build
```

`dist/` is the extension. `npm run package` also runs every check and writes the
upload file to `release/`. The ID `group-rescue@riccardoori11` must never change.
For each release, raise `version` in both `src/manifest.source.json` and `package.json`.

## Submit

1. Sign in at <https://addons.mozilla.org/developers/> and choose **Submit a New Add-on**.
2. Choose distribution **On this site**.
3. Upload `release/group-rescue-<version>.zip`. Fix anything the validator reports as an error.
4. Leave **Firefox for Android** unselected: it has never been tested there.
5. When asked about source code, answer yes and upload `release/group-rescue-<version>-source.zip`.
6. Paste the text below, add the images in `docs/images/`, and choose the MIT license.

To make the source file from a committed checkout:

```sh
git archive --format=zip -o release/group-rescue-0.1.0-source.zip HEAD src scripts docs tests fixtures experiments package.json package-lock.json tsconfig.json tsconfig.build.json README.md LICENSE
```

## Store text

**Summary**

> Recover lost tab groups from a Firefox session backup. Everything stays on your computer.

**Description**

> Lost a tab group? If it's still in one of Firefox's session backups, Group Rescue can rebuild it in a new window, with its name, color and tab order.
>
> 1. Copy a backup from your Firefox profile folder. The extension shows you where.
> 2. Choose the copy in Group Rescue and pick the group and tabs you want.
> 3. Restore. Tabs load only when you open them.
>
> Good to know:
> - It can only recover groups that are still in a backup. Try Ctrl+Shift+T first.
> - Only http and https tabs can be restored, and container tabs reopen without their container.
> - If only a group's closed tabs are left, its name and color may be missing.
> - Leave your tabs alone while it works. In rare cases, moving them mid-recovery can affect another window.
>
> Private by design: no account, no uploads, no tracking. It asks for one permission, tab groups.

**Privacy policy (if asked)**

> Group Rescue collects and transmits no data. Backup files you choose are read in memory on your computer and are never saved or sent.

**Notes to reviewer**

> The code is TypeScript compiled with tsc, neither bundled nor minified. Build with "npm ci" then "npm run build"; the result is dist/ (.d.ts files are left out of the upload). There are no runtime dependencies and no network access (connect-src 'none').
> To test: click the toolbar button, choose fixtures/m1/saved-group.jsonlz4 from the source package, select the group and restore it. Its tabs point to 127.0.0.1 and will not load.

## Before announcing

- Use it by hand in a normal Firefox window.
- Test on Windows, macOS, the current Firefox release and Firefox 140.
- Check on addons.mozilla.org that no similar add-on already uses the name.
