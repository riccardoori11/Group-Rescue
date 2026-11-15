"""Verify fixture/generator bytes using independent system liblz4, not our parser."""
import base64
import ctypes
import ctypes.util
import json
import pathlib
import struct
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[2]
name = ctypes.util.find_library("lz4")
if not name:
    raise SystemExit("System liblz4 is required for this independent check")
library = ctypes.CDLL(name)
decode = library.LZ4_decompress_safe
decode.argtypes = [ctypes.c_char_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
decode.restype = ctypes.c_int
vectors = json.loads(subprocess.check_output(["node", str(ROOT / "tests/fixtures/reference-vectors.mjs")]))
results = []
for vector in vectors:
    compressed = base64.b64decode(vector["compressed"])
    if compressed[:8] != b"mozLz40\0":
        raise AssertionError("Invalid magic: " + vector["name"])
    length = struct.unpack("<I", compressed[8:12])[0]
    if length > 4 * 1024 * 1024:
        raise AssertionError("Reference check refuses excessive output allocation")
    output = ctypes.create_string_buffer(max(length, 1))
    actual = decode(compressed[12:], output, len(compressed) - 12, length)
    if actual != length:
        raise AssertionError(f"{vector['name']}: decoded {actual}, expected {length}")
    expanded = output.raw[:actual]
    if "json" in vector:
        if json.loads(expanded) != vector["json"]:
            raise AssertionError("JSON mismatch: " + vector["name"])
    elif expanded != base64.b64decode(vector["raw"]):
        raise AssertionError("Byte mismatch: " + vector["name"])
    results.append({"name": vector["name"], "compressedBytes": len(compressed), "expandedBytes": actual, "passed": True})
print(json.dumps({"decoder": "system liblz4 LZ4_decompress_safe", "library": name, "results": results}, indent=2))
