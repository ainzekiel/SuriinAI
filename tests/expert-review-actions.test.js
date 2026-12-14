import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../web-application/static/js/expert-dashboard.js',import.meta.url),'utf8');
function setup({owner='expert',status='Under Investigation',selection='Confirmed Threat',remediation='',safety='',get}={}){
 const elements=Object.fromEntries(Object.entries({'modal-verdict-reason':'Evidence supports this verdict','modal-status':selection,'modal-expert-notes':'Original notes','expert-category':'Prize scam','modal-remediation-plan':remediation,'modal-safety-justification':safety,'remediation-plan-section':'' ,'submit-review-btn':'','expert-save-notes':'','expert-save-status':''}).map(([id,value])=>[id,{value,style:{display:'none'},disabled:false,focus(){}}]));
 const writes=[],messages=[];
 const doc={exists:true,data:()=>({assigned_to:owner,status})};
 const context=vm.createContext({console,document:{getElementById:id=>elements[id]},window:{__suriinAuth:{user:{id:'expert'}},__suriinRecords:{table:()=>({record:()=>({get:get||(async()=>doc),update:async data=>writes.push(data)})})}},selectedReportId:'case-1',selectedReport:{id:'case-1',assigned_to:owner},showModalToast:message=>messages.push(message),loadTriageReports:async()=>{}});
 vm.runInContext(source.slice(source.indexOf('async function saveExpertInvestigation()')),context);
 vm.runInContext(source.slice(source.indexOf('async function submitReview()'),source.indexOf('function buildRiskBadge(')),context);
 return {context,elements,writes,messages};
}
test('save investigation captures the clicked case form before awaiting ownership',async()=>{
 let complete;const s=setup({get:()=>new Promise(resolve=>complete=resolve)});
 const saving=vm.runInContext('saveExpertInvestigation()',s.context);
 s.elements['modal-expert-notes'].value='Different case notes';
 s.elements['expert-category'].value='Different category';
 complete({exists:true,data:()=>({assigned_to:'expert',status:'Under Investigation'})});await saving;
 assert.equal(s.writes[0].expert_notes,'Original notes');assert.equal(s.writes[0].expert_category,'Prize scam');assert.equal(s.writes[0].status,undefined);
});
test('saving refuses released or closed cases',async()=>{
 for(const params of [{owner:null},{status:'Resolved'}]){
  const s=setup(params);await vm.runInContext('saveExpertInvestigation()',s.context);assert.equal(s.writes.length,0);assert.match(s.elements['expert-save-status'].textContent,/Could not save/);
 }
});

test('verdict keeps the original case and category when the selected case changes during save',async()=>{
 let complete;const s=setup({remediation:'Do not pay.',get:()=>new Promise(resolve=>complete=resolve)});
 Object.assign(s.context,{showDashboardToast(){},closeReviewModalUI(){throw Error('Must not close another case');},loadResolvedTodayCount(){},setTimeout(){},renderStats(){}});
 s.context.selectedReport.is_demo=true;
 const original=s.context.selectedReport;
 const saving=vm.runInContext('submitReview()',s.context);
 s.context.selectedReportId='case-2';s.context.selectedReport={id:'case-2'};s.elements['expert-category'].value='Other';
 complete({exists:true,data:()=>({assigned_to:'expert',status:'Under Investigation'})});await saving;
 assert.equal(s.writes[0].expert_category,'Prize scam');assert.equal(original.status,'Resolved');assert.equal(s.context.selectedReport.status,undefined);assert.equal(s.messages.length,0);
});
test('confirmed threat requires remediation even when its panel is hidden',async()=>{
 const s=setup();await vm.runInContext('submitReview()',s.context);assert.equal(s.writes.length,0);assert.match(s.messages[0],/recommended actions/i);
});
test('safe verdict requires justification and closed cases cannot receive a new verdict',async()=>{
 const safe=setup({selection:'Verified Safe'});safe.elements['modal-safety-justification'].value='';await vm.runInContext('submitReview()',safe.context);assert.match(safe.messages[0],/safety justification/);
 const closed=setup({status:'Resolved',remediation:'Do not pay.'});await vm.runInContext('submitReview()',closed.context);assert.equal(closed.writes.length,0);assert.match(closed.messages[0],/no longer assigned/);
});

test('templates cover every dataset category and tactic with editable text',()=>{
 const ctx=vm.createContext({});
 vm.runInContext(source.slice(source.indexOf('const REVIEW_TEMPLATES'),source.indexOf("window.addEventListener('suriin:auth-ready'")),ctx);
 const metadata=JSON.parse(readFileSync(new URL('../web-application/xlmr_int8_linear_v2_retuned_deploy/task_metadata.json',import.meta.url),'utf8'));
 for(const key of [...metadata.categories,...metadata.techniques]) {
  assert.ok(vm.runInContext(`getSafetyTemplateText(${JSON.stringify(key)})`,ctx).length>30);
  assert.ok(vm.runInContext(`getRemediationTemplateText(${JSON.stringify(key)})`,ctx).length>30);
 }
});

test('safe verdict saves justification without requiring a separate reason',async()=>{
 const s=setup({selection:'Verified Safe',safety:'Verified against the independently obtained official order record.',remediation:'Unselected threat draft'});
 Object.assign(s.context,{showDashboardToast(){},closeReviewModalUI(){},loadResolvedTodayCount(){},setTimeout(){},renderStats(){}});
 s.context.selectedReport.is_demo=true;
 await vm.runInContext('submitReview()',s.context);
 assert.equal(s.writes[0].safety_justification,s.elements['modal-safety-justification'].value);
 assert.equal(s.writes[0].remediation_plan,'');assert.equal(s.messages.length,0);
});

test('uncompleted safety template cannot be submitted as verified findings',async()=>{
 const s=setup({selection:'Verified Safe',safety:'Supported by [verified evidence and independent source]. Checks: [checks performed and findings].'});
 await vm.runInContext('submitReview()',s.context);
 assert.equal(s.writes.length,0);assert.match(s.messages[0],/evidence you verified/);
});


test('threat review requires a public explanation and keeps it in the saved record',async()=>{
 const missing=setup({remediation:'Block the sender.'});
 missing.elements['modal-verdict-reason'].value='';
 await vm.runInContext('submitReview()',missing.context);
 assert.equal(missing.writes.length,0);
 assert.match(missing.messages[0],/evidence supporting/);
 const saved=setup({remediation:'Block the sender.'});
 Object.assign(saved.context,{showDashboardToast(){},closeReviewModalUI(){},loadResolvedTodayCount(){},setTimeout(){},renderStats(){}});
 saved.context.selectedReport.is_demo=true;
 await vm.runInContext('submitReview()',saved.context);
 assert.equal(saved.writes[0].verdict_reason,'Evidence supports this verdict');
 assert.equal(saved.context.selectedReport.verdict_reason,'Evidence supports this verdict');
});

test('unclaimed cases cannot submit and unchanged remediation templates explain how to proceed', async()=>{
 const unclaimed=setup({owner:null,remediation:'Block sender'}); await vm.runInContext('submitReview()',unclaimed.context); assert.match(unclaimed.messages[0],/Claim this case/); assert.equal(unclaimed.writes.length,0);
 const template=setup({remediation:'Block sender'}); template.elements['modal-remediation-plan'].dataset={templateText:'Block sender'}; await vm.runInContext('submitReview()',template.context); assert.match(template.messages[0],/Edit the recommended-actions template/); assert.equal(template.writes.length,0);
});


test('audit labels distinguish a resolved report from dismissal and other status transitions',()=>{
 const ctx=vm.createContext({window:{}});
 vm.runInContext(readFileSync(new URL('../web-application/static/js/case-review.js',import.meta.url),'utf8'),ctx);
 const label=ctx.window.CaseReview.auditLabel;
 assert.equal(label('CASE_STATUS_CHANGED',{status:'Resolved'}),'Report resolved');
 assert.equal(label('CASE_STATUS_CHANGED',{status:'Dismissed'}),'Report closed');
 assert.equal(label('CASE_STATUS_CHANGED',{status:'Under Investigation'}),'Case status changed');
});
