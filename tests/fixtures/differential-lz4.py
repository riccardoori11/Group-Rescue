"""Deterministic liblz4 differential checks. Synthetic data, no Firefox capture.

Adapted from the session parser's independent verification handoff. Seeds and
reference checks are retained here so no /tmp artifact is required.
"""
import ctypes
import ctypes.util
import json
import pathlib
import random
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[2]
name = ctypes.util.find_library('lz4')
if not name:
    raise SystemExit('System liblz4 is required for this optional differential test')
lib = ctypes.CDLL(name)
lib.LZ4_compressBound.argtypes = [ctypes.c_int]
lib.LZ4_compress_default.argtypes = [ctypes.c_char_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
lib.LZ4_decompress_safe.argtypes = [ctypes.c_char_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
rng = random.Random(1)
valid = []
for index in range(120):
    data = bytes(rng.randrange(4 if index % 2 else 256) for _ in range(rng.randrange(1, 15000)))
    output = ctypes.create_string_buffer(lib.LZ4_compressBound(len(data)))
    length = lib.LZ4_compress_default(data, output, len(data), len(output))
    if length <= 0:
        raise AssertionError('Reference compression failed')
    valid.append({'data': data.hex(), 'block': output.raw[:length].hex(), 'size': len(data), 'ok': True})
rng = random.Random(4)
corrupt = []
for index in range(4000):
    if index < 3000:
        ref = rng.choice(valid)
        block = bytearray.fromhex(ref['block'])
        size = ref['size']
        if index % 3 == 0 and block:
            block[rng.randrange(len(block))] ^= rng.randrange(1, 256)
        elif index % 3 == 1:
            block = block[:rng.randrange(len(block) + 1)]
        else:
            block.extend(rng.randbytes(rng.randrange(1, 5)))
    else:
        block = bytearray(rng.randbytes(rng.randrange(1, 70)))
        size = rng.randrange(0, 100)
    output = ctypes.create_string_buffer(max(size, 1))
    length = lib.LZ4_decompress_safe(bytes(block), output, len(block), size)
    corrupt.append({'block': block.hex(), 'size': size, 'ok': length == size,
                    'data': output.raw[:length].hex() if length == size else ''})
result = subprocess.run(['node', str(ROOT / 'tests/fixtures/decode-reference.mjs')],
                        input=json.dumps(valid + corrupt), text=True, capture_output=True, check=True)
print(json.dumps({'reference': name, 'validSeed': 1, 'mutationSeed': 4,
                  'validCases': len(valid), 'mutationCases': len(corrupt),
                  'comparison': json.loads(result.stdout)}, indent=2))
