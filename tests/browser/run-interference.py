"""Interference stages through the shipped package (closes review item P2, verifies P1).

Every stage uses a fresh disposable headless Firefox profile with the two sentinel
windows from run-import.py, installs the unmodified dist (permissions [tabGroups]),
imports the archived synthetic fixture through the real file input, arms a
chrome-side watcher, clicks Restore in the real UI and records the UI status,
per-row outcome text and before/after native snapshots. Nothing is written into
the package and the source tree is never modified.

Detect-stop-report is the accepted policy (2026-11-16): a watcher that lands in the
window between the controller's last query and a native call may still take effect.
These stages characterize that, they do not claim prevention.

Stages
  anchor-removed    remove the blank anchor after the first recovered tab appears
                    (row-level "not attempted (recovery stopped)" assertion)
  group-moved       adopt the recovered group into sentinel-0 once it exists
                    (characterization of the metadata/styling race)
  tab-pinned        pin the first recovered tab as soon as it appears
  anchor-navigated  navigate the anchor to http://127.0.0.1:43119/anchor-navigated (P1)

Each stage records hitWindow. A watcher that fires after the operation has passed
the relevant step is reported as not hit and never counted as a conflict-check pass.
"""
import argparse
import hashlib
import importlib.util
import json
import pathlib
import re
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


capture = load('capture', HERE.parent / 'fixtures/capture-saved-group.py')
run_import = load('run_import', HERE / 'run-import.py')  # only for the shared NATIVE_SNAPSHOT script
NATIVE_SNAPSHOT = run_import.NATIVE_SNAPSHOT
SCENARIO = (HERE / 'interference-scenario.mjs').read_text()
STAGES = ['anchor-removed', 'group-moved', 'tab-pinned', 'anchor-navigated']
# Exploratory deeper-race variants: characterized, never asserted to conflict.
EXTRA_STAGES = ['group-moved-after-title', 'group-moved-after-color', 'tab-pinned-before-grouping', 'group-moved-delayed']
DELAYS_MS = [2, 5, 8, 12, 18, 25, 35]  # group-moved-delayed cycles through these by run number
CHARACTERIZED = {'anchor-navigated', *EXTRA_STAGES}
NOT_ATTEMPTED = 'not attempted (recovery stopped)'

# One chrome-side watcher template. COND decides when to fire, ACT performs the
# interference. Both run inside the setInterval callback of the sentinel-0 window.
WATCHER = '''const known=new Set(Array.from(Services.wm.getEnumerator('navigator:browser')));
const host=Array.from(known).find(w=>w.document.documentElement.getAttribute('data-group-rescue-sentinel')==='sentinel-0');
const de=host.document.documentElement;
de.removeAttribute('data-gr-fire');
const started=Date.now();
const describe=w=>Array.from(w.gBrowser.tabGroups).map(g=>({id:g.id,title:g.name,color:g.color,collapsed:g.collapsed,tabs:g.tabs.length}));
const id=host.setInterval(()=>{
 if(Date.now()-started>25000){host.clearInterval(id);de.setAttribute('data-gr-fire',JSON.stringify({fired:false,reason:'timeout'}));return;}
 for(const w of Services.wm.getEnumerator('navigator:browser')){
  if(known.has(w)||!w.gBrowser)continue;
  const tabs=Array.from(w.gBrowser.tabs);
  const recovered=tabs.filter(t=>t.hasAttribute('pending'));
  const anchor=tabs.find(t=>!t.hasAttribute('pending')&&!t.group);
  if(!(COND))continue;
  host.clearInterval(id);
  const go=()=>{
   const tabs=Array.from(w.gBrowser.tabs);
   const recovered=tabs.filter(t=>t.hasAttribute('pending'));
   const anchor=tabs.find(t=>!t.hasAttribute('pending')&&!t.group);
   const record={fired:true,delayMs:DELAY,firedAt:Date.now(),elapsedMs:Date.now()-started,windowTabs:tabs.length,recoveredAtFire:recovered.length,
    pinnedAtFire:tabs.filter(t=>t.pinned).length,groupsAtFire:describe(w)};
   try{record.action=(function(){ACT})();}catch(e){record.actionError=String(e);}
   de.setAttribute('data-gr-fire',JSON.stringify(record));
  };
  if(DELAY>0)host.setTimeout(go,DELAY);else go();
  return;
 }
},2);
return true;'''

ACTIONS = {
    'anchor-removed': ('recovered.length>=1&&anchor', 'w.gBrowser.removeTab(anchor);return {removed:true};'),
    'group-moved': ('w.gBrowser.tabGroups.length>=1',
        'const g=w.gBrowser.tabGroups[0];const before=g.id;const moved=host.gBrowser.adoptTabGroup(g,{tabIndex:host.gBrowser.tabs.length});'
        'return {groupIdBefore:before,groupIdAfter:moved&&moved.id,sameId:moved&&moved.id===before};'),
    'group-moved-after-title': ("w.gBrowser.tabGroups.length>=1&&w.gBrowser.tabGroups[0].name==='M1 synthetic recovery'", None),
    'group-moved-after-color': ("w.gBrowser.tabGroups.length>=1&&w.gBrowser.tabGroups[0].name==='M1 synthetic recovery'&&w.gBrowser.tabGroups[0].color==='gray'", None),
    'tab-pinned-before-grouping': ('recovered.length>=3&&w.gBrowser.tabGroups.length===0', None),
    'group-moved-delayed': ('w.gBrowser.tabGroups.length>=1', None),
    'tab-pinned': ('recovered.length>=1', 'const t=recovered[0];w.gBrowser.pinTab(t);return {pinned:t.pinned,panelId:t.linkedPanel};'),
    'anchor-navigated': ('recovered.length>=1&&anchor',
        'anchor.linkedBrowser.fixupAndLoadURIString("http://127.0.0.1:43119/anchor-navigated",{triggeringPrincipal:Services.scriptSecurityManager.getSystemPrincipal()});return {navigated:true,anchorPanel:anchor.linkedPanel};'),
}
READ_FIRE = '''for(const w of Services.wm.getEnumerator('navigator:browser')){const v=w.document.documentElement.getAttribute('data-gr-fire');if(v)return JSON.parse(v);}return null;'''


ACTIONS['group-moved-after-title'] = (ACTIONS['group-moved-after-title'][0], ACTIONS['group-moved'][1])
ACTIONS['group-moved-delayed'] = (ACTIONS['group-moved-delayed'][0], ACTIONS['group-moved'][1])
ACTIONS['group-moved-after-color'] = (ACTIONS['group-moved-after-color'][0], ACTIONS['group-moved'][1])
ACTIONS['tab-pinned-before-grouping'] = (ACTIONS['tab-pinned-before-grouping'][0], ACTIONS['tab-pinned'][1])


def watcher(stage, delay=0):
    condition, action = ACTIONS[stage]
    return WATCHER.replace('COND', condition, 1).replace('ACT', action, 1).replace('DELAY', str(int(delay)))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def project_preexisting(window, panels, group_ids):
    """The part of an old window that existed before the stage."""
    tabs = [tab for tab in window['tabs'] if tab['panelId'] in panels]
    groups = []
    for group in window['groups']:
        if group['id'] in group_ids:
            members = [panel for panel in group['tabs'] if panel in panels]
            groups.append({**group, 'tabs': members, 'distinctNativeTabCount': len(set(members))})
    return {'sentinel': window['sentinel'], 'tabs': tabs, 'groups': groups}


def analyze(stage, before, after, fire, ui, requests, expected):
    before_panels = {tab['panelId'] for window in before for tab in window['tabs']}
    before_groups = {group['id'] for window in before for group in window['groups']}
    old = [window for window in after if any(tab['panelId'] in before_panels for tab in window['tabs'])]
    new = [window for window in after if window not in old]
    extras = []  # tabs this stage added that did not exist before, per old window
    for window in old:
        for tab in window['tabs']:
            if tab['panelId'] not in before_panels:
                extras.append({'window': window['sentinel'] or 'initial', 'url': tab['url'], 'pinned': tab['pinned'], 'groupId': tab['groupId'],
                               'inPreexistingGroup': tab['groupId'] in before_groups})
    unchanged = [project_preexisting(window, before_panels, before_groups) for window in old] == [project_preexisting(window, before_panels, before_groups) for window in before]
    new_group_ids = {group['id'] for window in after for group in window['groups']} - before_groups
    located = []
    for window in after:
        for group in window['groups']:
            if group['id'] in new_group_ids:
                located.append({'window': window['sentinel'] or ('recovery' if window in new else 'initial'), 'id': group['id'], 'title': group['title'],
                                'color': group['color'], 'collapsed': group['collapsed'], 'tabs': len(group['tabs'])})
    recovered_tabs = [{'window': window['sentinel'] or ('recovery' if window in new else 'initial'), 'url': tab['url'], 'pinned': tab['pinned'],
                       'grouped': tab['groupId'] is not None, 'discarded': tab['discarded'], 'index': tab['index']}
                      for window in after for tab in window['tabs'] if tab['panelId'] not in before_panels and tab['url'] != 'about:blank']
    meta = expected['metadata']
    fired = bool(fire and fire.get('fired'))
    landed = {}
    if fired and fire.get('groupsAtFire'):
        group = fire['groupsAtFire'][0]
        landed = {'title': group['title'] == meta['title'], 'color': group['color'] == 'gray', 'collapsed': group['collapsed'] is True}
    if stage.startswith('group-moved'):
        hit = fired and bool(fire.get('groupsAtFire')) and not all(landed.values())
    elif stage == 'tab-pinned-before-grouping':
        hit = fired and fire['recoveredAtFire'] >= len(expected['selectedUrls']) and not fire.get('groupsAtFire')
    else:
        hit = fired and fire['recoveredAtFire'] < len(expected['selectedUrls'])
    result = {'stage': stage, 'fired': fired, 'hitWindow': hit, 'fire': fire,
              'ui': {key: ui.get(key) for key in ['status', 'settledStatus', 'heading', 'conflictNotice', 'rows', 'timeline']},
              'recoveryWindows': len(new), 'newGroups': located, 'recoveredTabsFinal': recovered_tabs, 'extrasInPreexistingWindows': extras,
              'preexistingStateUnchanged': unchanged, 'requestsDuringStage': requests}
    if stage.startswith('group-moved'):
        result['metadataAtFire'] = landed
        moved = [group for group in located if group['window'] != 'recovery']
        result['metadataInSentinelGroup'] = moved[0] if moved else None
        # A field counts as landing on the moved group only if it was NOT yet applied when the
        # harness moved the group and matches the plan afterwards. (adoptTabGroup copies label and
        # colour but not collapsed, so a collapsed=true here can only come from a later write.)
        final = moved[0] if moved else {}
        result['metadataLandedAfterMove'] = {
            'title': bool(moved) and landed.get('title') is False and final.get('title') == meta['title'],
            'color': bool(moved) and landed.get('color') is False and final.get('color') == 'gray',
            'collapsed': bool(moved) and landed.get('collapsed') is False and final.get('collapsed') is True}
        result['metadataLandedOnMovedGroup'] = any(result['metadataLandedAfterMove'].values())
        result['movedGroupExtrasOnlyRecoveredUrls'] = all(extra['url'] in expected['selectedUrls'] and not extra['inPreexistingGroup'] for extra in extras)
        result['extrasAreMovedGroupOnly'] = all(extra['window'] == 'sentinel-0' for extra in extras) and len(extras) == (len(expected['selectedUrls']) if extras else 0)
        result['preexistingStateUnchanged'] = unchanged
    elif stage.startswith('tab-pinned'):
        pinned_final = [tab for tab in recovered_tabs if tab['pinned']]
        result['pinnedAtEnd'] = len(pinned_final)
        result['recoveredGroupedAtEnd'] = [tab['grouped'] for tab in recovered_tabs]
    elif stage == 'anchor-navigated':
        result['serverSawAnchorRequest'] = any(item['path'] == '/anchor-navigated' for item in requests)
    elif stage == 'anchor-removed':
        creation = [(re.search(r'Creation: (.*?) · Location', row['text']) or [None, row['text']])[1] for row in ui.get('rows', [])]
        not_created = [text for text in creation if text != 'created']
        result['rowCreationText'] = creation
        result['rowsNotCreated'] = len(not_created)
        result['rowsNeverRequestedLabelled'] = bool(not_created) and all(text == NOT_ATTEMPTED for text in not_created)
        result['createdRowsMatchNativeTabs'] = creation.count('created') == len(recovered_tabs)
    checks = {'hitWindow': hit, 'preexistingStateUnchanged': unchanged}
    if stage in CHARACTERIZED:
        result['detectedAsConflict'] = ui.get('status') == 'conflicted'
        checks['preexistingStateUnchanged'] = unchanged and (result['extrasAreMovedGroupOnly'] if stage.startswith('group-moved') else not extras)
        result['verdict'] = ('hit; ' if hit else 'NOT hit; ') + ('detected (status conflicted)' if result['detectedAsConflict'] else f"NOT detected (status {ui.get('status')})")
    else:
        checks['reportedConflicted'] = ui.get('status') == 'conflicted' and bool(ui.get('conflictNotice'))
        if stage.startswith('group-moved'):
            checks['preexistingStateUnchanged'] = unchanged and result['extrasAreMovedGroupOnly']
        else:
            checks['preexistingStateUnchanged'] = unchanged and not extras
        if stage == 'anchor-removed':
            checks['recoveryWindowOnlyNewWindow'] = len(new) == 1
            checks['rowsNeverRequestedLabelled'] = result['rowsNeverRequestedLabelled']
            checks['createdRowsMatchNativeTabs'] = result['createdRowsMatchNativeTabs']
    result['checks'] = checks
    # A run that missed its window never counts as a conflict-check pass.
    result['outcome'] = 'not-hit' if not hit else ('pass' if all(checks.values()) else 'fail')
    if stage in CHARACTERIZED and hit:
        result['outcome'] = 'characterized-detected' if result['detectedAsConflict'] else 'characterized-undetected'
        if not checks['preexistingStateUnchanged']:
            result['outcome'] = 'fail'
    return result


def run_stage(args, stage, run_index, server_requests, manifest, fixture_path, expected, selected_keys):
    temporary = tempfile.TemporaryDirectory(prefix='group-rescue-interference-')
    process = connection = None
    entry = {'stage': stage, 'run': run_index}
    request_mark = len(server_requests)
    try:
        profile = pathlib.Path(temporary.name) / 'profile'
        profile.mkdir()
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        (profile / 'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in {**capture.PREFERENCES, 'marionette.port': port}.items()))
        with (args.output / f'firefox-{run_index}-{stage}.log').open('w') as log:
            process = subprocess.Popen([args.firefox, '--headless', '--no-remote', '--profile', str(profile), '--marionette',
                                        '--remote-allow-system-access', 'about:blank'], stdout=log, stderr=subprocess.STDOUT)
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError('Disposable Firefox exited; inspect the log')
                try:
                    connection = capture.Marionette(port)
                    break
                except (ConnectionRefusedError, TimeoutError):
                    time.sleep(.1)
            if connection is None:
                raise TimeoutError('Disposable Firefox did not start')
            caps = connection.call('WebDriver:NewSession', {'capabilities': {}})['capabilities']
            entry['browser'] = {key: caps[key] for key in ['browserVersion', 'moz:buildID']}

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

            context('chrome')
            if pathlib.Path(execute('return PathUtils.profileDir;')).resolve() != profile.resolve():
                raise RuntimeError('Refusing to operate on an unexpected profile')
            execute('''const done=arguments[arguments.length-1];(async()=>{const initial=Services.wm.getMostRecentWindow('navigator:browser');for(let i=0;i<2;i++){const w=initial.OpenBrowserWindow();const end=Date.now()+10000;while(!w.gBrowser?.tabs?.length){if(Date.now()>end)throw Error('Sentinel startup');await new Promise(r=>setTimeout(r,25));}w.document.documentElement.setAttribute('data-group-rescue-sentinel','sentinel-'+i);const b=w.gBrowser;const pinned=b.addTrustedTab('about:blank');b.pinTab(pinned);const tabs=[b.addTrustedTab('about:blank'),b.addTrustedTab('about:blank')];b.addTabGroup(tabs,{label:'Sentinel '+i,color:'blue'});}return true;})().then(done,e=>done({error:String(e)}));''', asynchronous=True)
            if len([window for window in native() if window['sentinel']]) != 2:
                raise RuntimeError('Both disposable sentinel windows must be present')
            context('chrome')
            installed = execute('''const done=arguments[arguments.length-1];(async()=>{const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');const file=Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);file.initWithPath(arguments[0]);const addon=await AddonManager.installTemporaryAddon(file);return {id:addon.id,url:ExtensionParent.GlobalManager.getExtension(addon.id).baseURI.spec};})().then(done,error=>done({error:String(error)}));''', [str(args.dist)], asynchronous=True)
            if installed.get('error'):
                raise RuntimeError(installed)
            context('content')
            connection.call('WebDriver:Navigate', {'url': installed['url'] + 'ui/index.html'})
            scenario('setup')
            element = connection.call('WebDriver:FindElement', {'using': 'css selector', 'value': '#file-input'})['value']
            element_id = element.get('element-6066-11e4-a52e-4f735466cecf', element.get('ELEMENT'))
            connection.call('WebDriver:ElementSendKeys', {'id': element_id, 'text': str(fixture_path)})
            entry['preview'] = scenario('preview')
            entry['selection'] = scenario('select', {'keys': selected_keys})
            before = native()
            context('chrome')
            delay = DELAYS_MS[(run_index - 1) % len(DELAYS_MS)] if stage == 'group-moved-delayed' else 0
            entry['delayMs'] = delay
            execute(watcher(stage, delay))
            ui = scenario('restore-observe', {'observeMs': args.observe_ms})
            context('chrome')
            fire = execute(READ_FIRE)
            after = native()
            requests = [item for item in server_requests[request_mark:] if item['path'] != '/favicon.ico']
            entry.update(analyze(stage, before, after, fire, ui, requests, expected))
            entry['nativeBefore'] = before
            entry['nativeAfter'] = after
    except Exception as error:
        entry['outcome'] = 'error'
        entry['error'] = str(error)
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
        temporary.cleanup()
    return entry


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--dist', type=pathlib.Path, default=ROOT / 'dist')
    parser.add_argument('--fixtures', type=pathlib.Path, default=ROOT / 'fixtures/m1')
    parser.add_argument('--output', type=pathlib.Path, required=True)
    parser.add_argument('--firefox', default='firefox')
    parser.add_argument('--runs', type=int, default=3)
    parser.add_argument('--stages', nargs='+', choices=STAGES + EXTRA_STAGES, default=STAGES)
    parser.add_argument('--observe-ms', type=int, default=1500)
    args = parser.parse_args()
    args.dist = args.dist.resolve()
    args.output = args.output.resolve()
    manifest = json.loads((args.dist / 'manifest.json').read_text())
    if manifest.get('permissions') != ['tabGroups']:
        parser.error('Production package must request exactly tabGroups')
    if (args.dist / 'test-bootstrap.mjs').exists() or (args.dist / 'ui/test-recovery.html').exists():
        parser.error('Refusing a production package containing test-only bootstrap files')
    for name in ['app/main.js', 'app/controller.js', 'session/worker.js', 'ui/index.js', 'ui/index.html']:
        if not (args.dist / name).exists():
            parser.error('Build the complete extension first; missing ' + name)
    args.output.mkdir(parents=True, exist_ok=True)
    if (args.output / 'results.json').exists():
        parser.error('Existing evidence is never overwritten; use a new output directory')
    fixture = (args.fixtures / 'saved-group.jsonlz4').resolve()
    expected = json.loads((args.fixtures / 'saved-group.expected.json').read_text())
    selected_keys = [expected['tabs'][i]['sourcePath'] for i in expected['selectedSourceOrdinals']]
    packaged_before = {str(path.relative_to(args.dist)): sha(path) for path in args.dist.rglob('*') if path.is_file()}
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append({'path': self.path, 'at': int(time.time() * 1000)})
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.end_headers()
            self.wfile.write(b'<!doctype html><title>Synthetic harness page</title>Test only')

        def log_message(self, *a):
            pass

    # Busy port: refuse (ThreadingHTTPServer raises) rather than touching another service.
    server = ThreadingHTTPServer(('127.0.0.1', 43119), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    report = {'schemaVersion': 1, 'runs': [], 'selectedUrls': expected['selectedUrls'],
              'evidenceBoundary': 'Shipped package, real UI click, fresh disposable Firefox profile per stage and run. Watchers poll every 2 ms from chrome; timing is racy by nature and each stage reports hitWindow. Characterizes the accepted detect-stop-report race; it does not prove prevention.'}
    try:
        for run_index in range(1, args.runs + 1):
            for stage in args.stages:
                entry = run_stage(args, stage, run_index, requests, manifest, fixture, expected, selected_keys)
                report['runs'].append(entry)
                print(f"run {run_index} {stage}: {entry.get('outcome')} hit={entry.get('hitWindow')} status={entry.get('ui', {}).get('status')} {entry.get('error', '')}", flush=True)
        summary = {}
        for stage in args.stages:
            entries = [e for e in report['runs'] if e['stage'] == stage]
            summary[stage] = {'runs': len(entries), 'hit': sum(1 for e in entries if e.get('hitWindow')),
                              'outcomes': [e.get('outcome') for e in entries], 'statuses': [e.get('ui', {}).get('status') for e in entries]}
        report['summary'] = summary
        report['packagedSha256'] = {str(path.relative_to(args.dist)): sha(path) for path in args.dist.rglob('*') if path.is_file()}
        report['productionPackageUnchanged'] = report['packagedSha256'] == packaged_before
        report['productionManifestPermissions'] = manifest['permissions']
        report['fixtureSha256'] = sha(fixture)
        report['harnessSha256'] = {path.name: sha(path) for path in [HERE / 'run-interference.py', HERE / 'interference-scenario.mjs']}
        report['passed'] = report['productionPackageUnchanged'] and all(e.get('outcome') in ('pass', 'not-hit', 'characterized-detected', 'characterized-undetected') for e in report['runs'])
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        (args.output / 'results.json').write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report.get('summary'), indent=2))
    return 0 if report.get('passed') else 1


if __name__ == '__main__':
    raise SystemExit(main())
