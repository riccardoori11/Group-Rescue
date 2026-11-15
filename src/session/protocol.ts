import type { ParseLimits } from '../types/recovery.js';

/** Only local bytes and policy cross into the packaged worker. Raw decoded
 * state stays there; its response contains normalized contract records only.
 */
export interface ParseWorkerRequest {
  readonly bytes: Uint8Array;
  readonly limits: ParseLimits;
}
