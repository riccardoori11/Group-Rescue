"""Disposable packaged Firefox import, preview and recovery through the shipped package.

Installs the unmodified production dist (permissions [tabGroups], restore gate
true), exercises import/preview/markup/collections, an ordinary recovery, and a
deliberate interference recovery that must stop and report (detect-stop-report
isolation policy, 2026-11-16). No test bootstrap is written into the package.
"""
import argparse
import base64
import hashlib
import importlib.util
import json
import pathlib
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location('capture', HERE.parent / 'fixtures/capture-saved-group.py')
capture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)
SCENARIO = (HERE / 'import-scenario.mjs').read_text()
NATIVE_SNAPSHOT = '''const {SessionStore}=ChromeUtils.importESModule('resource:///modules/sessionstore/SessionStore.sys.mjs');return Array.from(Services.wm.getEnumerator('navigator:browser')).map(w=>({
 sentinel:w.document.documentElement.getAttribute('data-group-rescue-sentinel'),
 tabs:Array.from(w.gBrowser.tabs).map(t=>({panelId:t.linkedPanel,browsingContextId:t.linkedBrowser.browsingContext?.id??null,index:t._tPos,url:(()=>{const s=JSON.parse(SessionStore.getTabState(t));return s.entries[(s.index??s.entries.length)-1]?.url??t.linkedBrowser.currentURI.spec;})(),browserURI:t.linkedBrowser.currentURI.spec,pinned:t.pinned,active:t.selected,groupId:t.group?.id??null,discarded:t.hasAttribute('pending')})),
 groups:Array.from(w.gBrowser.tabGroups).map(g=>({id:g.id,title:g.name,color:g.color,collapsed:g.collapsed,distinctNativeTabCount:new Set(Array.from(g.tabs)).size,tabs:Array.from(g.tabs).map(t=>t.linkedPanel)}))
}));'''


INTERFERE = '''const known=new Set(Array.from(Services.wm.getEnumerator('navigator:browser')));
const host=Array.from(known).find(w=>w.document.documentElement.getAttribute('data-group-rescue-sentinel')==='sentinel-0');
host.document.documentElement.removeAttribute('data-gr-interfered');
const started=Date.now();
const id=host.setInterval(()=>{
 if(Date.now()-started>15000){host.clearInterval(id);return;}
 for(const w of Services.wm.getEnumerator('navigator:browser')){
  if(known.has(w)||!w.gBrowser)continue;
  const tabs=Array.from(w.gBrowser.tabs);
  if(tabs.length<2)continue;
  const anchor=tabs.find(t=>!t.hasAttribute('pending')&&!t.group);
  if(!anchor)continue;
  host.clearInterval(id);
  w.gBrowser.removeTab(anchor);
  host.document.documentElement.setAttribute('data-gr-interfered',String(tabs.length));
  return;
 }
},2);
return true;'''
INTERFERED = '''for(const w of Services.wm.getEnumerator('navigator:browser')){const v=w.document.documentElement.getAttribute('data-gr-interfered');if(v)return Number(v);}return 0;'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=pathlib.Path, default=ROOT / 'dist')
    parser.add_argument('--fixtures', type=pathlib.Path, default=ROOT / 'fixtures/m1')
    parser.add_argument('--collections', type=pathlib.Path, help='Optional hand-authored multi-collection fixture directory')
    parser.add_argument('--output', type=pathlib.Path, required=True)
    parser.add_argument('--firefox', default='firefox')
    args = parser.parse_args()
    dist, fixture = args.dist.resolve(), (args.fixtures / 'saved-group.jsonlz4').resolve()
    manifest = json.loads((dist / 'manifest.json').read_text())
    if manifest.get('permissions') != ['tabGroups']:
        parser.error('Production package must request exactly tabGroups')
    for name in ['app/main.js', 'app/controller.js', 'session/worker.js', 'ui/index.js', 'ui/index.html']:
        if not (dist / name).exists():
            parser.error('Build the complete extension first; missing ' + name)
    if (dist / 'test-bootstrap.mjs').exists() or (dist / 'ui/test-recovery.html').exists():
        parser.error('Refusing a production package containing test-only bootstrap files')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if (output / 'results.json').exists():
        parser.error('Existing evidence is never overwritten; use a new output directory')
    expected = json.loads((args.fixtures / 'saved-group.expected.json').read_text())
    packaged_before = {str(path.relative_to(dist)): hashlib.sha256(path.read_bytes()).hexdigest() for path in dist.rglob('*') if path.is_file()}
    selected_keys = [expected['tabs'][i]['sourcePath'] for i in expected['selectedSourceOrdinals']]
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append({'path': self.path, 'at': int(time.time() * 1000)})
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.end_headers()
            self.wfile.write(b'<!doctype html><title>Synthetic imported tab</title>Test only')

        def log_message(self, *args):
            pass

    # Exact archived fixture URLs are preserved. Refuse a busy fixture port rather
    # than accidentally navigating to another local service on activation.
    server = ThreadingHTTPServer(('127.0.0.1', 43119), Handler)
    server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server_thread.start()
    report = {'schemaVersion': 1, 'checks': {}, 'networkRequests': requests,
              'evidenceBoundary': 'Actual shipped package import/worker/CSP/UI/recovery. Interference case removes the anchor during recovery; it does not exercise every race window (e.g. a move between the final query and the native group call).'}
    process = None
    connection = None
    temporary = tempfile.TemporaryDirectory(prefix='group-rescue-packaged-import-')
    try:
        root = pathlib.Path(temporary.name)
        profile = root / 'profile'
        profile.mkdir()
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        preferences = {**capture.PREFERENCES, 'marionette.port': port}
        (profile / 'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in preferences.items()))
        marker = 'SYNTHETIC_IMPORTED_MARKUP'
        malicious = json.loads((args.fixtures / 'saved-group.json').read_text())
        malicious['savedGroups'][0]['name'] = f'<img src="http://127.0.0.1:43119/remote-icon" onerror="globalThis.__importMarkupExecuted=true">{marker}'
        malicious['savedGroups'][0]['tabs'][0]['state']['entries'][1]['title'] = '<script>globalThis.__importMarkupExecuted=true</script>'
        malicious['savedGroups'][0]['tabs'][0]['state']['image'] = 'http://127.0.0.1:43119/remote-icon'
        markup_file = root / 'synthetic-markup.json'
        markup_file.write_text(json.dumps(malicious))
        collections_expected = None
        if args.collections:
            collection_file = (args.collections / 'session.json').resolve()
            collections_expected = json.loads((args.collections / 'expected.json').read_text())
            collections_provenance = json.loads((args.collections / 'provenance.json').read_text())
            if collections_provenance.get('browserCapture') is not False:
                raise RuntimeError('The optional collection fixture must explicitly identify its synthetic origin')
            inferred = json.loads(collection_file.read_text())
            inferred['windows'][0]['groups'] = inferred['windows'][0]['groups'][1:]
            inferred_file = root / 'synthetic-inferred.json'
            inferred_file.write_text(json.dumps(inferred))
            report['collectionFixture'] = {'origin': collections_provenance['origin'], 'browserCapture': False,
                'sha256': hashlib.sha256(collection_file.read_bytes()).hexdigest(),
                'expectedSha256': hashlib.sha256((args.collections / 'expected.json').read_bytes()).hexdigest(),
                'provenanceSha256': hashlib.sha256((args.collections / 'provenance.json').read_bytes()).hexdigest(),
                'derivedInferredSha256': hashlib.sha256(inferred_file.read_bytes()).hexdigest()}
        with (output / 'firefox.log').open('w') as log:
            process = subprocess.Popen([args.firefox, '--headless', '--no-remote', '--profile', str(profile),
                                        '--marionette', '--remote-allow-system-access', 'about:blank'], stdout=log, stderr=subprocess.STDOUT)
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
                raise TimeoutError('Disposable Firefox did not start')
            caps = connection.call('WebDriver:NewSession', {'capabilities': {}})['capabilities']
            report['browser'] = {key: caps[key] for key in ['browserVersion', 'moz:buildID', 'platformName', 'moz:headless']}

            def context(value):
                connection.call('Marionette:SetContext', {'value': value})

            def execute(script, arguments=None, asynchronous=False):
                return connection.call('WebDriver:ExecuteAsyncScript' if asynchronous else 'WebDriver:ExecuteScript',
                    {'script': script, 'args': arguments or [], 'newSandbox': True, 'sandbox': 'default'})['value']

            def scenario(action, values=None):
                context('content')
                result = execute(SCENARIO, [action, values or {}], asynchronous=True)
                if result.get('error'):
                    raise RuntimeError(result)
                return result['value']

            def native():
                context('chrome')
                return execute(NATIVE_SNAPSHOT)

            def install(path):
                context('chrome')
                result = execute('''const done=arguments[arguments.length-1];(async()=>{const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');const file=Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);file.initWithPath(arguments[0]);const addon=await AddonManager.installTemporaryAddon(file);return {id:addon.id,url:ExtensionParent.GlobalManager.getExtension(addon.id).baseURI.spec};})().then(done,error=>done({error:String(error)}));''', [str(path)], asynchronous=True)
                if result.get('error'):
                    raise RuntimeError(result)
                return result

            def navigate(url):
                context('content')
                connection.call('WebDriver:Navigate', {'url': url})
                scenario('setup')

            def import_file(path, check_preview=True):
                context('content')
                element = connection.call('WebDriver:FindElement', {'using': 'css selector', 'value': '#file-input'})['value']
                element_id = element.get('element-6066-11e4-a52e-4f735466cecf', element.get('ELEMENT'))
                if not element_id:
                    raise RuntimeError('File input WebDriver element missing')
                connection.call('WebDriver:ElementSendKeys', {'id': element_id, 'text': str(path)})
                return scenario('preview') if check_preview else None

            context('chrome')
            if pathlib.Path(execute('return PathUtils.profileDir;')).resolve() != profile.resolve():
                raise RuntimeError('Refusing to operate on an unexpected profile')
            execute('''const done=arguments[arguments.length-1];(async()=>{const initial=Services.wm.getMostRecentWindow('navigator:browser');for(let i=0;i<2;i++){const w=initial.OpenBrowserWindow();const end=Date.now()+10000;while(!w.gBrowser?.tabs?.length){if(Date.now()>end)throw Error('Sentinel startup');await new Promise(r=>setTimeout(r,25));}w.document.documentElement.setAttribute('data-group-rescue-sentinel','sentinel-'+i);const b=w.gBrowser;const pinned=b.addTrustedTab('about:blank');b.pinTab(pinned);const tabs=[b.addTrustedTab('about:blank'),b.addTrustedTab('about:blank')];b.addTabGroup(tabs,{label:'Sentinel '+i,color:'blue'});}return true;})().then(done,e=>done({error:String(e)}));''', asynchronous=True)
            sentinel_before = [window for window in native() if window['sentinel']]
            if len(sentinel_before) != 2:
                raise RuntimeError('Both disposable sentinel windows must be present')
            production = install(dist)
            navigate(production['url'] + 'ui/index.html')
            report['productionPreview'] = import_file(fixture)
            report['productionSelection'] = scenario('subset', {'keys': selected_keys})
            report['checks']['productionRestoreEnabled'] = report['productionSelection']['restoreDisabled'] is False
            context('content')
            screenshot = connection.call('WebDriver:TakeScreenshot', {'full': True})['value']
            (output / 'preview.png').write_bytes(base64.b64decode(screenshot))
            report['markupPreview'] = import_file(markup_file)
            scenario('markup', {'marker': marker})
            report['productionClear'] = scenario('clear', {'marker': marker})
            if collections_expected:
                before_collections = native()
                import_file(collection_file, check_preview=False)
                report['collectionsPreview'] = scenario('collections', {'expected': collections_expected})
                report['checks']['allCollectionLabelsAndOccurrences'] = True
                report['collectionsClear'] = scenario('clear', {'marker': 'Saved candidate'})
                import_file(inferred_file, check_preview=False)
                report['inferredPreview'] = scenario('inferred', {'key': 'windows[0].tabs[1]::inferred-group', 'tabs': 3})
                report['checks']['inferredProvenanceVisible'] = True
                report['inferredClear'] = scenario('clear', {'marker': 'Saved candidate'})
                report['checks']['collectionsPreviewNoBrowserMutation'] = native() == before_collections
            report['checks']['noPreviewRequests'] = len(requests) == 0
            report['recoveryPreview'] = import_file(fixture)
            report['recoverySelection'] = scenario('subset', {'keys': selected_keys})
            before_restore = native()
            report['recovery'] = scenario('restore')
            after_restore = native()
            groups = [(window, group) for window in after_restore for group in window['groups'] if group['title'] == expected['metadata']['title']]
            if len(groups) != 1:
                raise RuntimeError('Expected one recovered native group')
            destination, group = groups[0]
            restored = [tab for tab in destination['tabs'] if tab['groupId'] == group['id']]
            report['nativeDestination'] = destination
            report['sentinelBefore'] = sentinel_before
            report['sentinelAfter'] = [window for window in after_restore if window['sentinel']]
            checks = report['checks']
            checks['productionPermissionsTabGroupsOnly'] = manifest['permissions'] == ['tabGroups']
            checks['oneNewWindow'] = len(after_restore) == len(before_restore) + 1
            checks['selectedCurrentUrlsAndOrder'] = [tab['url'] for tab in restored] == expected['selectedUrls']
            checks['separateDuplicateOccurrences'] = len(restored) == 3 and group['distinctNativeTabCount'] == 3 and report['recovery']['outcomes'] == 3
            checks['supportedMetadata'] = group['color'] == 'gray' and group['collapsed'] is True
            checks['discardedUntilActivation'] = all(tab['discarded'] and not tab['active'] for tab in restored)
            checks['sentinelsUnchanged'] = report['sentinelBefore'] == report['sentinelAfter']
            checks['noRequestsBeforeActivation'] = len(requests) == 0
            report['recoveryClear'] = scenario('clear')
            after_clear = native()
            checks['clearRetainsNativeState'] = after_clear == after_restore
            activation_at = int(time.time() * 1000)
            execute('''const name=arguments[0];for(const w of Services.wm.getEnumerator('navigator:browser')){const g=Array.from(w.gBrowser.tabGroups).find(g=>g.name===name);if(g){w.gBrowser.selectedTab=g.tabs[0];return true;}}throw Error('Recovered group missing');''', [expected['metadata']['title']])
            time.sleep(.75)
            imported_requests = [request for request in requests if request['path'] != '/favicon.ico']
            checks['onlyActivatedOccurrenceLoads'] = len(imported_requests) == 1 and imported_requests[0]['path'] == '/duplicate' and imported_requests[0]['at'] >= activation_at
            report['activation'] = {'at': activation_at, 'observationMs': 750}
            # Interference: remove the recovery anchor once Firefox shows the first
            # recovered tab. The shipped UI must stop, report, and touch nothing else.
            report['interferencePreview'] = import_file(fixture)
            scenario('subset', {'keys': selected_keys})
            before_conflict = native()
            before_panels = {tab['panelId'] for window in before_conflict for tab in window['tabs']}
            context('chrome')
            execute(INTERFERE)
            report['interference'] = scenario('restore', {'status': 'conflicted'})
            context('chrome')
            report['interferenceTabsSeen'] = execute(INTERFERED)
            after_conflict = native()
            new_windows = [window for window in after_conflict if not any(tab['panelId'] in before_panels for tab in window['tabs'])]
            old_windows = [window for window in after_conflict if window not in new_windows]
            report['interferenceDestination'] = new_windows
            checks['interferenceTriggered'] = report['interferenceTabsSeen'] >= 2
            checks['interferenceReportedAsConflict'] = report['interference']['status'] == 'conflicted' and report['interference']['conflictNotice']
            checks['interferenceOneNewWindow'] = len(new_windows) == 1
            checks['interferenceOtherWindowsUnchanged'] = old_windows == before_conflict
            checks['interferenceNoReplacementAnchor'] = len(new_windows) == 1 and all(tab['url'] != 'about:blank' for tab in new_windows[0]['tabs'])
            report['interferenceClear'] = scenario('clear')
            report['productionManifest'] = manifest
            report['fixtureSha256'] = hashlib.sha256(fixture.read_bytes()).hexdigest()
            report['packagedSha256'] = {str(path.relative_to(dist)): hashlib.sha256(path.read_bytes()).hexdigest() for path in dist.rglob('*') if path.is_file()}
            checks['productionPackageUnchanged'] = report['packagedSha256'] == packaged_before
            report['harnessSha256'] = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in [HERE / 'run-import.py', HERE / 'import-scenario.mjs']}
            report['passed'] = all(checks.values())
            report['isolationPolicy'] = 'Detect-stop-report (accepted 2026-11-16). Absolute prevention is not claimed; the query/mutation race recorded in src/restore/isolation-api-options.md remains possible.'
    except Exception as error:
        report['passed'] = False
        report['error'] = str(error)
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
        server.shutdown()
        server.server_close()
        server_thread.join(timeout=5)
        temporary.cleanup()
        (output / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({key: report.get(key) for key in ['browser', 'checks', 'passed', 'error', 'isolationPolicy']}, indent=2))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
