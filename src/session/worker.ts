import type { ParseResult } from '../types/recovery.js';
import { failureResult } from './failure.js';
import { parseSession } from './parse.js';
import type { ParseWorkerRequest } from './protocol.js';

// Keep the DOM and worker lib declarations from conflicting in the shared build.
const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ParseWorkerRequest>) => void) | null;
  postMessage(result: ParseResult): void;
  close(): void;
};

scope.onmessage = event => {
  let result: ParseResult;
  try { result = parseSession(event.data.bytes, event.data.limits); }
  catch (error) { result = failureResult(error); }
  scope.postMessage(result);
  scope.close();
};
