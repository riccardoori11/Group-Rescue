import type { ParseLimits, ParseResult } from '../types/recovery.js';
import { decodeMozLz4, hasMagic, isEncrypted, MOZ_LZ4_MAGIC } from './decode.js';
import { failureResult, limit, ParseFailure, validateLimits } from './failure.js';
import { extractSession } from './extract.js';
import { scanJson } from './scan.js';

export const ADAPTER_VERSION = 'firefox-sessionrestore-v1-collections/4';

/** Test/worker core. Production callers must use WorkerRecoveryParser: this
 * synchronous function cannot interrupt JSON.parse or a stalled event loop.
 */
export function parseSession(bytes: Uint8Array, limits: ParseLimits, signal?: AbortSignal): ParseResult {
  validateLimits(limits);
  const started = performance.now();
  const checkpoint = (): void => {
    if (signal?.aborted) throw new ParseFailure('cancelled', 'cancelled', '$', 'Backup processing was cancelled.');
    if (performance.now() - started >= limits.maxDurationMs) limit('max-duration');
  };
  let encoding: 'json' | 'moz-lz4' | undefined;
  try {
    checkpoint();
    if (bytes.byteLength > limits.maxInputBytes) limit('max-input-bytes');
    if (isEncrypted(bytes)) throw new ParseFailure('unsupported', 'encrypted-backup', '$', 'Encrypted Mozilla backups are not supported.');
    let decoded = bytes;
    if (hasMagic(bytes, MOZ_LZ4_MAGIC)) {
      encoding = 'moz-lz4';
      decoded = decodeMozLz4(bytes, limits.maxExpandedBytes, checkpoint);
    } else {
      // Recognizable damaged Mozilla headers are invalid, never encryption.
      if (bytes.length > 0 && bytes.length < MOZ_LZ4_MAGIC.length && bytes.every((value, i) => value === MOZ_LZ4_MAGIC[i])) {
        throw new ParseFailure('invalid', 'truncated-moz-lz4-header', '$', 'The Mozilla LZ4 signature is truncated.');
      }
      if (bytes[0] === 0x6d && bytes[1] === 0x6f && bytes[2] === 0x7a) throw new ParseFailure('invalid', 'invalid-mozilla-header', '$', 'The Mozilla backup signature is invalid.');
      encoding = 'json';
      if (bytes.byteLength > limits.maxExpandedBytes) limit('max-expanded-bytes');
    }
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(decoded); }
    catch (error) {
      if (error instanceof RangeError) limit('allocation-limit');
      throw new ParseFailure('invalid', 'invalid-utf8', '$', 'The backup is not valid UTF-8.');
    }
    checkpoint();
    // Unknown binary encodings are not guessed through an alternate decoder.
    const first = text.trimStart()[0];
    if (first !== '{' && first !== '[' && text.length > 0 && /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)) {
      throw new ParseFailure('unsupported', 'unsupported-encoding', '$', 'The backup encoding is not supported.');
    }
    scanJson(text, limits, checkpoint);
    checkpoint();
    const root: unknown = JSON.parse(text);
    checkpoint();
    const result = extractSession(root, checkpoint, limits);
    checkpoint();
    return { ...result, encoding, adapterVersion: ADAPTER_VERSION };
  } catch (error) {
    if (error instanceof RangeError) return failureResult(new ParseFailure('limit-exceeded', 'allocation-limit', '$', 'The backup exceeds available allocation limits.'), encoding);
    return failureResult(error, encoding);
  }
}
