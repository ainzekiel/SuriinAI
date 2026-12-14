import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
test('dashboard feedback uses existing container and removes each toast independently',()=>{
 const source=readFileSync('web-application/static/js/dashboard.js','utf8');
 const fn=source.match(/^function showToast\([^]*?^}/m)[0];
 const messages=[],timers=[];
 const container={append:el=>messages.push(el)};
 const context={document:{getElementById:id=>id==='toast-container'?container:null,createElement:()=>({style:{},setAttribute(k,v){this[k]=v;},remove(){this.removed=true;}})},setTimeout:fn=>timers.push(fn)};
 vm.createContext(context);vm.runInContext(fn,context);
 context.showToast('Copy failed','error');context.showToast('Saved','success');
 assert.equal(messages.length,2);assert.equal(messages[0].role,'alert');assert.equal(messages[1].role,'status');
 timers[0]();assert.equal(messages[0].removed,true);assert.equal(messages[1].removed,undefined);
});
