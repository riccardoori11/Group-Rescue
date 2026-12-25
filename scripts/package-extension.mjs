import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const assets = [
  // Deliberately not named manifest.json: only the built dist/ directory is loadable.
  'src/manifest.source.json',
  'src/app/background.html',
  'src/ui/index.html',
  'src/ui/styles.css',
];
for (const source of assets) {
  const relative = source.slice(4).replace('manifest.source.json', 'manifest.json');
  const target = new URL(`dist/${relative}`, root);
  await mkdir(new URL('.', target), { recursive: true });
  await copyFile(new URL(source, root), target);
}
const manifest = JSON.parse(await readFile(new URL('dist/manifest.json', root), 'utf8'));
// Restoration needs only tabGroups. Never request tabs, host, storage, cookies or sessions.
if (JSON.stringify(manifest.permissions) !== JSON.stringify(['tabGroups'])) throw new Error('The extension must request exactly the tabGroups permission.');
process.stdout.write(`Extension directory: ${fileURLToPath(new URL('dist/', root))}\n`);
