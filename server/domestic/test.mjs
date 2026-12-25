import {start} from './server.mjs';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=mkdtempSync(join(tmpdir(),'fxc-test-'));
const realFetch=globalThis.fetch;
const key='mock-key-no-external-requests';
let upstream=0;
globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://api.deepseek.com/chat/completions');
  assert.equal(options.headers.Authorization,'Bearer '+key);
  const photo=JSON.parse(options.body).messages[0].role==='user';
  upstream++;
  return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(photo?{observations:[],photoRooms:[]}:{answer:'检查水龙头。',citations:[]})}}]});
};
let server;
try {
 const open=async()=>{server=start({key,database:join(dir,'quota.sqlite'),port:0});await once(server,'listening');return 'http://127.0.0.1:'+server.address().port;};
 let base=await open();
 const headers={'content-type':'application/json','x-fxc-app':'android/1.1.2','x-fxc-client':'a'.repeat(64)};
 const q={version:1,requestId:'req1',consent:{policy:'v1',parts:['question']},question:'看房要注意什么？'};
 const photo={photos:[{id:'p1',mimeType:'image/jpeg',data:'/9j/'+'A'.repeat(64)}]};
 const post=(route,body,h=headers)=>realFetch(base+'/api/'+route,{method:'POST',headers:h,body:JSON.stringify(body)});
 assert.equal((await (await realFetch(base)).json()).dailyLimit,50);
 assert.equal((await post('assistant',q,{})).status,403);
 assert.equal((await post('assistant',{})).status,400);
 assert.equal((await post('photo-observations',photo)).status,200);
 const results=await Promise.all(Array.from({length:54},()=>post('assistant',q)));
 assert.equal(results.filter(x=>x.status===200).length,49);
 assert.equal(results.filter(x=>x.status===429).length,5);
 await new Promise(r=>server.close(r)); server=undefined;
 base=await open();
 const capped=await post('assistant',q);assert.equal(capped.status,429);
 assert.equal((await capped.json()).code,'DAILY_LIMIT');
 assert.equal((await post('assistant',q,{...headers,'x-fxc-client':'b'.repeat(64)})).status,200);
 assert.equal(upstream,51);
 console.log('PASS: HTTP, shared daily quota, 51st rejected, persistence after restart, independent device, DeepSeek-only mock');
} finally {
 if(server) await new Promise(r=>server.close(r));
 globalThis.fetch=realFetch;
 rmSync(dir,{recursive:true,force:true});
}
