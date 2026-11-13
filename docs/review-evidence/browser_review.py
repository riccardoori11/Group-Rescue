import json, pathlib, time, threading, sys
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from marionette_probe import Marionette

ROOT=pathlib.Path('/tmp/group-rescue-review')
if '--finish' in sys.argv:
    m=Marionette()
    try:
        m.call('WebDriver:NewSession',{'capabilities':{}})
        m.call('Marionette:SetContext',{'value':'chrome'})
        final=m.call('WebDriver:ExecuteAsyncScript',{'script':'''const done=arguments[arguments.length-1];(async()=>{const {SessionSaver}=ChromeUtils.importESModule("resource:///modules/sessionstore/SessionSaver.sys.mjs");const {SessionStore}=ChromeUtils.importESModule("resource:///modules/sessionstore/SessionStore.sys.mjs");const w=Array.from(Services.wm.getEnumerator("navigator:browser")).find(w=>w.gBrowser.tabs.length>1);w.gBrowser.selectedTab=Array.from(w.gBrowser.tabs).find(t=>t!==w.gBrowser.selectedTab);await new Promise(r=>setTimeout(r,200));await SessionSaver.run();const path=PathUtils.join(PathUtils.profileDir,"sessionstore-backups","recovery.jsonlz4");await IOUtils.copy(path,"/tmp/group-rescue-review/firefox147-closed-window-after-interaction.jsonlz4");const s=await IOUtils.readJSON(path,{decompress:true});await IOUtils.writeUTF8("/tmp/group-rescue-review/firefox147-closed-window-after-interaction.decoded.json",JSON.stringify(s));const tab=t=>({keys:Object.keys(t),stateKeys:t.state?Object.keys(t.state):[]});const group=g=>({id:g.id,name:g.name,tabs:g.tabs?.map(tab),matchingWindowTabs:(s._closedWindows?.[0]?.tabs||[]).filter(t=>t.groupId===g.id).length});return {version:s.version,closedWindows:(s._closedWindows||[]).map(w=>({closedId:w.closedId,groups:(w.groups||[]).map(group),closedGroups:(w.closedGroups||[]).map(group)})),savedGroupIds:(s.savedGroups||[]).map(g=>g.id),appVersion:Services.appinfo.version,build:Services.appinfo.appBuildID};})().then(done,e=>done({error:String(e),stack:e.stack}));''','args':[],'newSandbox':True,'sandbox':'default'})
        (ROOT/'final-capture-results.json').write_text(json.dumps(final,indent=2))
        print(json.dumps(final))
        m.call('Marionette:Quit',{'flags':['eAttemptQuit']})
    finally:
        m.s.close()
    sys.exit(0)
requests=[]
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        requests.append({'path':self.path,'at':int(time.time()*1000)})
        self.send_response(200); self.send_header('Content-Type','text/html'); self.end_headers()
        self.wfile.write(b'<!doctype html><title>Synthetic recovery probe</title>Probe')
    def log_message(self,*a): pass

server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
port=server.server_port
ext=ROOT/'extension';ext.mkdir(exist_ok=True)
(ext/'manifest.json').write_text(json.dumps({'manifest_version':2,'name':'Independent Group Rescue review','version':'0.0.1','permissions':['tabGroups'],'browser_specific_settings':{'gecko':{'id':'independent-group-review@example.invalid'}},'background':{'scripts':['background.js']}}))
(ext/'background.js').write_text((ROOT/'background.template.js').read_text().replace('__PORT__',str(port)))
(ext/'result.html').write_text('<!doctype html><title>Independent review result</title>')
m=Marionette()
try:
    run_start=int(time.time()*1000)
    capabilities=m.call('WebDriver:NewSession',{'capabilities':{}})
    m.call('Marionette:SetContext',{'value':'chrome'})
    print('CAPABILITIES',json.dumps(capabilities))
    install=m.call('WebDriver:ExecuteAsyncScript',{'script':'''const done=arguments[arguments.length-1];(async()=>{let {AddonManager}=ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");let file=Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);file.initWithPath(arguments[0]);let addon=await AddonManager.installTemporaryAddon(file);return {id:addon.id};})().then(done,e=>done({error:String(e),stack:e.stack}));''','args':[str(ext)],'newSandbox':True,'sandbox':'default'})
    print('INSTALL',json.dumps(install))
    result=None
    for attempt in range(100):
        found=m.execute('''let results=[];for(let w of Services.wm.getEnumerator("navigator:browser")){for(let t of w.gBrowser.tabs){let url=t.linkedBrowser.currentURI.spec;if(url.includes("/result.html#")){let r=JSON.parse(decodeURIComponent(url.split("#")[1]));if(r.started>=arguments[0])results.push(r);}}}return results.sort((a,b)=>b.started-a.started)[0]||null;''',[run_start])['value']
        if found is not None: result=found;break
        time.sleep(.1)
    output={'capabilities':capabilities,'result':result,'networkRequests':requests}
    (ROOT/'browser-results.json').write_text(json.dumps(output,indent=2))
    print('RESULT',json.dumps(output))
    capture=m.call('WebDriver:ExecuteAsyncScript',{'script':'''const done=arguments[arguments.length-1];(async()=>{const {SessionStore}=ChromeUtils.importESModule("resource:///modules/sessionstore/SessionStore.sys.mjs");const {SessionSaver}=ChromeUtils.importESModule("resource:///modules/sessionstore/SessionSaver.sys.mjs");let state=SessionStore.getBrowserState();await IOUtils.writeUTF8("/tmp/group-rescue-review/firefox147-open-state.json",state);await SessionSaver.run();let path=PathUtils.join(PathUtils.profileDir,"sessionstore-backups","recovery.jsonlz4");await IOUtils.copy(path,"/tmp/group-rescue-review/firefox147-recovery.jsonlz4");let bytes=await IOUtils.read(path);let decoded=await IOUtils.readJSON(path,{decompress:true});return {path,header:Array.from(bytes.slice(0,12)),version:decoded.version,windows:decoded.windows.length,groups:decoded.windows.flatMap(w=>w.groups||[]),savedGroups:decoded.savedGroups,methods:typeof Services.wm.getMostRecentWindow("navigator:browser").gBrowser.saveAndCloseTabGroup};})().then(done,e=>done({error:String(e),stack:e.stack}));''','args':[],'newSandbox':True,'sandbox':'default'})
    (ROOT/'capture-results.json').write_text(json.dumps(capture,indent=2))
    print('CAPTURE',json.dumps(capture))
    native=m.call('WebDriver:ExecuteAsyncScript',{'script':(ROOT/'capture-native.js').read_text(),'args':[],'newSandbox':True,'sandbox':'default'})
    (ROOT/'native-capture-results.json').write_text(json.dumps(native,indent=2))
    print('NATIVE',json.dumps(native))
finally:
    m.call('WebDriver:DeleteSession')
    server.shutdown()
