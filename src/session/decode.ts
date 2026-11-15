import { ParseFailure, limit } from './failure.js';

export const MOZ_LZ4_MAGIC = new Uint8Array([0x6d, 0x6f, 0x7a, 0x4c, 0x7a, 0x34, 0x30, 0]);
const ENCRYPTED_MAGIC = new Uint8Array([0x6d, 0x6f, 0x7a, 0x45, 0x6e, 0x63, 0x30, 0]);
export const hasMagic = (bytes: Uint8Array, magic: Uint8Array): boolean =>
  bytes.length >= magic.length && magic.every((byte, index) => bytes[index] === byte);

export function isEncrypted(bytes: Uint8Array): boolean { return hasMagic(bytes, ENCRYPTED_MAGIC); }

/** Mozilla's 8-byte signature + LE uint32 length + raw LZ4 block, never a frame.
 * Unlike Firefox's decoder we require exact equality with the advertised size.
 */
export function decodeMozLz4(bytes: Uint8Array, maxExpandedBytes: number,
  checkpoint: () => void = () => {}): Uint8Array {
  if (!Number.isSafeInteger(maxExpandedBytes) || maxExpandedBytes <= 0) throw new TypeError('Expanded byte limit must be a positive safe integer.');
  const invalid = (): never => { throw new ParseFailure('invalid', 'invalid-moz-lz4', '$', 'The Mozilla LZ4 backup is malformed.'); };
  if (!hasMagic(bytes, MOZ_LZ4_MAGIC) || bytes.length < 12) invalid();
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true);
  if (size > maxExpandedBytes) limit('max-expanded-bytes');
  let output: Uint8Array;
  try { output = new Uint8Array(size); }
  catch { return limit('allocation-limit'); }
  let inputOffset = 12;
  let outputOffset = 0;
  let lastMatchStart = -1;
  const length = (initial: number): number => {
    let result = initial;
    if (initial === 15) {
      let next: number;
      do {
        if (inputOffset >= bytes.length) invalid();
        next = bytes[inputOffset++]!;
        result += next;
        if ((inputOffset & 0x3fff) === 0) checkpoint();
      } while (next === 255);
    }
    return result;
  };
  while (inputOffset < bytes.length) {
    checkpoint();
    const token = bytes[inputOffset++]!;
    const literalLength = length(token >>> 4);
    if (literalLength > bytes.length - inputOffset || literalLength > size - outputOffset) invalid();
    output.set(bytes.subarray(inputOffset, inputOffset + literalLength), outputOffset);
    inputOffset += literalLength;
    outputOffset += literalLength;
    if (inputOffset === bytes.length) {
      // Raw LZ4's last match starts at least 12 bytes before the output end,
      // and its final sequence has at least 5 literals if a match occurred.
      // Final-token low bits are ignored by Mozilla/liblz4.
      if (lastMatchStart >= 0 && (literalLength < 5 || size - lastMatchStart < 12)) invalid();
      break;
    }
    if (bytes.length - inputOffset < 2) invalid();
    const offset = bytes[inputOffset]! | (bytes[inputOffset + 1]! << 8);
    inputOffset += 2;
    if (offset === 0 || offset > outputOffset) invalid();
    const matchLength = length(token & 15) + 4;
    if (matchLength > size - outputOffset) invalid();
    lastMatchStart = outputOffset;
    // Forward copy is deliberate: overlapping matches repeat their own output.
    for (let i = 0; i < matchLength; i++) {
      output[outputOffset] = output[outputOffset - offset]!;
      outputOffset++;
      if ((i & 0x3fff) === 0) checkpoint();
    }
    // Raw LZ4 requires a final literal sequence rather than ending in a match.
    if (inputOffset === bytes.length) invalid();
  }
  if (outputOffset !== size) invalid();
  return output;
}
