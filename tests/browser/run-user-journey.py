"""Real-Firefox user journey: lose groups the way a user can, let Firefox save by
itself, recover one with the packaged extension, then USE the recovered window.

Disposable profile, headless Firefox, synthetic loopback pages, ephemeral ports.
Never calls SessionSaver and never touches a real profile.
"""
import argparse, http.server, importlib.util, json, pathlib, shutil, socket, subprocess, tempfile, threading, time

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('capture', ROOT / 'tests/fixtures/capture-saved-group.py')
capture = importlib.util.module_from_spec(spec); spec.loader.exec_module(capture)

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--dist', type=pathlib.Path, default=ROOT / 'dist')
parser.add_argument('--output', type=pathlib.Path, required=True, help='Result JSON; never overwritten')
parser.add_argument('--firefox', default='firefox')
args = parser.parse_args()
if args.output.exists(): parser.error('Existing evidence is never overwritten')

requests = []
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        requests.append(self.path)
        body = f'<!doctype html><meta charset="utf-8"><title>Page {self.path[1:]}</title>Synthetic'.encode()
        self.send_response(200); self.send_header('Content-Type', 'text/html'); self.end_headers(); self.wfile.write(body)
    def log_message(self, *_): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{server.server_address[1]}'

report = {'schemaVersion': 1, 'boundary': 'Firefox internals create, lose and activate tabs through the functions the menus call; '
          'no OS-level mouse input. Session files are written by Firefox on its own schedule.', 'checks': {}}
def check(name, ok, detail=None):
    report['checks'][name] = {'passed': bool(ok), **({} if detail is None else {'detail': detail})}
    print('PASS' if ok else 'FAIL', name, '' if detail is None else json.dumps(detail)[:300], flush=True)

class Browser:
    """One Firefox process on a disposable profile; terminated only by its own PID."""
    def __init__(self, profile, log):
        with socket.socket() as s: s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
        prefs = {**capture.PREFERENCES, 'marionette.port': port}
        (profile / 'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k, v in prefs.items()))
        self.connection = None
        self.process = subprocess.Popen([args.firefox, '--headless', '--no-remote', '--profile', str(profile), '--marionette',
            '--remote-allow-system-access', 'about:blank'], stdout=log, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + 40
        while self.connection is None:
            try: self.connection = capture.Marionette(port)
            except OSError:
                if time.monotonic() > deadline or self.process.poll() is not None: self.stop(); raise
                time.sleep(.1)
        caps = self.connection.call('WebDriver:NewSession', {'capabilities': {}})['capabilities']
        report['browser'] = {'version': caps['browserVersion'], 'buildID': caps['moz:buildID']}
    def run(self, context, body, values=()):
        self.connection.call('Marionette:SetContext', {'value': context})
        result = self.connection.call('WebDriver:ExecuteAsyncScript', {'script':
            'const done=arguments[arguments.length-1];const sleep=ms=>new Promise(r=>setTimeout(r,ms));'
            'const until=async(f,what)=>{const end=Date.now()+15000;for(;;){const v=f();if(v)return v;if(Date.now()>end)throw Error("Timed out: "+what);await sleep(50);}};'
            '(async()=>{' + body + '})().then(v=>done({v:v??null}),e=>done({e:String(e)+"\\n"+e.stack}));',
            'args': list(values), 'newSandbox': True, 'sandbox': 'default'})['value']
        if 'e' in result: raise RuntimeError(result['e'])
        return result['v']
    def chrome(self, body, *values): return self.run('chrome', body, values)
    def page(self, body, *values): return self.run('content', body, values)
    def open_extension(self):
        base = self.chrome('''const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
          const {ExtensionParent}=ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
          const f=Cc['@mozilla.org/file/local;1'].createInstance(Ci.nsIFile);f.initWithPath(arguments[0]);
          const a=await AddonManager.installTemporaryAddon(f);const e=ExtensionParent.GlobalManager.getExtension(a.id);
          return {base:e.baseURI.spec,id:a.id,warnings:[...(e.warnings??[]),...(e.errors??[])].map(String)};''', str(args.dist.resolve()))
        report['package'] = {'id': base['id'], 'warnings': base['warnings']}; base = base['base']
        # Click the real toolbar action; it must open the extension's own page.
        opened = self.chrome('''const w=Services.wm.getMostRecentWindow('navigator:browser');const {CustomizableUI}=w;
          const id='group-rescue_riccardoori11-browser-action';
          CustomizableUI.addWidgetToArea(id,CustomizableUI.AREA_NAVBAR);
          const node=await until(()=>CustomizableUI.getWidget(id)?.forWindow(w)?.node,'toolbar action').catch(()=>null);
          if(!node)return {button:false};
          (node.querySelector('.unified-extensions-item-action-button')??node).click();
          const tab=await until(()=>[...w.gBrowser.tabs].find(t=>t.linkedBrowser.currentURI.spec===arguments[0]),'extension page').catch(()=>null);
          return {button:true,page:!!tab};'''.replace('arguments[0]', json.dumps(base + 'ui/index.html')))
        self.connection.call('Marionette:SetContext', {'value': 'content'})
        self.connection.call('WebDriver:Navigate', {'url': base + 'ui/index.html'})
        self.page("await until(()=>document.querySelector('#file-input'),'extension UI');")
        return opened
    def load(self, path):
        self.connection.call('Marionette:SetContext', {'value': 'content'})
        element = self.connection.call('WebDriver:FindElement', {'using': 'css selector', 'value': '#file-input'})['value']
        self.connection.call('WebDriver:ElementSendKeys', {'id': next(iter(element.values())), 'text': str(path)})
        return self.page('''await until(()=>document.querySelector('#preview-summary')?.textContent&&!document.querySelector('#file-input').disabled,'import');await sleep(300);
          return [...document.querySelectorAll('[data-testid=group-card]')].map(c=>({title:c.querySelector('h3').textContent,tabs:c.querySelectorAll('[data-testid=tab-row]').length,key:c.dataset.groupKey}));''')
    def stop(self):
        if self.connection: self.connection.socket.close()
        if self.process.poll() is None:
            self.process.terminate()
            try: self.process.wait(15)
            except subprocess.TimeoutExpired: self.process.kill(); self.process.wait()

STATUS = '''return {status:document.querySelector('[data-testid=operation-status]')?.dataset.status,heading:document.querySelector('[data-testid=operation-status]')?.textContent};'''
with tempfile.TemporaryDirectory(prefix='group-rescue-journey-') as directory:
    directory = pathlib.Path(directory); profile = directory / 'profile'; profile.mkdir()
    backups = profile / 'sessionstore-backups'; browser = None
    with (directory / 'firefox.log').open('w') as log:
        try:
            browser = Browser(profile, log)
            if pathlib.Path(browser.chrome('return PathUtils.profileDir;')).resolve() != profile.resolve(): raise RuntimeError('Unexpected profile')
            browser.chrome('''const w=Services.wm.getMostRecentWindow('navigator:browser');const base=arguments[0];
              const make=async(w,name,color)=>{const b=w.gBrowser;const tabs=[1,2,3].map(i=>b.addTrustedTab(base+'/'+name.replaceAll(' ','-')+'-'+i));
                await until(()=>tabs.every(t=>t.linkedBrowser.currentURI.spec!=='about:blank'&&!t.hasAttribute('busy')&&t.label.startsWith('Page')),'pages');b.addTabGroup(tabs,{label:name,color});};
              for(const [n,c] of [['Still open','blue'],['Saved and closed','green'],['Deleted','orange'],['Ungrouped','pink'],['Closed one by one','red']])await make(w,n,c);
              const other=w.OpenBrowserWindow();await until(()=>other.gBrowser?.tabs?.length&&other.gBrowserInit?.delayedStartupFinished,'second window');await make(other,'Window closed','purple');''', BASE)
            # Everything above must reach session state before it is lost, as in normal use.
            created = time.time()
            def natural_save(after):
                file = backups / 'recovery.jsonlz4'; deadline = time.time() + 60
                while not file.exists() or file.stat().st_mtime <= after:
                    if time.time() > deadline: raise TimeoutError('Firefox did not save its session')
                    time.sleep(.25)
                return round(file.stat().st_mtime - after, 1)
            report['secondsUntilNaturalSave'] = [natural_save(created)]
            before = directory / 'before.jsonlz4'; shutil.copyfile(backups / 'recovery.jsonlz4', before)
            browser.chrome('''const all=[...Services.wm.getEnumerator('navigator:browser')];const find=n=>{for(const w of all)for(const g of w.gBrowser.tabGroups)if(g.name===n)return [w,g];throw Error(n)};
              find('Saved and closed')[1].saveAndClose({isUserTriggered:true});
              {const [w,g]=find('Deleted');await w.gBrowser.removeTabGroup(g,{isUserTriggered:true});}
              find('Ungrouped')[1].ungroupTabs({isUserTriggered:true});
              {const [w,g]=find('Closed one by one');for(const t of [...g.tabs]){w.gBrowser.removeTab(t,{animate:false});await sleep(100);}}
              find('Window closed')[0].BrowserCommands.tryToCloseWindow();await sleep(1000);''')
            report['secondsUntilNaturalSave'].append(natural_save(time.time()))
            after = directory / 'after.jsonlz4'; shutil.copyfile(backups / 'recovery.jsonlz4', after)

            report['toolbarAction'] = browser.open_extension()
            check('toolbar button opens the extension page', report['toolbarAction'] == {'button': True, 'page': True}, report['toolbarAction'])
            check('package has its permanent ID and loads without manifest warnings', report['package'] == {'id': 'group-rescue@riccardoori11', 'warnings': []}, report['package'])
            names = lambda groups: sorted(g['title'] for g in groups)
            listed = browser.load(before)
            check('backup saved before the loss lists all six groups', names(listed) == sorted(['Still open', 'Saved and closed', 'Deleted', 'Ungrouped', 'Closed one by one', 'Window closed']), listed)
            listed = browser.load(after)
            report['listedAfterLoss'] = listed
            check('backup saved after the loss lists open, saved, deleted and closed-window groups',
                  {'Still open', 'Saved and closed', 'Deleted', 'Window closed'} <= set(names(listed)), listed)

            check('each lost group is listed once', len(names(listed)) == len(set(names(listed))), names(listed))
            closed = [g for g in listed if '_closedTabs' in g['key'] or g['key'].endswith('::closed-tabs')]
            check('tabs closed one by one are recovered as a group', [g['tabs'] for g in closed] == [3], closed)

            browser.page('''const card=()=>[...document.querySelectorAll('[data-testid=group-card]')].find(c=>c.querySelector('h3').textContent==='Deleted');
              card().querySelector('[data-testid=group-select]').click();await sleep(200);document.querySelector('#restore-button').click();
              await until(()=>{const s=document.querySelector('[data-testid=operation-status]')?.dataset.status;return s&&s!=='running'},'restore');await sleep(500);''')
            check('restore reports complete', browser.page(STATUS)['status'] == 'complete', browser.page(STATUS))
            RESTORED = "const w=[...Services.wm.getEnumerator('navigator:browser')].find(w=>[...w.gBrowser.tabGroups].some(g=>g.name==='Deleted'));const g=[...w.gBrowser.tabGroups].find(g=>g.name==='Deleted');"
            tabs = browser.chrome(RESTORED + 'return {color:g.color,tabs:g.tabs.map(t=>({label:t.label,url:t.linkedBrowser.currentURI.spec,loaded:!!t.linkedPanel}))};')
            report['restored'] = tabs
            check('native group has its color, order and unloaded tabs', tabs['color'] == 'orange' and [t['url'] for t in tabs['tabs']] == [f'{BASE}/Deleted-{i}' for i in (1, 2, 3)] and not any(t['loaded'] for t in tabs['tabs']), tabs)
            check('unloaded tabs show their saved titles', [t['label'] for t in tabs['tabs']] == [f'Page Deleted-{i}' for i in (1, 2, 3)], [t['label'] for t in tabs['tabs']])
            browser.chrome(RESTORED + 'w.gBrowser.selectedTab=g.tabs[0];await sleep(1000);')
            check('still complete after opening a restored tab', browser.page(STATUS)['status'] == 'complete', browser.page(STATUS))
            browser.chrome(RESTORED + "w.gBrowser.removeTab([...w.gBrowser.tabs].find(t=>!t.group));await sleep(700);")
            check('still complete after closing the blank tab', browser.page(STATUS)['status'] == 'complete', browser.page(STATUS))
            # Retry inserts into an existing group of another window from this page.
            retry = browser.page('''const p=window.wrappedJSObject;const o=v=>p.JSON.parse(JSON.stringify(v));const api=p.browser;
              const w=await api.windows.create(o({url:'about:blank',focused:false}));const mk=i=>api.tabs.create(o({windowId:w.id,index:i,url:arguments[0]+'/Retry-'+i,active:false,discarded:true}));
              const a=await mk(1),b=await mk(2);const g=await api.tabs.group(o({tabIds:[a.id],createProperties:{windowId:w.id}}));
              const same=await api.tabs.group(o({tabIds:[b.id],groupId:g}));const members=[...await api.tabs.query(o({}))].filter(t=>t.groupId===g);
              return {same:same===g,members:members.length,windows:members.every(t=>t.windowId===w.id)};'''.replace('arguments[0]', json.dumps(BASE)))
            check('extension page can add a retried tab to a group in another window', retry == {'same': True, 'members': 2, 'windows': True}, retry)

            browser.chrome("Services.tm.dispatchToMainThread(()=>Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit));")
            browser.process.wait(30); browser.stop()
            browser = Browser(profile, log)
            # Firefox creates this file with the new session's first save, not at quit.
            deadline = time.time() + 60; restarted = time.time()
            while not (backups / 'previous.jsonlz4').exists():
                if time.time() > deadline: raise TimeoutError('previous.jsonlz4 never appeared')
                time.sleep(.25)
            report['secondsUntilPreviousBackup'] = round(time.time() - restarted, 1)
            previous = directory / 'previous.jsonlz4'; shutil.copyfile(backups / 'previous.jsonlz4', previous)
            browser.open_extension(); listed = browser.load(previous)
            report['listedAfterRestart'] = listed
            check('after quit and restart, previous.jsonlz4 still lists the saved and open groups', {'Still open', 'Saved and closed'} <= set(names(listed)), listed)
        finally:
            if browser: browser.stop()
            server.shutdown()
            report['passed'] = sum(c['passed'] for c in report['checks'].values()); report['failed'] = len(report['checks']) - report['passed']
            args.output.write_text(json.dumps(report, indent=2).replace(BASE, 'http://127.0.0.1:PORT') + '\n')
raise SystemExit(1 if report['failed'] else 0)
