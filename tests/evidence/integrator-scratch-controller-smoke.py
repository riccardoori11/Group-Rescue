import importlib.util, pathlib, tempfile, socket, subprocess, json, time, shutil, threading, hashlib
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

spec=importlib.util.spec_from_file_location('capture', '/home/riccardo/project/.worktrees/test_engineer/tests/fixtures/capture-saved-group.py')
capture=importlib.util.module_from_spec(spec)
spec.loader.exec_module(capture)
requests=[]
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        requests.append({'path':self.path,'at':time.time()})
        self.send_response(200)
        self.send_header('Content-Type','text/html')
        self.end_headers()
        self.wfile.write(b'<!doctype html><title>Synthetic controller smoke</title>Smoke')
    def log_message(self,*args): pass

server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
root=pathlib.Path(tempfile.mkdtemp(prefix='group-rescue-controller-'))
profile=root/'profile'
profile.mkdir()
ext=root/'extension'
ext.mkdir()
with socket.socket() as reservation:
    reservation.bind(('127.0.0.1',0))
    port=reservation.getsockname()[1]
prefs={**capture.PREFERENCES,'marionette.port':port}
(profile/'user.js').write_text(''.join(f'user_pref({json.dumps(k)}, {json.dumps(v)});\n' for k,v in prefs.items()))
dist=pathlib.Path('/home/riccardo/project/.worktrees/firefox_integrator/dist')
shutil.copytree(dist/'restore',ext/'restore')
shutil.copytree(dist/'types',ext/'types')
(ext/'manifest.json').write_text(json.dumps({'manifest_version':2,'name':'Group Rescue controller smoke','version':'0.0.1',
    'permissions':['tabGroups'],'browser_specific_settings':{'gecko':{'id':'controller-smoke@example.invalid'}},
    'background':{'page':'background.html'}}))
(ext/'background.html').write_text('<!doctype html><script type="module" src="smoke.mjs"></script>')
(ext/'result.html').write_text('<!doctype html><title>Synthetic controller result</title>')
(ext/'smoke.mjs').write_text(pathlib.Path('/tmp/group-rescue-controller-smoke.mjs').read_text().replace('__PORT__',str(server.server_port)))
log=(root/'firefox.log').open('w+')
process=subprocess.Popen(['firefox','--headless','--no-remote','--profile',str(profile),'--marionette','--remote-allow-system-access','about:blank'],stdout=log,stderr=subprocess.STDOUT)
connection=None
print('ARTIFACTS',root,flush=True)
try:
    deadline=time.monotonic()+30
    while time.monotonic()<deadline:
        if process.poll() is not None: raise RuntimeError((root/'firefox.log').read_text())
        try:
            connection=capture.Marionette(port)
            break
        except (ConnectionRefusedError,TimeoutError): time.sleep(.1)
    if connection is None: raise RuntimeError('Firefox startup timeout')
    capabilities=connection.call('WebDriver:NewSession',{'capabilities':{}})
    connection.call('Marionette:SetContext',{'value':'chrome'})
    def execute(script,args=[]):
        return connection.call('WebDriver:ExecuteScript',{'script':script,'args':args,'newSandbox':True,'sandbox':'default'})['value']
    observed=execute('return PathUtils.profileDir;')
    if pathlib.Path(observed).resolve()!=profile.resolve(): raise RuntimeError('Unexpected profile')
    install=connection.call('WebDriver:ExecuteAsyncScript',{'script':'''const done=arguments[arguments.length-1];(async()=>{const {AddonManager}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");const file=Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);file.initWithPath(arguments[0]);const addon=await AddonManager.installTemporaryAddon(file);return {id:addon.id};})().then(done,e=>done({error:String(e)}));''','args':[str(ext)],'newSandbox':True,'sandbox':'default'})
    result=None
    deadline=time.monotonic()+45
    while time.monotonic()<deadline:
        result=execute('''for(const w of Services.wm.getEnumerator("navigator:browser")){for(const t of w.gBrowser.tabs){const u=t.linkedBrowser.currentURI.spec;if(u.includes("/result.html#")) return JSON.parse(decodeURIComponent(u.split("#")[1]));}}return null;''')
        if result is not None: break
        time.sleep(.1)
    output={'capabilities':capabilities,'install':install,'result':result,'networkRequests':requests,
        'manifest':json.loads((ext/'manifest.json').read_text()),'preferences':prefs,
        'sourceHashes':{str(p.relative_to(ext)):hashlib.sha256(p.read_bytes()).hexdigest() for p in (ext/'restore').glob('*.js')}}
    (root/'results.json').write_text(json.dumps(output,indent=2))
    print(json.dumps({'artifacts':str(root),'result':result,'requests':requests},indent=2),flush=True)
    if result is None or result.get('error'): raise RuntimeError('Controller smoke failed or timed out')
finally:
    if connection: connection.socket.close()
    if process.poll() is None:
        process.terminate()
        try: process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=10)
    server.shutdown()
    log.close()
