"""Capture synthetic saved-group state using a new, disposable Firefox profile.

Only the allowlisted JSON projection and its Firefox recompression leave the
temporary profile. This script does not test the production extension.
"""
import argparse
import hashlib
import json
import pathlib
import platform
import socket
import subprocess
import tempfile
import time

HERE = pathlib.Path(__file__).resolve().parent
PREFERENCES = {
    "marionette.port": None,
    "browser.shell.checkDefaultBrowser": False,
    "browser.startup.page": 0,
    "browser.startup.homepage": "about:blank",
    "browser.startup.homepage_override.mstone": "ignore",
    "browser.sessionstore.restore_on_demand": True,
    "browser.sessionstore.encryption.enabled": False,
    "browser.tabs.groups.enabled": True,
    "datareporting.policy.dataSubmissionEnabled": False,
    "toolkit.telemetry.enabled": False,
    "app.update.auto": False,
}


class Marionette:
    def __init__(self, port):
        self.socket = socket.create_connection(("127.0.0.1", port), timeout=2)
        self.socket.settimeout(40)
        self.sequence = 0
        self.read()

    def read(self):
        prefix = b""
        while not prefix.endswith(b":"):
            byte = self.socket.recv(1)
            if not byte:
                raise EOFError("Marionette connection closed")
            prefix += byte
            if len(prefix) > 12:
                raise RuntimeError("Invalid Marionette frame")
        length = int(prefix[:-1])
        if length > 16 * 1024 * 1024:
            raise RuntimeError("Oversized Marionette frame")
        data = bytearray()
        while len(data) < length:
            chunk = self.socket.recv(length - len(data))
            if not chunk:
                raise EOFError("Truncated Marionette frame")
            data.extend(chunk)
        return json.loads(data)

    def call(self, name, params):
        self.sequence += 1
        raw = json.dumps([0, self.sequence, name, params]).encode()
        self.socket.sendall(str(len(raw)).encode() + b":" + raw)
        result = self.read()
        if result[1] != self.sequence or result[2]:
            raise RuntimeError(result)
        return result[3]


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=pathlib.Path)
    parser.add_argument("--firefox", default="firefox")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if any((output / name).exists() for name in ["saved-group.json", "saved-group.jsonlz4", "provenance.json"]):
        parser.error("Use an empty output directory; existing fixtures are never overwritten")
    with socket.socket() as reservation:
        reservation.bind(("127.0.0.1", 0))
        port = reservation.getsockname()[1]
    preferences = {**PREFERENCES, "marionette.port": port}
    with tempfile.TemporaryDirectory(prefix="group-rescue-m1-") as directory:
        profile = pathlib.Path(directory) / "profile"
        profile.mkdir()
        (profile / "user.js").write_text("".join(
            f"user_pref({json.dumps(key)}, {json.dumps(value)});\n"
            for key, value in preferences.items()
        ))
        log = pathlib.Path(directory) / "firefox.log"
        with log.open("w+") as log_file:
            command = [args.firefox, "--headless", "--no-remote", "--profile", str(profile),
                       "--marionette", "--remote-allow-system-access", "about:blank"]
            process = subprocess.Popen(command, stdout=log_file, stderr=subprocess.STDOUT)
            connection = None
            try:
                deadline = time.monotonic() + 30
                while time.monotonic() < deadline:
                    if process.poll() is not None:
                        raise RuntimeError("Firefox exited: " + log.read_text()[-4000:])
                    try:
                        connection = Marionette(port)
                        break
                    except (ConnectionRefusedError, TimeoutError):
                        time.sleep(0.1)
                if connection is None:
                    raise TimeoutError("Firefox did not start: " + log.read_text()[-4000:])
                connection.call("WebDriver:NewSession", {"capabilities": {}})
                connection.call("Marionette:SetContext", {"value": "chrome"})
                observed = connection.call("WebDriver:ExecuteScript", {
                    "script": 'return PathUtils.profileDir;', "args": [],
                    "newSandbox": True, "sandbox": "default",
                })["value"]
                if pathlib.Path(observed).resolve() != profile.resolve():
                    raise RuntimeError("Refusing to operate on an unexpected profile")
                result = connection.call("WebDriver:ExecuteAsyncScript", {
                    "script": (HERE / "capture-saved-group.js").read_text(),
                    "args": [json.loads((HERE / "m1-scenario.json").read_text()), str(output)],
                    "newSandbox": True, "sandbox": "default",
                })["value"]
                if "error" in result:
                    raise RuntimeError(result)
                value = result["value"]
                raw = bytes(value.pop("rawCapture"))
                provenance = {
                    "schemaVersion": 1,
                    "origin": "firefox-generated-sanitized",
                    "scenario": "M1 saved native group; five occurrences, selected subset 0/2/3",
                    "browser": value["browser"],
                    "hostPlatform": platform.platform(),
                    "preferences": {key: val for key, val in preferences.items() if key != "marionette.port"},
                    "command": "python3 tests/fixtures/capture-saved-group.py --output /tmp/group-rescue-m1-capture",
                    "generatorSha256": {name: sha256((HERE / name).read_bytes()) for name in
                        ["capture-saved-group.py", "capture-saved-group.js", "m1-scenario.json"]},
                    "rawCaptureSha256": sha256(raw),
                    "rawCapturePersisted": False,
                    "sanitization": "Allowlist version, saved group metadata and history url/title/index; normalize group IDs; omit windows, cookies, storage, forms, principals, timestamps, paths and images. Recompress with Firefox IOUtils.writeJSON(compress:true).",
                    "nativeHistoryVerified": value["nativeHistoryVerified"],
                    "firefoxRoundtripVerified": value["firefoxRoundtripVerified"],
                    "files": {name: {"sha256": sha256((output / name).read_bytes()), "bytes": (output / name).stat().st_size} for name in
                        ["saved-group.json", "saved-group.jsonlz4"]},
                    "evidenceBoundary": "Native fixture capture only; no production importer, restoration, isolation or network-loading test.",
                }
                (output / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")
                print(json.dumps({"browser": value["browser"], "files": provenance["files"]}, indent=2))
            finally:
                if connection:
                    connection.socket.close()
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=10)


if __name__ == "__main__":
    main()
