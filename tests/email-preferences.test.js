import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
function fixture(data, {loadFailure=false, saveFailure=false}={}) {
  const handlers={},attrs={},writes=[],messages=[];
  const input={checked:false,disabled:false,addEventListener:(type,fn)=>handlers[type]=fn,dispatchEvent:event=>handlers[event.type]()};
  const button={dataset:{},disabled:false,setAttribute:(key,value)=>attrs[key]=value,addEventListener:(type,fn)=>handlers['button:'+type]=fn};
  let finishLoad;
  const load=new Promise(resolve=>finishLoad=resolve);
  const record={get:async()=>{await load;if(loadFailure)throw Error('offline');return {exists:true,data:()=>data};},update:async patch=>{writes.push(patch);if(saveFailure)throw Error('offline');}};
  const window={};
  vm.runInNewContext(readFileSync('web-application/static/js/email-preferences.js','utf8'),{window,document:{getElementById:id=>id==='input'?input:button},Event:class{constructor(type){this.type=type;}}});
  const bind=opts=>window.SuriinEmailPreferences.bind({user:{id:'user'},db:{table:()=>({record:()=>record})},inputId:'input',wrapperId:'button',key:'email_expert_reviews',legacyKey:'notifExpertReview',toast:(...args)=>messages.push(args),...opts});
  return {bind,finishLoad,input,button,attrs,writes,messages,handlers};
}
test('user toggle loads without weekly control and canonical opt-out beats legacy opt-in',async()=>{
 const f=fixture({notifExpertReview:true,preferences:{email_expert_reviews:false}});
 const pending=f.bind();assert.equal(f.button.disabled,true);f.finishLoad();await pending;
 assert.equal(f.input.checked,false);assert.equal(f.attrs['aria-pressed'],'false');
 f.input.checked=true;await f.handlers.change();
 assert.equal(f.writes[0]['preferences.email_expert_reviews'],true);assert.equal(f.writes[0].notifExpertReview,true);
 assert.equal(f.attrs['aria-pressed'],'true');
});
test('legacy preference loads, failed save restores checkbox and accessible state',async()=>{
 const f=fixture({notifExpertReview:true},{saveFailure:true});const pending=f.bind();f.finishLoad();await pending;
 f.input.checked=false;await f.handlers.change();assert.equal(f.input.checked,true);assert.equal(f.attrs['aria-pressed'],'true');assert.equal(f.button.disabled,false);
 assert.equal(f.messages.at(-1)[1],'error');
});
test('load failure keeps control disabled and never writes a guessed preference',async()=>{
 const f=fixture({}, {loadFailure:true});const pending=f.bind();f.finishLoad();await pending;
 assert.equal(f.button.disabled,true);assert.equal(f.writes.length,0);assert.equal(f.messages.at(-1)[1],'error');
});
test('expert toggle persists strict opt-in and prevents concurrent saves',async()=>{
 const f=fixture({preferences:{email_new_assignments:'true'}});const pending=f.bind({key:'email_new_assignments',legacyKey:null});f.finishLoad();await pending;
 assert.equal(f.input.checked,false);f.input.checked=true;const save=f.handlers.change();assert.equal(f.button.disabled,true);await f.handlers.change();await save;
 assert.equal(f.writes.length,1);assert.equal(f.writes[0]['preferences.email_new_assignments'],true);assert.equal(Object.keys(f.writes[0]).length,1);
});
