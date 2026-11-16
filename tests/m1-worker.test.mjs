import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import test from 'node:test';
import { fixtureRoot, limits } from './helpers/m1-corpus.mjs';
import { verifySavedParse } from './helpers/m1-oracles.mjs';
import { deferred } from './helpers/firefox-fake.mjs';

const configured = process.env.GROUP_RESCUE_PARSER_MODULE;
const moduleUrl = configured ? pathToFileURL(resolve(configured)) : new URL('../dist/session/index.js', import.meta.url);
const parserModule = configured || existsSync(moduleUrl) ? await import(moduleUrl.href) : null;
const skip = parserModule ? false : 'Production supervised worker absent. Set GROUP_RESCUE_PARSER_MODULE; synchronous corpus checks do not verify deadlines.';
const input = () => readFileSync(new URL('saved-group.jsonlz4', fixtureRoot));

function stalledFactory() {
  const entered = deferred();
  const state = { created: 0, terminated: 0, handler: undefined, request: undefined };
  const factory = () => {
    state.created++;
    return { onmessage: null, onerror: null, onmessageerror: null,
      terminate() { state.terminated++; },
      postMessage(request) { state.request = request; state.handler = this.onmessage; entered.resolve(); },
    };
  };
  return { factory, entered, state };
}

test('M1 worker: actual compiled worker decodes captured Firefox bytes without detaching caller Buffer', { skip, timeout: 5_000 }, async () => {
  let created = 0, terminated = 0;
  const parser = new parserModule.WorkerRecoveryParser({ workerFactory(url) {
    created++;
    const worker = new Worker(new URL('./helpers/node-worker-bridge.mjs', import.meta.url), { workerData: { url: url.href } });
    const adapter = { onmessage: null, onerror: null, onmessageerror: null,
      postMessage: (data, transfer) => worker.postMessage(data, transfer),
      terminate() { terminated++; void worker.terminate(); },
    };
    worker.on('message', data => adapter.onmessage?.({ data }));
    worker.on('error', () => adapter.onerror?.({ preventDefault() {} }));
    worker.on('messageerror', () => adapter.onmessageerror?.({}));
    return adapter;
  } });
  const bytes = input(), before = Buffer.from(bytes);
  const result = await parser.parse(bytes, limits);
  verifySavedParse(result);
  assert.deepEqual(bytes, before); assert.equal(bytes.length, before.length);
  assert.equal(created, 1); assert.equal(terminated, 1);
  const bounded = await parser.parse(bytes, { ...limits, maxJsonValues: 5 });
  assert.equal(bounded.status, 'limit-exceeded'); assert.deepEqual(bounded.groups, []);
  assert.equal(bounded.diagnostics.length, 1);
  assert.equal(created, 2); assert.equal(terminated, 2);
});

test('M1 worker: subarray transfers only an independent exact-sized copy', { skip, timeout: 5_000 }, async () => {
  const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
  const controller = new AbortController(), source = new Uint8Array(100).fill(99), view = source.subarray(17, 27);
  const result = parser.parse(view, limits, controller.signal); await fake.entered.promise;
  assert.equal(fake.state.request.bytes.byteLength, 10);
  assert.equal(fake.state.request.bytes.buffer.byteLength, 10);
  assert.notEqual(fake.state.request.bytes.buffer, source.buffer);
  assert.deepEqual([...fake.state.request.bytes], [...view]);
  controller.abort(); assert.equal((await result).status, 'cancelled'); assert.equal(source.length, 100);
});

test('M1 worker: pre-abort and oversized file are rejected before worker creation or file read', { skip, timeout: 5_000 }, async () => {
  const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
  const controller = new AbortController(); controller.abort();
  assert.equal((await parser.parse(input(), limits, controller.signal)).status, 'cancelled');
  let reads = 0;
  const oversized = { size: limits.maxInputBytes + 1, arrayBuffer() { reads++; throw new Error('Must not read'); } };
  assert.equal((await parser.parseFile(oversized, limits)).status, 'limit-exceeded');
  assert.equal(reads, 0); assert.equal(fake.state.created, 0);
});

test('M1 worker: supervisor deadline terminates stalled work and wins over late success', { skip, timeout: 5_000 }, async () => {
  const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
  const result = await parser.parse(input(), { ...limits, maxDurationMs: 30 });
  assert.equal(result.status, 'limit-exceeded'); assert.deepEqual(result.groups, []);
  assert.equal(fake.state.created, 1); assert.equal(fake.state.terminated, 1);
  fake.state.handler({ data: { status: 'ok', groups: [], diagnostics: [] } });
  assert.equal(result.status, 'limit-exceeded'); assert.equal(fake.state.terminated, 1);
});

test('M1 worker: explicit in-flight abort terminates once and remains cancelled', { skip, timeout: 5_000 }, async () => {
  const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
  const controller = new AbortController();
  const running = parser.parse(input(), limits, controller.signal); await fake.entered.promise; controller.abort();
  const result = await running;
  assert.equal(result.status, 'cancelled'); assert.deepEqual(result.groups, []); assert.equal(fake.state.terminated, 1);
  fake.state.handler({ data: { status: 'ok', groups: [], diagnostics: [] } });
  assert.equal(result.status, 'cancelled');
});

test('M1 worker: deadline includes pending file read and late read cannot start a worker', { skip, timeout: 5_000 }, async () => {
  const fake = stalledFactory(), read = deferred();
  const parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
  const result = await parser.parseFile({ size: 1, arrayBuffer: () => read.promise }, { ...limits, maxDurationMs: 30 });
  assert.equal(result.status, 'limit-exceeded'); assert.equal(fake.state.created, 0);
  read.resolve(new ArrayBuffer(1)); await new Promise(resolve => setImmediate(resolve));
  assert.equal(fake.state.created, 0);
});

for (const failure of ['constructor', 'post-message', 'error-event', 'message-error']) {
  test(`M1 worker: ${failure} has a safe classified result and releases worker`, { skip, timeout: 5_000 }, async () => {
    let terminated = 0;
    const parser = new parserModule.WorkerRecoveryParser({ workerFactory() {
      if (failure === 'constructor') throw new Error('SYNTHETIC_PRIVATE_MARKER');
      return { onmessage: null, onerror: null, onmessageerror: null,
        terminate() { terminated++; },
        postMessage() {
          if (failure === 'post-message') throw new Error('SYNTHETIC_PRIVATE_MARKER');
          if (failure === 'error-event') this.onerror({ message: 'SYNTHETIC_PRIVATE_MARKER', preventDefault() {} });
          if (failure === 'message-error') this.onmessageerror({});
        },
      };
    } });
    const result = await parser.parse(input(), limits);
    assert.equal(result.status, 'invalid'); assert.deepEqual(result.groups, []);
    assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_PRIVATE_MARKER/);
    assert.equal(terminated, failure === 'constructor' ? 0 : 1);
  });
}

test('M1 native FileReader supervision: abortable reads release handlers on every terminal path', { skip, timeout: 5_000 }, async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  const readers = [];
  class MockFileReader {
    static LOADING = 1;
    readyState = 0;
    result = null;
    onload = null;
    onerror = null;
    onabort = null;
    aborts = 0;
    readAsArrayBuffer(file) {
      this.readyState = MockFileReader.LOADING;
      this.file = file;
      if (file.throwRead) throw new Error('SYNTHETIC_PRIVATE_READER_ERROR');
    }
    abort() { this.aborts++; this.readyState = 2; this.onabort?.({}); }
    constructor() { readers.push(this); }
    complete(value = new ArrayBuffer(1)) { this.readyState = 2; this.result = value; this.onload?.({}); }
    fail() { this.readyState = 2; this.onerror?.({ message: 'SYNTHETIC_PRIVATE_READER_ERROR' }); }
  }
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, writable: true, value: MockFileReader });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const released = reader => {
    assert.equal(reader.onload, null); assert.equal(reader.onerror, null); assert.equal(reader.onabort, null);
  };
  const file = { size: 1, arrayBuffer() { throw new Error('Native reader must not use unabortable fallback'); } };
  try {
    await t.test('success feeds worker once, releases handlers and does not abort a completed read', async () => {
      const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
      const running = parser.parseFile(file, limits); await tick();
      const reader = readers.at(-1); reader.complete(); await fake.entered.promise;
      released(reader); assert.equal(reader.aborts, 0);
      fake.state.handler({ data: { status: 'ok', groups: [], diagnostics: [] } });
      assert.equal((await running).status, 'ok'); assert.equal(fake.state.terminated, 1);
    });
    await t.test('pre-abort and size rejection construct no reader or worker', async () => {
      const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
      const before = readers.length, controller = new AbortController(); controller.abort();
      assert.equal((await parser.parseFile(file, limits, controller.signal)).status, 'cancelled');
      assert.equal((await parser.parseFile({ ...file, size: limits.maxInputBytes + 1 }, limits)).status, 'limit-exceeded');
      assert.equal(readers.length, before); assert.equal(fake.state.created, 0);
    });
    for (const mode of ['external-abort', 'deadline']) {
      await t.test(`${mode} physically aborts loading reader; saved late callback cannot start worker`, async () => {
        const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
        const controller = new AbortController();
        const running = parser.parseFile(file, { ...limits, maxDurationMs: mode === 'deadline' ? 30 : limits.maxDurationMs }, controller.signal);
        await tick(); const reader = readers.at(-1), late = reader.onload;
        if (mode === 'external-abort') controller.abort();
        const result = await running;
        assert.equal(result.status, mode === 'deadline' ? 'limit-exceeded' : 'cancelled');
        assert.equal(reader.aborts, 1); released(reader); assert.equal(fake.state.created, 0);
        reader.result = new ArrayBuffer(1); late({}); await tick();
        assert.equal(fake.state.created, 0); assert.equal(reader.aborts, 1);
        controller.abort(); assert.equal(reader.aborts, 1);
      });
    }
    for (const mode of ['read-error', 'read-throw', 'invalid-result', 'native-abort']) {
      await t.test(`${mode} is safely classified and releases native handlers`, async () => {
        const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
        const running = parser.parseFile({ ...file, throwRead: mode === 'read-throw' }, limits);
        await tick(); const reader = readers.at(-1);
        if (mode === 'read-error') reader.fail();
        if (mode === 'invalid-result') reader.complete('wrong result type');
        if (mode === 'native-abort') reader.abort();
        const result = await running;
        assert.equal(result.status, 'invalid'); assert.deepEqual(result.groups, []);
        assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC_PRIVATE_READER_ERROR/);
        released(reader); assert.equal(fake.state.created, 0);
      });
    }
    await t.test('replacement read is independent of stale cancelled-reader callbacks', async () => {
      const fake = stalledFactory(), parser = new parserModule.WorkerRecoveryParser({ workerFactory: fake.factory });
      const controller = new AbortController();
      const old = parser.parseFile(file, limits, controller.signal); await tick();
      const oldReader = readers.at(-1), late = oldReader.onload;
      controller.abort(); assert.equal((await old).status, 'cancelled');
      const fresh = parser.parseFile(file, limits); await tick(); const freshReader = readers.at(-1);
      assert.notEqual(oldReader, freshReader);
      oldReader.result = new ArrayBuffer(1); late({}); await tick(); assert.equal(fake.state.created, 0);
      freshReader.complete(); await fake.entered.promise;
      fake.state.handler({ data: { status: 'ok', groups: [], diagnostics: [] } });
      assert.equal((await fresh).status, 'ok'); assert.equal(fake.state.created, 1);
      released(oldReader); released(freshReader);
    });
  } finally {
    if (original) Object.defineProperty(globalThis, 'FileReader', original);
    else delete globalThis.FileReader;
  }
});
