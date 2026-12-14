import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../chrome-extension/popup.js',import.meta.url),'utf8');
function element(){ return {textContent:'', value:'', checked:false, disabled:false, children:[], style:{}, classList:{add(){},remove(){}}, append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];},querySelector(){return null;},querySelectorAll(){return [];}}; }

test('inline report requires consent and submits once, with context and backend reference', async()=>{
  const elements=new Map(); const get=id=>{if(!elements.has(id))elements.set(id,element()); return elements.get(id);};
  const sent=[], notifications=[]; const success=element();
  const context=vm.createContext({document:{getElementById:get,createElement:element}, console,
    reportConsentCheckbox:get('consent'),reviewConsentCheckbox:element(),btnSubmitReport:element(),btnSubmitReview:element(),
    reportSuccess:success,reviewSuccess:element(),viewReportForm:element(),viewExpertReview:element(),
    isInlineEmbed:true,lastScanData:{text:'Anonymous summary',url:'https://messenger.com',status:'warning',confidence:.9,conversation:{privacy_version:2}},
    chrome:{storage:{local:{get:(key,cb)=>cb({}),set:(data,cb)=>cb?.()}}},
    makeReportedKey:()=> 'opaque', reportedScanText:()=> 'anonymous',
    sendReportPayload:async payload=>{sent.push(payload);return {success:true,reportId:'report-test-42'};},
    notifyInlineSuccess:type=>notifications.push(type),_forceSuccessResize(){},alert:msg=>assert.fail(msg)});
  const start=source.indexOf('async function handleReportSubmit(');
  // End at the next top-level function/comment section, avoiding unrelated initialization.
  const fn=source.slice(start,source.indexOf('\n}',start)+2);
  vm.runInContext(fn,context);
  await context.handleReportSubmit('critical'); assert.equal(sent.length,0);
  get('consent').checked=true; get('report-context').value='Please review both messages.';
  await context.handleReportSubmit('critical'); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(sent.length,1); assert.equal(sent[0].action,'SUBMIT_REPORT');
  assert.equal(sent[0].data.userContext,'Please review both messages.');
  assert.match(success.children[0].textContent,/report-test-42.*Awaiting expert review/);
  assert.ok(notifications.length);
});

test('report preview contains separate expandable full messages',()=>{
  const container=element();container.previousElementSibling=element();
  const context=vm.createContext({document:{getElementById:()=>container,createElement:element},
    lastScanData:{conversation:{is_group:false,evidence_items:[{message_number:1,text:'You won a prize.'},{message_number:2,text:'Pay a fee.'}]}},SuriinPrivacy:{}});
  const start=source.indexOf('function renderReportEvidence(');
  vm.runInContext(source.slice(start,source.indexOf('function openReportForm',start)),context);
  context.renderReportEvidence('preview','fallback');
  assert.equal(container.children.length,2);
  assert.equal(container.children[0].children[0].textContent,'Message 1');
  assert.equal(container.children[1].children[1].textContent,'Pay a fee.');
});

test('inline geometry stays within small and resized viewports',()=>{
  const content=fs.readFileSync(new URL('../chrome-extension/content.js',import.meta.url),'utf8');
  const start=content.indexOf('function suriinInlineBounds(');
  const context=vm.createContext({});
  vm.runInContext(content.slice(start,content.indexOf('function openBubbleModal',start)),context);
  for (const [w,h] of [[1440,900],[1366,688],[1093,550],[911,459],[683,344],[390,650],[320,420],[200,200]]) {
    const box=context.suriinInlineBounds(w,h,1300,800);
    assert.ok(box.width<=380 && box.height<=Math.round(h*.78));
    assert.ok(box.left>=0 && box.top>=0);
    assert.ok(box.left+box.width<=w && box.top+box.height<=h);
  }
  assert.equal(context.suriinInlineBounds(1440,900).width,380);
});

test('bubble popup installs resize listener and starts at viewport height, not a 300px baseline',()=>{
  const content=fs.readFileSync(new URL('../chrome-extension/content.js',import.meta.url),'utf8');
  const open=content.slice(content.indexOf('function openBubbleModal('),content.indexOf('function applyChatHighlightMarks('));
  assert.match(open, /_attachInlineMessageListener\(\)/);
  const factory=content.slice(content.indexOf('function createSuriinPopupIframeModal('),content.indexOf('function createSuriinInlineModal('));
  assert.doesNotMatch(factory,/height: 300px/);
  assert.equal((factory.match(/height: \$\{suriinInlineBounds/g)||[]).length,2);
});
