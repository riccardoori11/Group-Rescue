// Exercises the actual compiled Web Worker parser module with a Node transport.
// This does not establish browser Worker packaging, CSP or UI behavior.
import { parentPort, workerData } from 'node:worker_threads';
globalThis.postMessage = value => parentPort.postMessage(value);
globalThis.close = () => parentPort.close();
await import(workerData.url);
parentPort.on('message', data => globalThis.onmessage({ data }));
