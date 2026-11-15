import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { corpus, limits } from './helpers/m1-corpus.mjs';
import { verifyCorpusResult } from './helpers/m1-oracles.mjs';

const configured = process.env.GROUP_RESCUE_PARSER_MODULE;
const moduleUrl = configured ? pathToFileURL(resolve(configured)) : new URL('../dist/session/index.js', import.meta.url);
const available = configured || existsSync(moduleUrl);
const parserModule = available ? await import(moduleUrl.href) : null;
const skip = parserModule ? false : 'Production parser absent. Build it or set GROUP_RESCUE_PARSER_MODULE; fixture integrity tests run separately.';

test('M1 parser: independent fixture corpus', { skip, timeout: 5_000 }, async t => {
  assert.equal(typeof parserModule.parseSession, 'function');
  for (const scenario of corpus()) {
    await t.test(scenario.name, () => {
      const input = scenario.bytes.slice();
      const before = input.slice();
      const result = parserModule.parseSession(input, { ...limits, ...scenario.limits });
      verifyCorpusResult(result, scenario);
      assert.deepEqual(input, before, 'parsing does not mutate caller bytes');
    });
  }
});

test('M1 parser: cancellation remains distinct from invalid input', { skip, timeout: 5_000 }, () => {
  const controller = new AbortController(); controller.abort();
  const result = parserModule.parseSession(corpus()[0].bytes, limits, controller.signal);
  assert.equal(result.status, 'cancelled');
  assert.deepEqual(result.groups, []);
});

test('M1 parser: invalid numerical budgets reject as programmer errors', { skip, timeout: 5_000 }, () => {
  for (const value of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parserModule.parseSession(corpus()[0].bytes, { ...limits, maxTabs: value }));
  }
});
