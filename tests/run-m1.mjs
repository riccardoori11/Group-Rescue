/** Direct-file runner preserves individual TAP results on the local Node host. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
let requireImplementations = false, reportPath;
for (let index = 2; index < process.argv.length; index++) {
  const arg = process.argv[index];
  if (arg === '--require-implementations') requireImplementations = true;
  else if (arg === '--report' && process.argv[index + 1]) reportPath = resolve(process.argv[++index]);
  else throw new Error('Usage: node tests/run-m1.mjs [--require-implementations] [--report path]');
}
const targets = {
  parser: process.env.GROUP_RESCUE_PARSER_MODULE ? resolve(process.env.GROUP_RESCUE_PARSER_MODULE) : resolve(root, 'dist/session/index.js'),
  restorer: process.env.GROUP_RESCUE_RESTORER_MODULE ? resolve(process.env.GROUP_RESCUE_RESTORER_MODULE) : resolve(root, 'dist/restore/index.js'),
};
const missing = Object.entries(targets).filter(([, path]) => !existsSync(path)).map(([name]) => name);
if (requireImplementations && missing.length) {
  process.stderr.write(`Missing production implementations: ${missing.join(', ')}. Build them or configure GROUP_RESCUE_PARSER_MODULE/GROUP_RESCUE_RESTORER_MODULE.\n`);
  process.exit(2);
}

function hashes(directory, suffix) {
  if (!existsSync(directory)) return {};
  const result = {};
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, item.name);
    if (item.isDirectory()) {
      for (const [name, hash] of Object.entries(hashes(path, suffix))) result[`${item.name}/${name}`] = hash;
    } else if (item.name.endsWith(suffix)) result[item.name] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return result;
}
function fingerprint(path, area) {
  if (!existsSync(path)) return { available: false };
  const worktree = resolve(dirname(path), '../..');
  const revision = spawnSync('git', ['-C', worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return { available: true, module: path, gitRevision: revision.status === 0 ? revision.stdout.trim() : null,
    compiledSha256: hashes(dirname(path), '.js'),
    sourceSha256: hashes(resolve(worktree, 'src', area), '.ts'),
    contractSha256: hashes(resolve(worktree, 'src/types'), '.ts'),
  };
}
const report = { schemaVersion: 1, recordedAt: new Date().toISOString(), node: process.version,
  evidenceBoundary: 'Fixture integrity, synchronous parser, Node worker transport and mocked public-API restoration; no packaged-extension recovery browser acceptance.',
  missingImplementations: missing,
  implementations: { parser: fingerprint(targets.parser, 'session'), restorer: fingerprint(targets.restorer, 'restore') },
  testSha256: hashes(resolve(root, 'tests'), '.mjs'),
  fixtureSha256: { ...hashes(resolve(root, 'fixtures'), '.json'), ...hashes(resolve(root, 'fixtures'), '.jsonlz4') },
  results: [],
};
let failed = false;
for (const name of ['m1-fixtures.test.mjs', 'm1-parser.test.mjs', 'm1-worker.test.mjs', 'm1-restore.test.mjs', 'm1-security.test.mjs', 'collections.test.mjs', 'firefox147.test.mjs']) {
  const result = spawnSync(process.execPath, [resolve(root, 'tests', name)], { encoding: 'utf8', cwd: root, timeout: 30_000 });
  process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? '');
  const counts = {};
  for (const label of ['tests', 'pass', 'fail', 'cancelled', 'skipped']) {
    const match = result.stdout?.match(new RegExp(`^# ${label} (\\d+)$`, 'm'));
    counts[label] = match ? Number(match[1]) : null;
  }
  if (result.status !== 0 || result.error || counts.tests === null || counts.fail > 0 || counts.cancelled > 0 || (requireImplementations && counts.skipped > 0)) failed = true;
  report.results.push({ file: relative(root, resolve(root, 'tests', name)), exitCode: result.status, ...counts,
    ...(result.error ? { runnerError: result.error.message } : {}) });
}
report.implementationsUnchanged = JSON.stringify(report.implementations) === JSON.stringify({
  parser: fingerprint(targets.parser, 'session'), restorer: fingerprint(targets.restorer, 'restore'),
});
if (!report.implementationsUnchanged) {
  failed = true;
  process.stderr.write('Implementation fingerprints changed during verification; rerun against stable builds.\n');
}
report.passed = !failed;
if (reportPath) { mkdirSync(dirname(reportPath), { recursive: true }); writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`); }
if (missing.length) process.stdout.write(`Implementation acceptance SKIPPED for: ${missing.join(', ')}. Fixture integrity passing does not close M1.\n`);
process.exitCode = failed ? 1 : 0;
