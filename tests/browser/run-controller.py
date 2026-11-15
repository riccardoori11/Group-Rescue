"""Run the actual compiled restorer in a temporary test extension/profile.

Default exit status fails when native isolation fails. --characterize-race
explicitly checks the known counterexample without declaring isolation passed.
This does not exercise the production packaged importer/selection UI.
"""
import argparse
import hashlib
import importlib.util
import json
import pathlib
import shutil
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('capture', HERE.parent / 'fixtures/capture-saved-group.py')
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=pathlib.Path, default=HERE.parents[1] / 'dist')
    parser.add_argument('--output', required=True, type=pathlib.Path)
    parser.add_argument('--firefox', default='firefox')
    parser.add_argument('--characterize-race', action='store_true')
    args = parser.parse_args()
    if not (args.dist / 'restore/index.js').exists():
        parser.error('Build the production restorer first, or supply --dist')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if (output / 'results.json').exists():
        parser.error('Existing evidence is never overwritten; use a new output directory')
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append({'path': self.path, 'at': int(time.time() * 1000)})
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.end_headers()
            self.wfile.write(b'<!doctype html><title>Synthetic controller smoke</title>Smoke')

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()
    try:
        with tempfile.TemporaryDirectory(prefix='group-rescue-browser-') as directory:
            root = pathlib.Path(directory)
            profile, extension = root / 'profile', root / 'extension'
            profile.mkdir()
            extension.mkdir()
            with socket.socket() as reservation:
                reservation.bind(('127.0.0.1', 0))
                port = reservation.getsockname()[1]
            preferences = {**capture.PREFERENCES, 'marionette.port': port}
            (profile / 'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in preferences.items()))
            shutil.copytree(args.dist / 'restore', extension / 'restore')
            shutil.copytree(args.dist / 'types', extension / 'types')
            manifest = {'manifest_version': 2, 'name': 'Group Rescue controller smoke', 'version': '0.0.1',
                        'permissions': ['tabGroups'], 'browser_specific_settings': {'gecko': {'id': 'controller-smoke@example.invalid'}},
                        'background': {'page': 'background.html'}}
            (extension / 'manifest.json').write_text(json.dumps(manifest))
            (extension / 'background.html').write_text('<!doctype html><script type="module" src="smoke.mjs"></script>')
            (extension / 'result.html').write_text('<!doctype html><title>Synthetic test result</title>')
            (extension / 'smoke.mjs').write_text((HERE / 'controller-smoke.mjs').read_text().replace('__PORT__', str(server.server_port)))
            process = None
            connection = None
            with (output / 'firefox.log').open('w') as log:
                try:
                    process = subprocess.Popen([args.firefox, '--headless', '--no-remote', '--profile', str(profile),
                                                '--marionette', '--remote-allow-system-access', 'about:blank'], stdout=log, stderr=subprocess.STDOUT)
                    deadline = time.monotonic() + 30
                    while time.monotonic() < deadline:
                        if process.poll() is not None:
                            raise RuntimeError('Disposable Firefox exited early; inspect firefox.log')
                        try:
                            connection = capture.Marionette(port)
                            break
                        except (ConnectionRefusedError, TimeoutError):
                            time.sleep(.1)
                    if connection is None:
                        raise TimeoutError('Disposable Firefox startup timed out')
                    capabilities = connection.call('WebDriver:NewSession', {'capabilities': {}})
                    connection.call('Marionette:SetContext', {'value': 'chrome'})

                    def execute(script, arguments=None):
                        return connection.call('WebDriver:ExecuteScript', {'script': script, 'args': arguments or [],
                                                                          'newSandbox': True, 'sandbox': 'default'})['value']
                    if pathlib.Path(execute('return PathUtils.profileDir;')).resolve() != profile.resolve():
                        raise RuntimeError('Refusing unexpected browser profile')
                    installed = connection.call('WebDriver:ExecuteAsyncScript', {
                        'script': '''const done=arguments[arguments.length-1];(async()=>{const {AddonManager}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");const file=Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);file.initWithPath(arguments[0]);const addon=await AddonManager.installTemporaryAddon(file);return {id:addon.id};})().then(done,e=>done({error:String(e)}));''',
                        'args': [str(extension)], 'newSandbox': True, 'sandbox': 'default'})['value']
                    if installed.get('error'):
                        raise RuntimeError(installed)
                    result = None
                    deadline = time.monotonic() + 45
                    while time.monotonic() < deadline:
                        result = execute('''for(const w of Services.wm.getEnumerator("navigator:browser")){for(const t of w.gBrowser.tabs){const u=t.linkedBrowser.currentURI.spec;if(u.includes("/result.html#"))return JSON.parse(decodeURIComponent(u.split("#")[1]));}}return null;''')
                        if result is not None:
                            break
                        time.sleep(.1)
                    if result is None or result.get('error'):
                        raise RuntimeError(result or 'Controller smoke timed out')
                    cases = {case['name']: case for case in result['cases']}
                    success, retry, loss, race = [cases[name] for name in ['success', 'failed-middle-retry', 'anchor-loss', 'query-mutation-race']]
                    ids = [row['browserTabId'] for row in success['result']['outcomes']]
                    group_tabs = [tab for tab in success['tabs'] if tab['groupId'] == success['result']['group']['id']]
                    success_requests = [r for r in requests if r['path'].startswith('/success/')]
                    checks = {
                        'complete': success['result']['status'] == 'complete',
                        'selectedOrderAndDistinctIds': [tab['id'] for tab in group_tabs] == ids and len(set(ids)) == 3,
                        'discardedBeforeActivation': all(tab['discarded'] and not tab['active'] for tab in group_tabs),
                        'metadata': all(success['group'][key] == value for key, value in {'title': 'Controller smoke', 'color': 'purple', 'collapsed': True}.items()),
                        'sentinels': success['sentinelBefore'] == success['sentinelAfter'],
                        'retryComplete': retry['second']['status'] == 'complete' and retry['creates'] == 4,
                        'retryOrder': [tab['id'] for tab in retry['after'] if tab['groupId'] == retry['second']['group']['id']] == [row['browserTabId'] for row in retry['second']['outcomes']],
                        'anchorLossStops': loss['result']['status'] == 'conflicted' and loss['result']['anchor']['ownership'] == 'lost' and len(loss['tabs']) == 1,
                        'noSuccessRequestBeforeActivation': not any(r['at'] < success['activationAt'] for r in success_requests),
                        'onlyActivatedSuccessOccurrenceLoads': len(success_requests) == 1 and success_requests[0]['path'] == '/success/0',
                    }
                    race_reproduced = any(tab['id'] == race['moved'] for tab in race['sentinelDuring']) and race['movedTab']['windowId'] != race['sentinelId']
                    checks['isolation'] = not race_reproduced
                    caps = capabilities['capabilities']
                    report = {'schemaVersion': 1, 'evidenceBoundary': 'Actual compiled controller in a test extension, not the production importer/worker/UI package.',
                              'browser': {'version': caps['browserVersion'], 'buildId': caps['moz:buildID'], 'platform': caps['platformName'], 'headless': caps['moz:headless']},
                              'manifest': manifest, 'preferences': {key: value for key, value in preferences.items() if key != 'marionette.port'},
                              'result': result, 'networkRequests': requests, 'checks': checks, 'raceReproduced': race_reproduced,
                              'acceptancePassed': all(checks.values()),
                              'blockingFindings': ['Ownership query/mutation race reclaims externally moved tab'] if race_reproduced else [],
                              'sourceHashes': {str(path.relative_to(extension)): hashlib.sha256(path.read_bytes()).hexdigest() for path in extension.rglob('*.js')},
                              'harnessHashes': {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in [HERE / 'run-controller.py', HERE / 'controller-smoke.mjs']}}
                    (output / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
                    print(json.dumps({key: report[key] for key in ['browser', 'checks', 'raceReproduced', 'acceptancePassed', 'blockingFindings']}, indent=2))
                    if args.characterize_race:
                        return 0 if race_reproduced and all(value for key, value in checks.items() if key != 'isolation') else 1
                    return 0 if report['acceptancePassed'] else 1
                finally:
                    if connection:
                        connection.socket.close()
                    if process is not None and process.poll() is None:
                        process.terminate()
                        try:
                            process.wait(timeout=10)
                        except subprocess.TimeoutExpired:
                            process.kill()
                            process.wait(timeout=10)
    finally:
        server.shutdown()
        server.server_close()
        server_thread.join(timeout=5)


if __name__ == '__main__':
    raise SystemExit(main())
