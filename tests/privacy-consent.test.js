import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../web-application/static/js/auth.js',import.meta.url),'utf8');
test('closing either summary never selects an agreement checkbox',()=>{
 for(const id of ['privacy-agreement-modal','terms-agreement-modal']){
  const checkboxes=[{checked:false},{checked:false}];let hidden=true;
  const modal={classList:{remove(){hidden=false;},add(){hidden=true;}},querySelectorAll:()=>[],addEventListener(){},querySelector:()=>({focus(){}})};
  const ctx=vm.createContext({document:{getElementById:()=>modal,activeElement:{focus(){}},body:{style:{overflow:''}}}});
  vm.runInContext(source.slice(source.indexOf('class PrivacyAgreementModal'),source.indexOf('const privacyModal='))+';globalThis.Dialog=PrivacyAgreementModal;',ctx);
  const dialog=new ctx.Dialog(id);dialog.request();assert.equal(hidden,false);dialog.finish();assert.equal(hidden,true);assert.deepEqual(checkboxes.map(x=>x.checked),[false,false]);
 }
});
for (const mode of ['returning','signup','first-login','decline','database-error']) test(`account agreement: ${mode}`, async()=>{
 let prompted=0,saved=null,signedOut=false;
 const receipt={privacyAcceptedAt:'2026-01-01',termsAcceptedAt:'2026-01-01'};
 const context=vm.createContext({currentPage:'login',PRIVACY_VERSION:'v1',TERMS_VERSION:'v2',
 document:{getElementById:()=>({classList:{add(){}}})},
 requestFirstLoginAgreement:async()=>{prompted++;return mode!=='decline';},
 authInstance:{signOut:async()=>{signedOut=true;}},
 dbInstance:{table:()=>({record:()=>({get:async()=>({exists:true,data:()=>mode==='returning'?receipt:{}}), update:async data=>{if(mode==='database-error')throw Error();saved=data;}})})}});
 vm.runInContext(source.slice(source.indexOf('async function completeGoogleAgreement'),source.indexOf('class PrivacyAgreementModal')),context);
 const result=context.completeGoogleAgreement({id:'user',user_metadata:mode==='signup'?receipt:{}});
 if(['decline','database-error'].includes(mode)){await assert.rejects(result);assert.equal(signedOut,true);assert.equal(saved,null);}
 else {await result;assert.equal(signedOut,false);assert.equal(prompted,mode==='first-login'?1:0);if(mode==='first-login'){assert.equal(saved.termsVersion,'v2');assert.equal(saved.privacyAcceptedAt,saved.termsAcceptedAt);}}
});
