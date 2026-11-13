import {restoreProbe} from '/home/riccardo/project/experiments/native-group/restore.mjs';

for (const stage of ['final-create','window-create']) {
  const controller=new AbortController(); const calls=[];
  const api={windows:{create:async()=>{calls.push('window');if(stage==='window-create')controller.abort();return {id:5,tabs:[{id:1}]};}},tabs:{create:async()=>{calls.push('tab');controller.abort();return {id:2};},group:async()=>{calls.push('group');return 3;}},tabGroups:{update:async()=>{calls.push('metadata');}}};
  const result=await restoreProbe(api,['https://example.invalid/'],{},controller.signal);
  console.log(JSON.stringify({stage,signalAborted:controller.signal.aborted,calls,result}));
}
{
  const calls=[];
  const api={windows:{create:async()=>({id:5,tabs:[{id:1}]})},tabs:{create:async()=>{calls.push('tab');throw new Error('Invalid window ID: 5');},group:async()=>{calls.push('group');return 3;}},tabGroups:{update:async()=>{}}};
  const result=await restoreProbe(api,Array(3).fill('https://example.invalid/'),{});
  console.log(JSON.stringify({stage:'closed-destination',calls,result}));
}
