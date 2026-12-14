import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync('lib/password-recovery.js','utf8').replace('export function', 'function') + '\nbindPasswordRecovery();';
function fixture({updateError=false,signOutError=false}={}) {
 const button={disabled:true},message={textContent:''},password={value:'new-password'},confirm={value:'new-password'};
 let eventHandler,submit,updates=0,signouts=0;
 const form={querySelector:()=>button,querySelectorAll:()=>[password,confirm],addEventListener:(name,fn)=>{submit=fn;}};
 const nodes={'recovery-form':form,'recovery-message':message,'new-password':password,'confirm-password':confirm};
 const auth={onAuthStateChange:fn=>{eventHandler=fn;},getSession:async()=>({data:{session:{user:{id:'fixture'}}}})};
 const context={document:{getElementById:id=>nodes[id]},window:{__suriinSupabase:{auth},suriinSession:{updatePassword:async()=>{updates++;if(updateError)throw Error('Service unavailable');},signOut:async()=>{signouts++;if(signOutError)throw Error('Network');}}}};
 vm.runInNewContext(source,context);
 return {button,message,password,confirm,event:(event)=>eventHandler(event,{user:{id:'fixture'}}),submit:()=>submit({preventDefault(){}}),counts:()=>({updates,signouts})};
}
test('normal or missing recovery session never enables reset',async()=>{const f=fixture();f.event('INITIAL_SESSION');await f.submit();assert.equal(f.button.disabled,true);assert.equal(f.counts().updates,0);});
test('recovery validates mismatch then updates once and signs out',async()=>{const f=fixture();f.event('PASSWORD_RECOVERY');f.confirm.value='different';await f.submit();assert.equal(f.counts().updates,0);f.confirm.value=f.password.value;await f.submit();await f.submit();assert.deepEqual(f.counts(),{updates:1,signouts:1});assert.equal(f.button.disabled,true);assert.equal(f.password.value,'');});
test('update failures permit retry and do not sign out',async()=>{const f=fixture({updateError:true});f.event('PASSWORD_RECOVERY');await f.submit();assert.equal(f.button.disabled,false);assert.equal(f.counts().signouts,0);assert.equal(f.message.textContent,'Service unavailable');});
test('signout failure never misreports a successful password update',async()=>{const f=fixture({signOutError:true});f.event('PASSWORD_RECOVERY');await f.submit();assert.match(f.message.textContent,/Password saved/);assert.equal(f.button.disabled,true);});
