"""Observe preview/recovery document teardown in an owned disposable profile.

Deterministic holds are added to temporary test pages only. Native fulfillment
before a held response is distinguished from closing before native dispatch.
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
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location('import_harness', HERE / 'run-import.py')
support = importlib.util.module_from_spec(spec)
spec.loader.exec_module(support)
CAPTURE = support.capture
OBSERVER = '''globalThis.__observeLifecycle=async()=>({tabs:(await browser.tabs.query({})).map(t=>({id:t.id,windowId:t.windowId,index:t.index,pinned:t.pinned,active:t.active,groupId:t.groupId,discarded:t.discarded})),groups:await browser.tabGroups.query({})});'''
STATUS = '''const h=(window.wrappedJSObject??window).__lifecycle;if(!h)return null;const s=h.app.getState();return {phase:s.phase,hasParse:!!s.parseResult,hasOperation:!!s.operation,fileName:s.fileName??null,operationId:s.operation?.operationId??null,revision:s.operation?.revision??null,stats:JSON.parse(JSON.stringify(h.stats))};'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=pathlib.Path, default=ROOT / 'dist')
    parser.add_argument('--fixtures', type=pathlib.Path, default=ROOT / 'fixtures/m1')
    parser.add_argument('--output', type=pathlib.Path, required=True)
    parser.add_argument('--firefox', default='firefox')
    args = parser.parse_args()
    dist, fixture = args.dist.resolve(), (args.fixtures / 'saved-group.jsonlz4').resolve()
    manifest = json.loads((dist / 'manifest.json').read_text())
    if manifest.get('permissions') != ['tabGroups']:
        parser.error('Expected the unchanged production package (permissions [tabGroups])')
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    if (output / 'results.json').exists():
        parser.error('Use a new output directory; evidence is never overwritten')
    expected = json.loads((args.fixtures / 'saved-group.expected.json').read_text())
    selected_keys = [expected['tabs'][i]['sourcePath'] for i in expected['selectedSourceOrdinals']]
    packaged_before = {str(path.relative_to(dist)): hashlib.sha256(path.read_bytes()).hexdigest() for path in dist.rglob('*') if path.is_file()}
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append({'path': self.path, 'at': int(time.time() * 1000)})
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'Synthetic lifecycle endpoint')

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 43119), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    temporary = tempfile.TemporaryDirectory(prefix='group-rescue-lifecycle-')
    process = None
    connection = None
    report = {'schemaVersion': 1, 'checks': {}, 'observations': [], 'networkRequests': requests,
              'evidenceBoundary': 'Document teardown observations with explicit temporary test holds. No crash-resume, secure-erasure, atomic isolation or unobserved worker shutdown claim.'}
    try:
        root = pathlib.Path(temporary.name)
        profile, clone = root / 'profile', root / 'extension'
        profile.mkdir()
        shutil.copytree(dist, clone)
        test_manifest = json.loads(json.dumps(manifest))
        test_manifest['name'] = 'Group Rescue lifecycle test only'
        test_manifest['permissions'] = ['tabGroups']
        test_manifest['browser_specific_settings']['gecko']['id'] = 'group-rescue-lifecycle-test@example.invalid'
        (clone / 'manifest.json').write_text(json.dumps(test_manifest))
        (clone / 'test').mkdir(exist_ok=True)
        shutil.copyfile(HERE / 'lifecycle-bootstrap.mjs', clone / 'test/lifecycle-bootstrap.mjs')
        (clone / 'test/observer.mjs').write_text(OBSERVER)
        (clone / 'ui/lifecycle-observer.html').write_text('<!doctype html><title>Lifecycle observation</title><script type="module" src="../test/observer.mjs"></script>')
        html = (clone / 'ui/index.html').read_text()
        if '../app/main.js' not in html:
            raise RuntimeError('Unexpected production bootstrap path')
        for mode in ['preview-hold', 'window-hold', 'tab-hold']:
            page = html.replace('../app/main.js', '../test/lifecycle-bootstrap.mjs').replace('<head>', f'<head><meta name="lifecycle-mode" content="{mode}">')
            (clone / f'ui/lifecycle-{mode}.html').write_text(page)
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        prefs = {**CAPTURE.PREFERENCES, 'marionette.port': port}
        (profile / 'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in prefs.items()))
        with (output / 'firefox.log').open('w') as log:
            process = subprocess.Popen([args.firefox, '--headless', '--no-remote', '--profile', str(profile),
                                        '--marionette', '--remote-allow-system-access', 'about:blank'], stdout=log, stderr=subprocess.STDOUT)
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError('Disposable Firefox exited')
                try:
                    connection = CAPTURE.Marionette(port)
                    break
                except (ConnectionRefusedError, TimeoutError):
                    time.sleep(.1)
            if connection is None:
                raise TimeoutError('Firefox startup timed out')
            caps = connection.call('WebDriver:NewSession', {'capabilities': {}})['capabilities']
            report['browser'] = {key: caps[key] for key in ['browserVersion', 'moz:buildID', 'platformName', 'moz:headless']}

            def context(value):
                connection.call('Marionette:SetContext', {'value': value})

            def execute(script, values=None, asynchronous=False):
                return connection.call('WebDriver:ExecuteAsyncScript' if asynchronous else 'WebDriver:ExecuteScript',
                    {'script': script, 'args': values or [], 'newSandbox': True, 'sandbox': 'default'}).get('value')

            def check(name, condition):
                report['checks'][name] = bool(condition)
                if not condition:
                    raise AssertionError(name)

            def wait(script, description):
                end = time.monotonic() + 15
                while time.monotonic() < end:
                    value = execute(script)
                    if value:
                        return value
                    time.sleep(.025)
                raise TimeoutError(description)

            def switch(handle):
                context('content')
                connection.call('WebDriver:SwitchToWindow', {'handle': handle})

            def unwrap(value):
                # Marionette returns object command results directly; primitive
                # results and some actor results use a value envelope.
                return value['value'] if isinstance(value, dict) and set(value) == {'value'} else value

            def page(url):
                switch(observer)
                handle = unwrap(connection.call('WebDriver:NewWindow', {'type': 'tab'}))['handle']
                switch(handle)
                connection.call('WebDriver:Navigate', {'url': url})
                wait("return !!document.getElementById('file-input');", 'UI mount')
                return handle

            def select_file():
                node = connection.call('WebDriver:FindElement', {'using': 'css selector', 'value': '#file-input'})['value']
                identifier = node.get('element-6066-11e4-a52e-4f735466cecf', node.get('ELEMENT'))
                connection.call('WebDriver:ElementSendKeys', {'id': identifier, 'text': str(fixture)})

            def empty():
                return execute("return !document.querySelector('[data-testid=group-card]')&&!document.querySelector('[data-testid=tab-outcome]')&&document.getElementById('file-input').files.length===0&&document.getElementById('file-summary').textContent==='No backup loaded.';")

            context('chrome')
            check('ownedProfile', pathlib.Path(execute('return PathUtils.profileDir;')).resolve() == profile.resolve())

            def install(path):
                context('chrome')
                value = execute('''const done=arguments[arguments.length-1];(async()=>{const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');const f=Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);f.initWithPath(arguments[0]);const a=await AddonManager.installTemporaryAddon(f);return ExtensionParent.GlobalManager.getExtension(a.id).baseURI.spec;})().then(done,e=>done({error:String(e)}));''', [str(path)], asynchronous=True)
                if not isinstance(value, str):
                    raise RuntimeError(value)
                return value

            production, base = install(dist), install(clone)
            context('content')
            observer = str(unwrap(connection.call('WebDriver:GetWindowHandle', {})))
            connection.call('WebDriver:Navigate', {'url': base + 'ui/lifecycle-observer.html'})
            wait('return !!(window.wrappedJSObject??window).__observeLifecycle;', 'independent observer mount')

            def observe():
                switch(observer)
                return execute('''const done=arguments[arguments.length-1];(window.wrappedJSObject??window).__observeLifecycle().then(v=>done(JSON.parse(JSON.stringify(v))),e=>done({error:String(e)}));''', asynchronous=True)

            # Real production document, ordinary successful import before teardown.
            report['stage'] = 'production-clear-reload-close'
            handle = page(production + 'ui/index.html')
            select_file()
            wait("return document.querySelectorAll('[data-testid=tab-checkbox]').length===5;", 'production preview')
            execute("document.getElementById('clear-button').click();")
            wait("return document.getElementById('clear-button').disabled;", 'production Clear')
            check('productionClearEmpty', empty())
            select_file()
            wait("return document.querySelectorAll('[data-testid=tab-checkbox]').length===5;", 'same-file reimport')
            connection.call('WebDriver:Refresh', {})
            wait("return !!document.getElementById('file-input');", 'production reload')
            time.sleep(.25)
            check('productionReloadNoImport', empty())
            select_file()
            wait("return document.querySelectorAll('[data-testid=tab-checkbox]').length===5;", 'preview before close')
            connection.call('WebDriver:CloseWindow', {})
            switch(observer)
            handle = page(production + 'ui/index.html')
            check('productionReopenEmpty', empty())
            connection.call('WebDriver:CloseWindow', {})

            # False-gate clone holds a real worker result, not a fake parser.
            for action in ['clear', 'reload', 'close']:
                report['stage'] = f'pending-import-{action}'
                handle = page(base + 'ui/lifecycle-preview-hold.html')
                select_file()
                before = wait(STATUS.replace('return {', "if(s.phase!=='parsing'||!h.stats.heldParse)return null;return {"), 'real worker response held')
                check(f'{action}ImportActuallyPending', before['phase'] == 'parsing' and before['stats']['workers'] == 1)
                if action == 'clear':
                    execute("document.getElementById('clear-button').click();")
                    after = wait(STATUS.replace('return {', "if(s.phase!=='empty')return null;return {"), 'pending Clear')
                    check('clearRequestsWorkerTermination', after['stats']['terminations'] == 1 and not after['stats']['heldParse'])
                elif action == 'reload':
                    connection.call('WebDriver:Refresh', {})
                    wait("return !!document.getElementById('file-input');", 'pending import reload')
                else:
                    connection.call('WebDriver:CloseWindow', {})
                    switch(observer)
                    handle = page(base + 'ui/lifecycle-preview-hold.html')
                time.sleep(.5)
                after = execute(STATUS)
                check(f'{action}PendingImportNoPublication', empty() and after['phase'] == 'empty' and not after['hasParse'])
                if action != 'clear':
                    check(f'{action}FreshParserNotStarted', after['stats']['parseCalls'] == 0 and after['stats']['workers'] == 0)
                report['observations'].append({'case': f'pending-import-{action}', 'before': before, 'after': after, 'observationMs': 500})
                connection.call('WebDriver:CloseWindow', {})
                switch(observer)

            # Real native effects fulfilled, response held before controller bookkeeping.
            for mode in ['window-hold', 'tab-hold']:
                for action in ['reload', 'close']:
                    report['stage'] = f'{mode}-{action}'
                    handle = page(base + f'ui/lifecycle-{mode}.html')
                    select_file()
                    wait("return document.querySelectorAll('[data-testid=tab-checkbox]').length===5;", 'test-only restore preview')
                    execute('''const keys=new Set(arguments[0]);for(const key of Array.from(document.querySelectorAll('[data-testid=tab-checkbox]'),x=>x.dataset.tabKey)){const c=Array.from(document.querySelectorAll('[data-testid=tab-checkbox]')).find(x=>x.dataset.tabKey===key);if(!c.disabled&&c.checked!==keys.has(key))c.click();}document.getElementById('restore-button').click();''', [selected_keys])
                    before = wait(STATUS.replace('return {', "if(s.phase!=='restoring'||!h.stats.heldNative)return null;return {"), 'native effect fulfilled, response held')
                    owned_window = before['stats']['heldNative']['windowId']
                    old = {'planId': before['stats']['planId'], 'operationId': before['operationId'], 'revision': before['revision']}
                    native_before = observe()
                    owned_before = [tab for tab in native_before['tabs'] if tab['windowId'] == owned_window]
                    check(f'{mode}-{action}-nativeEffectObserved', len(owned_before) == (1 if mode == 'window-hold' else 2))
                    switch(handle)
                    if action == 'reload':
                        connection.call('WebDriver:Refresh', {})
                        wait("return !!document.getElementById('file-input');", 'recovery page reload')
                    else:
                        connection.call('WebDriver:CloseWindow', {})
                        switch(observer)
                        handle = page(base + f'ui/lifecycle-{mode}.html')
                    time.sleep(.5)
                    fresh = execute(STATUS)
                    check(f'{mode}-{action}-freshAuthorityEmpty', empty() and fresh['phase'] == 'empty' and fresh['stats']['windowsDispatched'] == 0 and fresh['stats']['tabsDispatched'] == 0)
                    rejected = execute('''const old=arguments[0],done=arguments[arguments.length-1];(async()=>{const r=(window.wrappedJSObject??window).__lifecycle.restorer;let restoreRejected=false,retryRejected=false;try{await r.restore(old.planId);}catch{restoreRejected=true;}try{await r.retry({operationId:old.operationId,expectedRevision:old.revision});}catch{retryRejected=true;}return {unknown:r.getSnapshot(old.operationId)===undefined,restoreRejected,retryRejected};})().then(done,e=>done({error:String(e)}));''', [old], asynchronous=True)
                    check(f'{mode}-{action}-oldCommandsRejected', rejected.get('unknown') and rejected.get('restoreRejected') and rejected.get('retryRejected'))
                    native_after = observe()
                    owned_after = [tab for tab in native_after['tabs'] if tab['windowId'] == owned_window]
                    check(f'{mode}-{action}-nativeIdsRetained', owned_after == owned_before)
                    report['observations'].append({'case': f'{mode}-{action}', 'boundary': 'Real native promise fulfilled; response held in document-owned wrapper before controller sees it.',
                                                   'oldAuthority': old, 'nativeBefore': owned_before, 'nativeAfter': owned_after, 'reopened': fresh, 'rejections': rejected, 'observationMs': 500})
                    switch(handle)
                    connection.call('WebDriver:CloseWindow', {})
                    switch(observer)
            check('noImportedEndpointRequests', len(requests) == 0)
            report['productionManifest'] = manifest
            report['testOnlyManifest'] = test_manifest
            report['packagedSha256'] = {str(path.relative_to(dist)): hashlib.sha256(path.read_bytes()).hexdigest() for path in dist.rglob('*') if path.is_file()}
            check('productionPackageUnchanged', report['packagedSha256'] == packaged_before)
            report['harnessSha256'] = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in [HERE / 'run-lifecycle.py', HERE / 'lifecycle-bootstrap.mjs']}
            report['passed'] = all(report['checks'].values())
            report['stage'] = 'complete'
    except Exception as error:
        report['passed'] = False
        report['error'] = str(error)
        report['traceback'] = traceback.format_exc()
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
        thread.join(timeout=5)
        temporary.cleanup()
        (output / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps({key: report.get(key) for key in ['browser', 'checks', 'passed', 'error']}, indent=2))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
