import type { ParseLimits, ParseResult, RecoveryParser } from '../types/recovery.js';
import { failureResult, ParseFailure, validateLimits } from './failure.js';
import type { ParseWorkerRequest } from './protocol.js';

export type ParserWorker = Pick<Worker, 'onmessage' | 'onerror' | 'onmessageerror' | 'postMessage' | 'terminate'>;
export interface WorkerParserOptions {
  /** Test seam; production default loads the local compiled worker.js. */
  readonly workerFactory?: (url: URL) => ParserWorker;
}

/** One isolated packaged module worker per invocation. No fallback to parsing
 * on the UI thread. Caller bytes are copied, never detached or persisted.
 */
export class WorkerRecoveryParser implements RecoveryParser {
  private readonly workerFactory: (url: URL) => ParserWorker;

  constructor(options: WorkerParserOptions = {}) {
    this.workerFactory = options.workerFactory ?? (url => new Worker(url, { type: 'module' }));
  }

  async parse(bytes: Uint8Array, limits: ParseLimits, signal?: AbortSignal): Promise<ParseResult> {
    return this.supervise(limits, signal, policy => {
      if (!(bytes instanceof Uint8Array)) throw new TypeError('Expected local backup bytes.');
      if (bytes.byteLength > policy.maxInputBytes) throw new ParseFailure('limit-exceeded', 'max-input-bytes', '$', 'The backup exceeds the configured input limit.');
      return bytes;
    });
  }

  /** Page integration convenience: checks size before reading. Reading is also
   * covered by the invocation deadline; Blob.arrayBuffer itself is not abortable.
   */
  async parseFile(file: Blob, limits: ParseLimits, signal?: AbortSignal): Promise<ParseResult> {
    return this.supervise(limits, signal, async policy => {
      if (!Number.isSafeInteger(file.size) || file.size < 0) throw new ParseFailure('invalid', 'invalid-file-size', '$', 'The backup size is invalid.');
      if (file.size > policy.maxInputBytes) throw new ParseFailure('limit-exceeded', 'max-input-bytes', '$', 'The backup exceeds the configured input limit.');
      try { return new Uint8Array(await file.arrayBuffer()); }
      catch { throw new ParseFailure('invalid', 'file-read-failed', '$', 'The local backup could not be read.'); }
    });
  }

  private supervise(limits: ParseLimits, signal: AbortSignal | undefined,
    read: (policy: ParseLimits) => Uint8Array | Promise<Uint8Array>): Promise<ParseResult> {
    const started = performance.now();
    validateLimits(limits); // programmer errors reject through the async API
    const policy: ParseLimits = { ...limits };
    return new Promise(resolve => {
      let settled = false;
      let worker: ParserWorker | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (result: ParseResult): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (worker !== undefined) {
          worker.onmessage = null;
          worker.onerror = null;
          worker.onmessageerror = null;
          worker.terminate();
        }
        resolve(result);
      };
      const fail = (status: 'cancelled' | 'limit-exceeded' | 'invalid', code: string, message: string): void =>
        finish(failureResult(new ParseFailure(status, code, '$', message)));
      const abort = (): void => fail('cancelled', 'cancelled', 'Backup processing was cancelled.');
      const expired = (): boolean => performance.now() - started >= policy.maxDurationMs;
      const deadline = (): void => {
        if (expired()) fail('limit-exceeded', 'max-duration', 'The backup processing deadline expired.');
        else timer = setTimeout(deadline, Math.min(0x7fffffff, Math.max(1, policy.maxDurationMs - (performance.now() - started))));
      };
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      deadline();
      if (settled) return;
      // Promise boundary captures local reading failures and lets cancellation
      // take effect before constructing a worker or copying any input.
      void Promise.resolve().then(() => settled ? undefined : read(policy)).then(bytes => {
        if (settled || bytes === undefined) return;
        if (expired()) { deadline(); return; }
        if (bytes.byteLength > policy.maxInputBytes) { fail('limit-exceeded', 'max-input-bytes', 'The backup exceeds the configured input limit.'); return; }
        worker = this.workerFactory(new URL('./worker.js', import.meta.url));
        worker.onmessage = (event: MessageEvent<ParseResult>): void => {
          if (expired()) deadline();
          else finish(event.data);
        };
        worker.onerror = (event): void => {
          event.preventDefault(); // do not expose raw worker errors/backup data
          if (expired()) deadline();
          else fail('invalid', 'worker-failure', 'The local parser worker failed.');
        };
        worker.onmessageerror = (): void => {
          if (expired()) deadline();
          else fail('invalid', 'worker-message-failure', 'The parser worker response could not be read.');
        };
        // Do not call a caller-overridden slice or inherit typed-array species.
        // A native exact-sized allocation also avoids transferring a pooled
        // Buffer's unrelated backing bytes in Node-based integration tests.
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        if (expired()) { deadline(); return; }
        const request: ParseWorkerRequest = { bytes: copy, limits: policy };
        worker.postMessage(request, [copy.buffer]);
      }).catch(error => {
        if (settled) return;
        if (expired()) deadline();
        else if (error instanceof RangeError) fail('limit-exceeded', 'allocation-limit', 'The input copy exceeds available allocation limits.');
        else finish(failureResult(error));
      });
    });
  }
}
