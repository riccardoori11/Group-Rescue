globalThis.reviewPromise = (async () => {
  const r = {permission: 'tabGroups only', started: Date.now()};
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const snap = tabs => tabs.map(({id,windowId,index,active,pinned,groupId,discarded}) => ({id,windowId,index,active,pinned,groupId,discarded})).sort((a,b)=>a.id-b.id);
  let windowId;
  try {
    const s1 = await browser.windows.create({url:'about:blank',type:'normal',incognito:false});
    const s2 = await browser.windows.create({url:'about:blank',type:'normal',incognito:false});
    const pinned = await browser.tabs.create({windowId:s1.id,url:'about:blank',pinned:true,active:false});
    const st = await browser.tabs.create({windowId:s2.id,url:'about:blank',active:false});
    await browser.tabs.group({createProperties:{windowId:s2.id},tabIds:[st.id]});
    const before = await browser.tabs.query({});
    r.before = snap(before);
    r.focusBefore = (await browser.windows.getLastFocused()).id;
    const dest=await browser.windows.create({url:'about:blank',type:'normal',incognito:false,focused:false});
    windowId=dest.id; r.windowId=windowId;r.anchorId=dest.tabs[0].id;
    r.focusAfterCreate = (await browser.windows.getLastFocused()).id;
    r.created=[];
    for(const [i,path] of ['a','b','a'].entries()) {
      r.created.push(await browser.tabs.create({windowId,index:i+1,url:'http://127.0.0.1:__PORT__/'+path,title:'Probe '+(i+1),discarded:true,active:false}));
    }
    r.groupId=await browser.tabs.group({createProperties:{windowId},tabIds:r.created.map(t=>t.id)});
    r.group=await browser.tabGroups.update(r.groupId,{title:'Independent review',color:'grey',collapsed:true});
    r.beforeActivation=snap(await browser.tabs.query({windowId}));
    r.unrelatedAfter=snap((await browser.tabs.query({})).filter(t=>before.some(b=>b.id===t.id)));
    r.unrelatedUnchanged=JSON.stringify(r.before)===JSON.stringify(r.unrelatedAfter);
    r.colors=[];
    for(const color of ['blue','cyan','grey','green','orange','pink','purple','red','yellow']) {
      r.colors.push(await browser.tabGroups.update(r.groupId,{color,title:''}));
    }
    await browser.tabGroups.update(r.groupId,{color:'grey',title:'Independent review'});
    r.invalidCreates=[];
    for(const options of [{active:true},{pinned:true},{url:'about:blank'}]) {
      try {let t=await browser.tabs.create({windowId,url:'http://127.0.0.1:__PORT__/invalid',active:false,discarded:true,...options});r.invalidCreates.push({options,unexpectedSuccess:t});}
      catch(e){r.invalidCreates.push({options,error:String(e)});}
    }
    const extra=await browser.tabs.create({windowId,url:'http://127.0.0.1:__PORT__/retry',active:false,discarded:true});
    r.extraId=extra.id;
    await browser.windows.update(s1.id,{focused:true});
    await wait(250);
    r.focusForRetry=(await browser.windows.getLastFocused()).id;
    r.currentForRetry=(await browser.windows.getCurrent()).id;
    try {r.existingRetry=await browser.tabs.group({groupId:r.groupId,tabIds:[extra.id]});}
    catch(e){r.existingRetryError=String(e);}
    await wait(750);
    r.activationAt=Date.now();
    await browser.tabs.update(r.created[0].id,{active:true});
    await wait(750);
    r.afterActivation=snap(await browser.tabs.query({windowId}));
    r.activeCollapsedGroup=await browser.tabGroups.get(r.groupId);
    const stale=await browser.tabs.create({windowId,url:'http://127.0.0.1:__PORT__/stale',active:false,discarded:true});
    r.ownershipBeforeMove=await browser.tabs.get(stale.id);
    await browser.tabs.move(stale.id,{windowId:s1.id,index:-1});
    r.ownershipAfterMove=await browser.tabs.get(stale.id);
    r.staleGroupId=await browser.tabs.group({createProperties:{windowId},tabIds:[stale.id]});
    r.ownershipAfterStaleGroup=await browser.tabs.get(stale.id);
    r.completed=Date.now();
  } catch(e){r.error=String(e);r.stack=e.stack;}
  await browser.tabs.create({windowId,url:browser.runtime.getURL('result.html')+'#'+encodeURIComponent(JSON.stringify(r)),active:false});
  return r;
})();
