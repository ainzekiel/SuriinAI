import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
test('platform switches save once and revert after failure',async()=>{
 const elements=new Map();const get=id=>{if(!elements.has(id))elements.set(id,{disabled:false,checked:false,value:''});return elements.get(id)};
 const messages=[];let writes=0,fail=false;
 const ref={get:async()=>({exists:true,data:()=>({acceptNewRegistrations:true,maintenanceMode:false})}),update:async patch=>{assert.ok(!Object.hasOwn(patch,'maintenanceMode'));writes++;if(fail)throw Error('offline')}};
 const context=vm.createContext({window:{addEventListener(){}},document:{getElementById:get},console,setTimeout(){}});
 vm.runInContext(await readFile('web-application/static/js/admin-settings.js','utf8'),context);
 context.showAdminToast=(...args)=>messages.push(args);
 await context.setupSystemConfig({table:()=>({record:()=>ref})},'admin');
 const input=get('registration-toggle');input.checked=false;await input.onchange({target:input});
 assert.equal(writes,1);assert.equal(messages.length,1);assert.equal(input.checked,false);
 fail=true;input.checked=true;await input.onchange({target:input});
 assert.equal(writes,2);assert.equal(messages.length,2);assert.equal(input.checked,false);assert.equal(input.disabled,false);
 await context.setupSystemConfig({table:()=>({record:()=>ref})},'admin');assert.equal(writes,2);
});
