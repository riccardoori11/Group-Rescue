// Production entry point. Use WorkerRecoveryParser from the extension page.
export { WorkerRecoveryParser } from './parser.js';
export type { ParserWorker, WorkerParserOptions } from './parser.js';
// Direct core exports exist for deterministic tests, not UI-thread imports.
export { ADAPTER_VERSION, parseSession } from './parse.js';
export { decodeMozLz4 } from './decode.js';
