import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../web-application/static/js/auth.js',import.meta.url),'utf8');
function fixture(){
 const nodes=new Map();let focus;
 const get=id=>{if(!nodes.has(id))nodes.set(id,{checked:false,hidden:true,events:{},classList:{add(){},remove(){}},addEventListener(e,fn){this.events[e]=fn;},focus(){focus=id;},querySelector(){return get('backdrop');},querySelectorAll(){return [];}});return nodes.get(id);};
 const ctx=vm.createContext({document:{getElementById:get,querySelectorAll:()=>[get('link')],activeElement:get('previous'),body:{style:{overflow:'auto'}}}});
 vm.runInContext(source.slice(source.indexOf('class PrivacyAgreementModal'),source.indexOf('// ── Login Form Handler'))+'\nglobalThis.dialog=privacyModal;',ctx);
 return {dialog:ctx.dialog,get,focus:()=>focus};
}
test('agree and continue accepts the displayed agreement and checks the signup box',async()=>{
 const f=fixture();const promise=f.dialog.request(true);
 assert.equal(f.get('privacy-required-message').hidden,false);
  f.get('privacy-agree-btn').events.click();
 assert.equal(await promise,true);assert.equal(f.get('signup-privacy-consent').checked,true);
});
test('checkbox opens review without granting consent; cancel leaves it unchecked',async()=>{
 const f=fixture(),checkbox=f.get('signup-privacy-consent');checkbox.checked=true;
 checkbox.events.change({target:checkbox});assert.equal(checkbox.checked,false);
 const pending=f.dialog.pending;f.get('privacy-decline-btn').events.click();
 assert.equal(await pending,false);assert.equal(checkbox.checked,false);
});
test('link opens dialog and a later non-required review clears the required message',async()=>{
 const f=fixture();let prevented=false;
 f.get('link').events.click({preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.equal(f.get('privacy-required-message').hidden,true);
 f.dialog.finish(false);
});

test('Google callback writes both versions and the original acceptance time to the selected profile', async()=>{
 const time=new Date().toISOString();
 for(const mode of ['success','database-error','missing','expired']){
  let saved=null,signedOut=false;
  const pending=mode==='missing'?null:JSON.stringify({privacyPolicyVersion:'v1',termsVersion:'v2',privacyAcceptedAt:mode==='expired'?'2000-01-01T00:00:00Z':time});
  const ctx=vm.createContext({currentPage:'login',window:{suriinOAuthReturn:true},GOOGLE_AGREEMENT_KEY:'receipt',
   PRIVACY_VERSION:'v1',TERMS_VERSION:'v2',sessionStorage:{getItem:()=>pending,removeItem(){}},
   document:{getElementById:()=>({style:{}})},authInstance:{async signOut(){signedOut=true;}},
   dbInstance:{table:table=>({record:id=>({update:async data=>{if(mode==='database-error')throw Error();saved={table,id,...data};}})})}});
  vm.runInContext(source.slice(source.indexOf('async function completeGoogleAgreement'),source.indexOf('class PrivacyAgreementModal')),ctx);
  const result=ctx.completeGoogleAgreement({id:'selected-user',app_metadata:{provider:'google'}});
  if(mode==='success'){
   await result;
   assert.deepEqual(saved,{table:'users',id:'selected-user',privacyPolicyVersion:'v1',termsVersion:'v2',privacyAcceptedAt:time,termsAcceptedAt:time});
   assert.equal(signedOut,false);
  }else{await assert.rejects(result);assert.equal(signedOut,true);assert.equal(saved,null);}
 }
});
