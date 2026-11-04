import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../lib/browser-runtime.js',import.meta.url),'utf8');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fixture(){
 const pending=[];let event,removed=0,calls=0;
 const button={style:{},dataset:{},remove(){}};
 const ctx=vm.createContext({console,setTimeout,clearTimeout,crypto,
  document:{createElement:()=>button,getElementById:()=>null,querySelector:()=>({appendChild(){}})},
  assertTable(){},decode:(_t,r)=>r,resultView:(_t,r)=>r,
  selectPage:()=>{calls++;return new Promise((resolve,reject)=>pending.push({resolve,reject}));},
  supabase:{channel:()=>({on(_type,_filter,cb){event=cb;return this;},subscribe(){return this;}}),removeChannel(){removed++;}}
 });
 vm.runInContext(source.slice(source.indexOf('class RecordQuery'),source.indexOf('\nclass Record {'))+'\nglobalThis.Query=RecordQuery;',ctx);
 return {query:new ctx.Query('scam_reports'),pending,button,event:()=>event(),calls:()=>calls,removed:()=>removed};
}
test('event bursts coalesce; requests never overlap and queued changes are fetched',async()=>{
 const f=fixture(),seen=[];const stop=f.query.subscribe(rows=>seen.push(rows));
 assert.equal(f.calls(),1);
 for(let i=0;i<20;i++)f.event();
 await wait(180);assert.equal(f.calls(),1);
 f.pending.shift().resolve([{id:'a'}]);await wait(180);
 assert.equal(f.calls(),2);f.pending.shift().resolve([{id:'b'}]);await wait(0);
 assert.equal(seen.at(-1)[0].id,'b');stop();
});
test('load-more cannot overlap; unsubscribe cancels pending refresh and late callbacks',async()=>{
 const f=fixture(),seen=[],errors=[];const stop=f.query.subscribe(r=>seen.push(r),e=>errors.push(e));
 f.button.onclick();assert.equal(f.calls(),1);
 f.event();stop();f.pending.shift().resolve([{id:'a'}]);await wait(180);
 assert.equal(f.calls(),1);assert.equal(seen.length,0);assert.equal(errors.length,0);assert.equal(f.removed(),1);
});
