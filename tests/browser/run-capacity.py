"""Capacity/heartbeat evidence through the unchanged packaged File/UI/Worker path.

Only owns a fresh disposable profile. Never restores or activates imported URLs.
Use --generate-only to validate synthetic fixtures without starting Firefox.
"""
import argparse
import hashlib
import importlib.util
import json
import os
import pathlib
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location('capacity_capture_support', HERE.parent / 'fixtures/capture-saved-group.py')
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)
SCENARIO = (HERE / 'capacity-scenario.mjs').read_text()
URL = 'http://127.0.0.1:43120'


def hashes(directory):
    return {str(path.relative_to(directory)): hashlib.sha256(path.read_bytes()).hexdigest()
            for path in sorted(directory.rglob('*')) if path.is_file()}


def metrics(value):
    values, members, depth = 0, 0, 0
    stack = [(value, 0)]
    while stack:
        item, parent_depth = stack.pop()
        values += 1
        if isinstance(item, (dict, list)):
            depth = max(depth, parent_depth + 1)
            if isinstance(item, dict):
                members += len(item)
                children = item.values()
            else:
                children = item
            stack.extend((child, parent_depth + 1) for child in children)
    groups = value['savedGroups']
    tabs = [tab for group in groups if isinstance(group, dict) for tab in group['tabs']]
    return {'groups': len(groups), 'tabs': len(tabs),
            'historyEntries': sum(len(tab['state']['entries']) for tab in tabs),
            'jsonValues': values, 'jsonMembers': members, 'nestingDepth': depth}


def generate(output, limits):
    if (limits['maxGroups'], limits['maxTabs'], limits['maxHistoryEntries']) != (2000, 20000, 500000):
        raise ValueError('Default count budgets changed; update the explicit scenario expectations')
    groups = []
    for group_index in range(2000):
        tabs = []
        for tab_index in range(10):
            entries = [{'url': f'{URL}/g{group_index}/t{tab_index}/h{history_index}'} for history_index in range(25)]
            tabs.append({'state': {'entries': entries, 'index': 25}})
        groups.append({'id': f'capacity-{group_index}', 'name': f'Capacity group {group_index}',
                       'color': 'blue', 'collapsed': False, 'tabs': tabs})
    session = {'version': ['sessionrestore', 1], 'windows': [], 'savedGroups': groups}
    records = {}

    def write(name, source, expected, exceeded=None):
        data = json.dumps(source, separators=(',', ':'), ensure_ascii=True).encode()
        counts = metrics(source)
        if len(data) > limits['maxInputBytes'] or len(data) > limits['maxExpandedBytes']:
            raise ValueError('Count fixture unexpectedly exceeds a byte budget')
        for key, limit in [('jsonValues', 'maxJsonValues'), ('jsonMembers', 'maxJsonMembers'), ('nestingDepth', 'maxNestingDepth')]:
            if counts[key] > limits[limit]:
                raise ValueError(f'Count fixture unexpectedly exceeds {limit}')
        (output / name).write_bytes(data)
        records[name] = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data),
                         'counts': counts, 'expectedStatus': expected, 'exceededBudget': exceeded}

    write('at-default-counts.json', session, 'ok')
    groups.append({'id': 'overflow', 'name': 'Overflow group', 'tabs': []})
    write('over-groups.json', session, 'limit-exceeded', 'maxGroups')
    groups.pop()
    groups[0]['tabs'].append({'state': {'entries': [], 'index': 1}})
    write('over-tabs.json', session, 'limit-exceeded', 'maxTabs')
    groups[0]['tabs'].pop()
    groups[0]['tabs'][0]['state']['entries'].append({'url': URL + '/extra-history'})
    write('over-history.json', session, 'limit-exceeded', 'maxHistoryEntries')
    groups[0]['tabs'][0]['state']['entries'].pop()
    write('one-large-group.json', {'version': ['sessionrestore', 1], 'windows': [], 'savedGroups': [
        {'id': 'large', 'name': 'Capacity large group', 'tabs': [tab for group in groups for tab in group['tabs']]}]}, 'ok')
    write('many-diagnostics.json', {'version': ['sessionrestore', 1], 'windows': [],
        'savedGroups': [None] * 150 + [groups[0]]}, 'partial')
    megabyte = 'x' * (1024 * 1024)
    write('huge-display-strings.json', {'version': ['sessionrestore', 1], 'windows': [], 'savedGroups': [{
        'id': 'huge-display', 'name': megabyte + 'HIDDEN_GROUP_TAIL', 'color': megabyte,
        'tabs': [{'state': {'index': 1, 'entries': [{'url': URL + '/' + megabyte + '/HIDDEN_URL_TAIL',
            'title': megabyte + 'HIDDEN_TITLE_TAIL'}]}}]}]}, 'partial')
    data = b' ' * (limits['maxInputBytes'] + 1)
    (output / 'over-input-bytes.json').write_bytes(data)
    records['over-input-bytes.json'] = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data),
        'counts': None, 'expectedStatus': 'limit-exceeded', 'exceededBudget': 'maxInputBytes',
        'note': 'Whitespace payload intentionally exceeds File.size budget; must reject before content parsing.'}
    return records


def rss_tree(pid):
    """Linux sampled RSS sum, including shared pages per process (not unique memory)."""
    if not pathlib.Path('/proc').exists():
        return None
    parent, rss = {}, {}
    for entry in pathlib.Path('/proc').iterdir():
        if not entry.name.isdigit():
            continue
        try:
            stat = (entry / 'stat').read_text().rsplit(')', 1)[1].split()
            parent[int(entry.name)] = int(stat[1])
            rss[int(entry.name)] = int((entry / 'statm').read_text().split()[1]) * os.sysconf('SC_PAGE_SIZE')
        except (OSError, ValueError, IndexError):
            continue
    children = {pid}
    while True:
        expanded = children | {child for child, ppid in parent.items() if ppid in children}
        if expanded == children:
            break
        children = expanded
    return {'rssBytesSum': sum(rss.get(child, 0) for child in children), 'processes': len(children)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=pathlib.Path, default=ROOT / 'dist')
    parser.add_argument('--output', type=pathlib.Path, required=True)
    parser.add_argument('--firefox', default='firefox')
    parser.add_argument('--generate-only', action='store_true')
    parser.add_argument('--max-heartbeat-gap-ms', type=float, default=1000)
    args = parser.parse_args()
    dist, output = args.dist.resolve(), args.output.resolve()
    if output.exists() and any(output.iterdir()):
        parser.error('Use a new/empty output directory; evidence is never overwritten')
    output.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((dist / 'manifest.json').read_text())
    if manifest.get('permissions') != ['tabGroups']:
        parser.error('Production package must request exactly tabGroups')
    if 'restoreAllowed: true' not in (dist / 'app/main.js').read_text():
        parser.error('Expected the shipped production restoration gate')
    limits = json.loads(subprocess.check_output(['node', '--input-type=module', '-e',
        'const m=await import(process.argv[1]);process.stdout.write(JSON.stringify(m.DEFAULT_PARSE_LIMITS));',
        (dist / 'types/limits.js').as_uri()], text=True))
    packaged_before = hashes(dist)
    report = {'schemaVersion': 1, 'limits': limits, 'productionManifest': manifest,
              'harnessSha256': {path.name: hashlib.sha256(path.read_bytes()).hexdigest()
                                for path in [HERE / 'run-capacity.py', HERE / 'capacity-scenario.mjs', HERE.parent / 'fixtures/capture-saved-group.py']},
              'fixtureOrigin': 'Deterministic synthetic JSON, not a Firefox-captured backup.',
              'checks': {'productionPermissionsTabGroupsOnly': True, 'productionGateTrue': True},
              'observations': [], 'networkRequests': [],
              'evidenceBoundary': 'Import/preview capacity only; this harness never clicks restore. No recovery, activation, native isolation or secure-erasure claims. Timer gaps observe main-thread scheduling, not worker CPU. RSS is sampled process-tree sum including shared pages, not peak/unique/live-object memory.',
              'heartbeatThresholdMs': args.max_heartbeat_gap_ms}
    report['fixtures'] = generate(output, limits)
    (output / 'fixture-manifest.json').write_text(json.dumps({'origin': report['fixtureOrigin'], 'limits': limits, 'fixtures': report['fixtures']}, indent=2) + '\n')
    if args.generate_only:
        report.update({'passed': True, 'browserExecuted': False, 'packagedSha256': packaged_before})
        (output / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps({'passed': True, 'browserExecuted': False, 'output': str(output)}))
        return 0
    process, connection, server, server_thread, rss_thread = None, None, None, None, None
    stop_rss = threading.Event()
    samples = []
    temporary = tempfile.TemporaryDirectory(prefix='group-rescue-capacity-')
    try:
        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                report['networkRequests'].append({'path': self.path, 'at': time.time()})
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'Unexpected synthetic capacity request')

            def log_message(self, *unused):
                pass
        server = ThreadingHTTPServer(('127.0.0.1', 43120), Handler)
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        server_thread.start()
        profile = pathlib.Path(temporary.name) / 'profile'
        profile.mkdir()
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        preferences = {**capture.PREFERENCES, 'marionette.port': port}
        report['preferences'] = preferences
        (profile / 'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in preferences.items()))
        with (output / 'firefox.log').open('w') as log:
            process = subprocess.Popen([args.firefox, '--headless', '--no-remote', '--profile', str(profile),
                '--marionette', '--remote-allow-system-access', 'about:blank'], stdout=log, stderr=subprocess.STDOUT)
            def sample_rss():
                while not stop_rss.wait(.1):
                    sample = rss_tree(process.pid)
                    if sample:
                        samples.append({'atMonotonic': time.monotonic(), 'stage': report.get('stage'), **sample})
            rss_thread = threading.Thread(target=sample_rss, daemon=True)
            rss_thread.start()
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError('Disposable Firefox exited; inspect firefox.log')
                try:
                    connection = capture.Marionette(port)
                    break
                except (ConnectionRefusedError, TimeoutError):
                    time.sleep(.1)
            if connection is None:
                raise TimeoutError('Disposable Firefox startup')
            caps = connection.call('WebDriver:NewSession', {'capabilities': {}})['capabilities']
            report['browserExecuted'] = True
            report['browser'] = {key: caps[key] for key in ['browserVersion', 'moz:buildID', 'platformName', 'moz:headless']}
            connection.call('WebDriver:SetTimeouts', {'script': 30000})
            def context(value):
                connection.call('Marionette:SetContext', {'value': value})
            def execute(script, values=None, asynchronous=False):
                return connection.call('WebDriver:ExecuteAsyncScript' if asynchronous else 'WebDriver:ExecuteScript',
                    {'script': script, 'args': values or [], 'newSandbox': True, 'sandbox': 'default'})['value']
            def scenario(action, values=None):
                context('content')
                result = execute(SCENARIO, [action, values or {}], True)
                if result.get('error'):
                    report['failedScenario'] = result
                    raise RuntimeError(result['error'])
                return result['value']
            context('chrome')
            if pathlib.Path(execute('return PathUtils.profileDir;')).resolve() != profile.resolve():
                raise RuntimeError('Unexpected profile; refusing to continue')
            base = execute('''const done=arguments[arguments.length-1];(async()=>{const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');const f=Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);f.initWithPath(arguments[0]);const a=await AddonManager.installTemporaryAddon(f);return ExtensionParent.GlobalManager.getExtension(a.id).baseURI.spec;})().then(done,e=>done({error:String(e)}));''', [str(dist)], True)
            if not isinstance(base, str):
                raise RuntimeError(base)
            context('content')
            connection.call('WebDriver:Navigate', {'url': base + 'ui/index.html'})
            scenario('setup')
            def import_file(name, mode='normal'):
                report['stage'] = mode + ':' + name
                scenario('arm', {'mode': mode})
                node = connection.call('WebDriver:FindElement', {'using': 'css selector', 'value': '#file-input'})['value']
                identifier = node.get('element-6066-11e4-a52e-4f735466cecf', node.get('ELEMENT'))
                connection.call('WebDriver:ElementSendKeys', {'id': identifier, 'text': str(output / name)})
            def observe(name, cards, rows, summary):
                started = time.monotonic()
                import_file(name)
                value = scenario('preview', {'cards': cards, 'rows': rows, 'summary': summary, 'maxGapMs': args.max_heartbeat_gap_ms})
                report['observations'].append({'fixture': name, 'wallMs': (time.monotonic() - started) * 1000, **value})
            observe('at-default-counts.json', 20, 200, 'Backup parsed. 2000 groups · 20000 tab occurrences.')
            report['paginationSearch'] = scenario('paginate-search')
            report['checks']['atDefaultCountsAndBoundedDOM'] = True
            report['checks']['farEndSearchAndPagination'] = True
            scenario('clear')
            observe('one-large-group.json', 1, 100, 'Backup parsed. 1 groups · 20000 tab occurrences.')
            report['singleGroupMore'] = scenario('more-tabs')
            report['checks']['singleGroupRowsBounded'] = True
            scenario('clear')
            observe('many-diagnostics.json', 1, 10, 'Some records need attention. 1 groups · 10 tab occurrences.')
            report['diagnosticsPagination'] = scenario('diagnostics')
            report['checks']['diagnosticsBounded'] = True
            scenario('clear')
            observe('huge-display-strings.json', 1, 1, 'Some records need attention. 1 groups · 1 tab occurrences.')
            report['hugeDisplay'] = scenario('huge-display', {'maxGapMs': args.max_heartbeat_gap_ms})
            report['checks']['importedTextAndAriaBounded'] = True
            scenario('clear')
            for name in ['over-groups.json', 'over-tabs.json', 'over-history.json', 'over-input-bytes.json']:
                observe(name, 0, 0, 'The backup exceeds the current processing limits.')
                report['checks'][name + ':rejected'] = True
                scenario('clear')
            for mode in ['cancel', 'clear']:
                import_file('at-default-counts.json', mode)
                value = scenario('interrupted', {'observeMs': limits['maxDurationMs'] + 500})
                report['observations'].append({'fixture': 'at-default-counts.json', 'mode': mode, **value})
                report['checks'][mode + ':noStaleResults'] = True
            # The same real file can still be imported after both interruption paths.
            observe('at-default-counts.json', 20, 200, 'Backup parsed. 2000 groups · 20000 tab occurrences.')
            scenario('clear')
            report['checks']['reimportAfterInterruption'] = True
            report['checks']['noSyntheticEndpointRequests'] = len(report['networkRequests']) == 0
            report['packagedSha256'] = hashes(dist)
            report['checks']['productionPackageUnchanged'] = report['packagedSha256'] == packaged_before
            report['passed'] = all(report['checks'].values())
    except Exception as error:
        report.update({'passed': False, 'error': str(error)})
    finally:
        stop_rss.set()
        if rss_thread:
            rss_thread.join(timeout=5)
        if connection:
            connection.socket.close()
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=10)
        if server:
            server.shutdown()
            server.server_close()
        if server_thread:
            server_thread.join(timeout=5)
        temporary.cleanup()
        report['rss'] = {'samplingIntervalMs': 100, 'samples': samples,
            'maxObservedBytesSum': max((sample['rssBytesSum'] for sample in samples), default=None),
            'boundary': 'Linux /proc process-tree RSS sum includes shared pages repeatedly; sampling can miss peaks. No GC or live-object memory claim.'}
        report.setdefault('packagedSha256', packaged_before)
        (output / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({key: report.get(key) for key in ['browser', 'checks', 'passed', 'error']}, indent=2))
    return 0 if report.get('passed') else 1


if __name__ == '__main__':
    raise SystemExit(main())
