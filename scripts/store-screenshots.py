"""Store screenshots of the built extension: disposable headless Firefox, invented data."""
import base64, importlib.util, json, pathlib, socket, subprocess, tempfile, time
ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('capture', ROOT / 'tests/fixtures/capture-saved-group.py')
capture = importlib.util.module_from_spec(spec); spec.loader.exec_module(capture)
tab = lambda title, path: {'state': {'entries': [{'url': 'https://example.com/' + path, 'title': title}], 'index': 1}}
groups = [('Trip planning', 'orange', ['Flights to Lisbon', 'Hotel in Alfama', 'Walking map', 'Packing list']),
          ('Recipes', 'green', ['Lemon risotto', 'Sourdough starter guide', 'Weeknight curry'])]
session = {'version': ['sessionrestore', 1], 'windows': [], 'savedGroups': [
    {'id': str(i), 'name': n, 'color': c, 'collapsed': False, 'tabs': [tab(t, t.lower().replace(' ', '-')) for t in tabs]}
    for i, (n, c, tabs) in enumerate(groups)]}
with tempfile.TemporaryDirectory(prefix='group-rescue-shots-') as d:
    d = pathlib.Path(d); profile = d / 'profile'; profile.mkdir()
    backup = d / 'backup-copy.json'; backup.write_text(json.dumps(session))
    with socket.socket() as s: s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
    prefs = {**capture.PREFERENCES, 'marionette.port': port, 'layout.css.prefers-color-scheme.content-override': 1}
    (profile / 'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in prefs.items()))
    process = subprocess.Popen(['firefox', '--headless', '--no-remote', '--profile', str(profile), '--marionette',
        '--remote-allow-system-access', 'about:blank'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        m = None; end = time.monotonic() + 40
        while m is None:
            try: m = capture.Marionette(port)
            except OSError:
                if time.monotonic() > end: raise
                time.sleep(.1)
        m.call('WebDriver:NewSession', {'capabilities': {}})
        m.call('WebDriver:SetWindowRect', {'width': 1280, 'height': 800})
        def run(context, body):
            m.call('Marionette:SetContext', {'value': context})
            r = m.call('WebDriver:ExecuteAsyncScript', {'script': 'const done=arguments[arguments.length-1];const sleep=t=>new Promise(r=>setTimeout(r,t));(async()=>{' + body + '})().then(v=>done({v:v??null}),e=>done({e:String(e)}));', 'args': [], 'newSandbox': True, 'sandbox': 'default'})['value']
            if 'e' in r: raise RuntimeError(r['e'])
            return r['v']
        def shot(name, context='content'):
            m.call('Marionette:SetContext', {'value': context})
            data = m.call('WebDriver:TakeScreenshot', {'full': False})['value']
            (ROOT / 'docs/images' / name).write_bytes(base64.b64decode(data))
        base = run('chrome', "const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');const f=Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);f.initWithPath(" + json.dumps(str(ROOT / 'dist')) + ");const a=await AddonManager.installTemporaryAddon(f);return ExtensionParent.GlobalManager.getExtension(a.id).baseURI.spec;")
        m.call('Marionette:SetContext', {'value': 'content'}); m.call('WebDriver:Navigate', {'url': base + 'ui/index.html'}); time.sleep(1)
        shot('1-choose-backup.png')
        e = m.call('WebDriver:FindElement', {'using': 'css selector', 'value': '#file-input'})['value']
        m.call('WebDriver:ElementSendKeys', {'id': next(iter(e.values())), 'text': str(backup)}); time.sleep(1.5)
        run('content', "document.querySelector('[data-testid=group-select]').click();await sleep(300);document.querySelector('.preview-section').scrollIntoView();await sleep(300);")
        shot('2-choose-tabs.png')
        run('content', "document.querySelector('#restore-button').click();for(let i=0;i<100;i++){await sleep(100);if(document.querySelector('[data-testid=operation-status]')?.dataset.status==='complete')break;}document.querySelector('#recovery-result').scrollIntoView();await sleep(300);")
        print('status', run('content', "return document.querySelector('[data-testid=operation-status]').dataset.status;"))
        shot('3-recovered.png')
    finally:
        process.terminate(); process.wait(15)
