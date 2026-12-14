import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
function fixture(){
 class Element{constructor(tag){this.tag=tag;this.children=[];this.textContent='';}append(...nodes){this.children.push(...nodes);}replaceChildren(){this.children=[];}addEventListener(){}}
 const host=new Element('main');const context=vm.createContext({URL,window:{},document:{getElementById:()=>host,createElement:t=>new Element(t)}});
 vm.runInContext(readFileSync(new URL('../web-application/static/js/user-report-view.js',import.meta.url),'utf8'),context);
 const text=n=>[n.textContent,...n.children.map(text)].join(' ');
 return {api:context.window.UserReportView,host,text:()=>text(host)};
}
test('saved checks retain multiple identities and addresses when the pattern check was incomplete',()=>{
 const {api,host,text}=fixture();
 api.checks(host,{assessments:[{checks:{business:{status:'completed'},links:{status:'unavailable'}},
  registry_matches:[{entity_name:'Alpha',matched_domain:'alpha.example',type:'BLACKLIST'},{entity_name:'Beta',type:'WHITELIST'}],
  url_assessments:[{url:'http://one.example',score:10,flags:['HTTP signal']}],
  url_findings:[{url:'http://one.example'},{url:'https://two.example'}]}]});
 assert.match(text(),/Alpha · alpha\.example · Advisory match/);
 assert.match(text(),/Beta · Registration/);
 assert.match(text(),/one\.example HTTP signal/);
 assert.match(text(),/two\.example · Pattern check not recorded/);
});
test('user risk prefers recorded overall score; missing data never becomes safe or zero',()=>{
 const {api}=fixture();assert.equal(api.risk({risk_score:.2,ai_confidence:.99,scan_snapshot:{version:1,final_risk_score:96,risk_level:'CRITICAL'}}).label,'Critical · 96/100');
 assert.equal(api.risk({}).label,'Not recorded');assert.equal(api.risk({risk_score:0}).label,'Recorded risk · 0/100');assert.equal(api.platform({url:'https://www.facebook.com/messages'}),'Facebook');
});
test('pending reviews do not expose drafts, internal notes or model diagnostics',()=>{
 const {api,text}=fixture();api.render({id:'case-123456',status:'Under Investigation',expert_notes:'PRIVATE',verdict_reason:'DRAFT',remediation_plan:'UNFINISHED',safety_justification:'UNFINISHED',assigned_email:'staff@example.com',scan_snapshot:{version:1,model_version:'INTERNAL MODEL',final_risk_score:80,risk_level:'HIGH'}});
 assert.match(text(),/An expert is reviewing your report/);assert.doesNotMatch(text(),/PRIVATE|DRAFT|UNFINISHED|staff@example|INTERNAL MODEL/);
});
test('resolved outcomes show the appropriate advice and preserve complete evidence in order',()=>{
 const {api,text}=fixture();const long='Full original evidence '.repeat(80);
 const report={id:'case-123456',status:'Resolved',expert_verdict:'Verified Safe',safety_justification:'Verified through official channel',expert_notes:'PRIVATE',evidence_items:[{order:2,message_number:2,text:long,direction:'incoming'},{order:1,message_number:1,text:'First message',direction:'outgoing'}],user_context:'Additional context'};
 api.render(report);assert.match(text(),/Verified through official channel/);assert.ok(text().includes(long));assert.ok(text().indexOf('First message')<text().indexOf(long));assert.match(text(),/Your additional context/);assert.doesNotMatch(text(),/PRIVATE/);
 api.render({...report,expert_verdict:'Confirmed Threat',remediation_plan:'Contact your payment provider'});assert.match(text(),/Contact your payment provider/);assert.doesNotMatch(text(),/Verified through official channel/);
});

test('dismissed demo reports show closure explanation without implying safety',()=>{
 const {api,text}=fixture();api.render({id:'demo',status:'Dismissed',is_demo:true,verdict_reason:'Closed as duplicate; no safety conclusion.'});
 assert.match(text(),/Demo report/);assert.match(text(),/Closure explanation/);assert.match(text(),/Closed as duplicate/);assert.doesNotMatch(text(),/Verified safe/);
});

test('active and resolved filters preserve legacy closed states and separate verdicts',()=>{
 const {api}=fixture();
 for(const status of ['Unassigned','Pending']){assert.equal(api.matches({status},'active','Pending'),true);assert.equal(api.matches({status},'resolved'),false);}
 assert.equal(api.matches({status:'Under Investigation'},'active','Investigating'),true);
 for(const status of ['Resolved','Reviewed','Dismissed','Confirmed','resolved']){assert.equal(api.matches({status},'resolved'),true);assert.equal(api.matches({status},'active'),false);}
 assert.equal(api.matches({status:'Resolved',expert_verdict:'Verified Safe'},'resolved','all','safe'),true);
 assert.equal(api.matches({status:'Resolved',expert_verdict:'Confirmed Threat'},'resolved','all','safe'),false);
 assert.equal(api.matches({status:'Resolved',expert_verdict:'Confirmed Scam'},'resolved','all','threat'),true);
 assert.equal(api.matches({status:'Dismissed'},'resolved','all','threat'),false);
});


test('critical scores keep the same badge even after expert-safe review',()=>{
 const {api}=fixture();
 const r=api.risk({status:'Resolved',expert_verdict:'Verified Safe',scan_snapshot:{version:1,final_risk_score:92,risk_level:'CRITICAL'}});
 assert.equal(r.label,'Critical · 92/100');assert.equal(r.className,'badge--critical');
 assert.equal(api.risk({risk_score:.92,risk_level:'critical'}).className,'badge--critical');
});

test('short previews have no expansion, context uses Show more and saved checks stay optional',()=>{
 const {api,text}=fixture();
 api.render({id:'x',status:'Pending',evidence:'Your account will be locked',user_context:'Short context'});
 assert.doesNotMatch(text(),/Show full message|Show more|View original scan checks/);
 api.render({id:'x',status:'Resolved',expert_verdict:'Confirmed Threat',verdict_reason:'Expert explanation here',remediation_plan:'Actions here',evidence:'Message '.repeat(100),user_context:'Context '.repeat(100),scan_snapshot:{version:1,final_risk_score:80,risk_level:'HIGH',checks:{business:{status:'not_checked'},links:{status:'unavailable'},message:{status:'completed'}},model_version:'PRIVATE'}});
 assert.match(text(),/Show full message/);assert.match(text(),/Show more/);assert.match(text(),/View original scan checks/);
 assert.ok(text().indexOf('Expert explanation here')<text().indexOf('Actions here'));
 assert.ok(text().indexOf('Messages you submitted')<text().indexOf('Original automated assessment'));
 assert.doesNotMatch(text(),/PRIVATE/);
});

test('verdict badge classes distinguish pending, safe, threat and other closed outcomes',()=>{
 const {api}=fixture();
 assert.equal(api.verdictClass({status:'Pending'}),'badge--pending');
 assert.equal(api.verdictClass({status:'Resolved',expert_verdict:'Verified Safe'}),'badge--verdict-safe');
 assert.equal(api.verdictClass({status:'Resolved',expert_verdict:'Confirmed Threat'}),'badge--verdict-threat');
 assert.equal(api.verdictClass({status:'Dismissed'}),'badge--verdict-invalid');
});
