const done=arguments[arguments.length-1];
(async()=>{
  const {SessionStore}=ChromeUtils.importESModule('resource:///modules/sessionstore/SessionStore.sys.mjs');
  const {SessionSaver}=ChromeUtils.importESModule('resource:///modules/sessionstore/SessionSaver.sys.mjs');
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const groups=Array.from(Services.wm.getEnumerator('navigator:browser')).flatMap(w=>w.gBrowser.tabGroups).filter(g=>g.name==='Independent review').sort((a,b)=>a.id.localeCompare(b.id));
  if(groups.length<2)throw new Error('Need independent review groups in distinct synthetic windows');
  const saved=groups[0],closed=groups.at(-1),closingWindow=closed.ownerGlobal;
  SessionStore.addSavedTabGroup(saved);
  await saved.ownerGlobal.gBrowser.removeTabGroup(saved,{skipPermitUnload:true});
  await closingWindow.gBrowser.removeTabGroup(closed,{skipPermitUnload:true});
  await wait(250);
  const summaries=[];
  async function capture(label){
    await SessionSaver.run();
    const path=PathUtils.join(PathUtils.profileDir,'sessionstore-backups','recovery.jsonlz4');
    await IOUtils.copy(path,'/tmp/group-rescue-review/'+label+'.jsonlz4');
    const s=await IOUtils.readJSON(path,{decompress:true});
    await IOUtils.writeUTF8('/tmp/group-rescue-review/'+label+'.decoded.json',JSON.stringify(s));
    const summarizeGroup=g=>({id:g.id,name:g.name,color:g.color,tabCount:g.tabs?.length,firstTabKeys:g.tabs?.[0]?Object.keys(g.tabs[0]):[],stateKeys:g.tabs?.[0]?.state?Object.keys(g.tabs[0].state):[]});
    summaries.push({label,version:s.version,savedGroups:(s.savedGroups||[]).map(summarizeGroup),windows:s.windows.map(w=>({groups:(w.groups||[]).map(summarizeGroup),closedGroups:(w.closedGroups||[]).map(summarizeGroup)})),closedWindows:(s._closedWindows||[]).map(w=>({groups:(w.groups||[]).map(summarizeGroup),closedGroups:(w.closedGroups||[]).map(summarizeGroup)}))});
  }
  await capture('firefox147-saved-and-closed');
  closingWindow.close();
  await wait(300);
  await capture('firefox147-closed-window');
  return {source:Services.appinfo.sourceURL,version:Services.appinfo.version,build:Services.appinfo.appBuildID,savedId:saved.id,closedId:closed.id,summaries};
})().then(done,e=>done({error:String(e),stack:e.stack}));
